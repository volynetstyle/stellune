// The text of chrome://gpu from the browser that listens on this port.
const port = process.argv[2] ?? 9333;
const page = await (await fetch(`http://localhost:${port}/json/new?chrome://gpu`, { method: 'PUT' })).json();
const socket = new WebSocket(page.webSocketDebuggerUrl.replace(/ws:\/\/[^/]*/, `ws://localhost:${port}`));
await new Promise((r) => (socket.onopen = r));
let id = 0;
const ask = (expression) =>
  new Promise((done) => {
    const mine = ++id;
    socket.addEventListener('message', (m) => {
      const a = JSON.parse(m.data);
      if (a.id === mine) done(a.result?.result?.value);
    });
    socket.send(JSON.stringify({ id: mine, method: 'Runtime.evaluate', params: { expression } }));
  });
await new Promise((r) => setTimeout(r, 6000));
const text = await ask(`(() => { const out = []; const walk = (n) => { if (n.nodeType === 3) { const t = n.data.trim(); if (t) out.push(t); }
  if (/^(STYLE|SCRIPT)$/.test(n.nodeName)) return; if (n.shadowRoot) walk(n.shadowRoot); for (const c of n.childNodes) walk(c); }; walk(document.documentElement); return out.join('\\n'); })()`);
console.log(text);
process.exit(0);
