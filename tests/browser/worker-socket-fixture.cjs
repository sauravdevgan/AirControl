const { WebSocketServer } = require('ws');

// Playwright's WebSocket routes do not cover dedicated-worker sockets in this
// Chrome version. Use a real isolated loopback server and change only the
// frontend's test endpoint; never connect tests to the user's desktop companion.
async function routeWorkerSocket(page, handler) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise(resolve => server.once('listening', resolve));
  const url = `ws://127.0.0.1:${server.address().port}/ws`;
  page.on('console', message => { if (message.type() === 'error') console.log('Browser diagnostic:', message.text()); });
  page.on('pageerror', error => console.log('Page diagnostic:', error.message));
  server.on('connection', socket => handler({
    send: data => { if (socket.readyState === 1) socket.send(data); },
    onMessage: callback => socket.on('message', (data, binary) => callback(binary ? data : data.toString())),
    onClose: callback => socket.on('close', callback),
  }));
  await page.route('**/src/useAirControl.ts*', async route => {
    const response = await route.fetch();
    const source = await response.text();
    if (!source.includes('ws://127.0.0.1:8000/ws')) throw new Error('Test endpoint patch did not match');
    await route.fulfill({ response, body: source.replace('ws://127.0.0.1:8000/ws', url) });
  });
  page.on('close', () => { for (const socket of server.clients) socket.terminate(); server.close(); });
}

module.exports = { routeWorkerSocket };
