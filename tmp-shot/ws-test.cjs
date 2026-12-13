const WebSocket = require('ws');
const ws = new WebSocket('ws://127.0.0.1:4199/ws/terminal');
let buf = '';
ws.on('open', () => { console.log('OPEN'); setTimeout(() => ws.send('echo TERMINAL_OK\n'), 800); });
ws.on('message', (d) => {
  buf += d.toString();
  if (buf.includes('TERMINAL_OK')) { console.log('GOT OUTPUT:', JSON.stringify(buf.slice(-200))); ws.close(); process.exit(0); }
});
ws.on('error', (e) => { console.log('ERR', e.message); process.exit(1); });
ws.on('close', () => { console.log('CLOSED, buf tail:', JSON.stringify(buf.slice(-300))); process.exit(buf.includes('TERMINAL_OK') ? 0 : 1); });
setTimeout(() => { console.log('TIMEOUT buf:', JSON.stringify(buf.slice(-300))); process.exit(1); }, 15000);
