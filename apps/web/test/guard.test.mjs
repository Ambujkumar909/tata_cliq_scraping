import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import '../server-guard.cjs';

/** One raw request, so the target can be written the way an attacker would. */
const ask = (port, target, upgrade) => new Promise((resolve, reject) => {
  const socket = net.connect(port, '127.0.0.1', () => socket.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: ${upgrade ? 'Upgrade\r\nUpgrade: websocket' : 'close'}\r\n\r\n`));
  let text = '';
  socket.on('data', (d) => { text += d; }).on('end', () => resolve(text)).on('error', reject);
});

test('a request to switch protocols is refused, and ordinary requests still work', async () => {
  let switched = 0;
  const server = http.createServer((req, res) => res.end('page')).on('upgrade', () => { switched += 1; });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  const { port } = server.address();
  try {
    for (const target of ['/login', 'http://169.254.169.254/latest']) assert.match(await ask(port, target, true), /^HTTP\/1\.1 400 /);
    assert.equal(switched, 0);
    assert.match(await ask(port, '/login', false), /^HTTP\/1\.1 200 [\s\S]*page/);
  } finally { server.close(); }
});
