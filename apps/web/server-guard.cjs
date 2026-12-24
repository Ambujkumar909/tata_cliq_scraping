/**
 * Refuses every request to switch the connection to another protocol. The app
 * uses no WebSockets, and Next.js 14 can be made to open a connection of the
 * sender's choosing through one (GHSA-c4j6-fc7j-m34r, fixed only in 15.5.16).
 */
const { Server } = require('node:http');

const emit = Server.prototype.emit;
Server.prototype.emit = function guarded(event, req, socket, ...rest) {
  if (event !== 'upgrade') return emit.call(this, event, req, socket, ...rest);
  socket.on('error', () => {});
  socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  return true;
};
