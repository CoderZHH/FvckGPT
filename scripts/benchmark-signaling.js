import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { startYardServer } from '../game/server.js';

const teamSize = 5;
const roomCount = 2;
const pollsPerSession = 14;
const pollInterval = 450;
const toMiB = bytes => Math.round(bytes / 1024 / 1024 * 10) / 10;

async function serve() {
  const yard = await startYardServer({ host: '127.0.0.1', port: 0, practiceOnly: true });
  let peakRss = process.memoryUsage.rss();
  const sample = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage.rss());
  }, 100);
  sample.unref();

  process.on('message', () => {
    const rss = process.memoryUsage.rss();
    const { user, system } = process.cpuUsage();
    process.send({ rss, peakRss: Math.max(peakRss, rss), cpuMs: (user + system) / 1000, time: performance.now() });
  });
  process.send({ port: yard.port });
}

async function measure(server, port) {
  const origin = `http://127.0.0.1:${port}`;
  async function post(packet) {
    const response = await fetch(`${origin}/practice-mailbox`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(packet), signal: AbortSignal.timeout(4000),
    });
    assert.equal(response.status, 200);
    const { id, messages } = await response.json();
    return { id, messages: messages.map(JSON.parse) };
  }

  const open = hello => post({ type: 'open', hello });
  const exchange = (id, message) => post({ type: 'exchange', id, message: message && JSON.stringify(message) });
  async function stats() {
    const reply = once(server, 'message', { signal: AbortSignal.timeout(5000) });
    server.send('stats');
    return (await reply)[0];
  }

  async function pairPhone() {
    const screen = await open({ type: 'host' });
    let invite = screen.messages.find(message => message.type === 'invite');
    for (let attempt = 0; !invite && attempt < 10; attempt++) {
      await delay(100);
      const { messages } = await exchange(screen.id);
      invite = messages.find(message => message.type === 'invite');
    }
    assert.ok(invite, 'Missing phone invitation');
    const phone = await open({ type: 'phone', token: new URL(invite.pairURL).hash.slice(1) });
    return [screen.id, phone.id];
  }

  async function fillRoom() {
    const seats = Array.from({ length: teamSize * 2 });
    const [host, ...guests] = await Promise.all(seats.map(() => open({ type: 'room' })));
    const { messages } = await exchange(host.id, { type: 'room-create', size: teamSize });
    const room = messages.find(message => message.type === 'room-state');
    assert.ok(room, 'Missing room state');
    const joined = await Promise.all(guests.map(guest => exchange(guest.id, { type: 'room-join', code: room.code })));
    assert.ok(joined.every(result => result.messages.some(message => message.type === 'room-state')));
    const pairs = await Promise.all(seats.map(pairPhone));
    return [host.id, ...guests.map(guest => guest.id), ...pairs.flat()];
  }

  const idle = await stats();
  const sessions = (await Promise.all(Array.from({ length: roomCount }, fillRoom))).flat();
  const start = await stats();
  await Promise.all(sessions.map(async id => {
    for (let poll = 0; poll < pollsPerSession; poll++) {
      if (poll > 0) await delay(pollInterval);
      await exchange(id);
    }
  }));
  const end = await stats();
  const durationMs = end.time - start.time;
  const requests = sessions.length * pollsPerSession;
  console.log(JSON.stringify({
    rooms: roomCount, players: roomCount * teamSize * 2, sessions: sessions.length, requests,
    requestsPerSecond: Math.round(requests * 1000 / durationMs),
    idleRSSMiB: toMiB(idle.rss), peakRSSMiB: toMiB(end.peakRss),
    cpuPercentOfOneCore: Number(((end.cpuMs - start.cpuMs) * 100 / durationMs).toFixed(1)),
  }, null, 2));
}

if (process.argv[2] === '--server') {
  await serve();
} else {
  const server = fork(new URL(import.meta.url), ['--server']);
  const exited = once(server, 'exit');
  try {
    const [{ port }] = await Promise.race([
      once(server, 'message', { signal: AbortSignal.timeout(5000) }),
      exited.then(([code]) => { throw new Error(`Benchmark server exited before startup (${code})`); }),
    ]);
    await measure(server, port);
  } finally {
    if (server.exitCode === null && server.signalCode === null) server.kill();
    await exited;
  }
}
