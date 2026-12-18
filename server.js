// Bhawan Palace multiplayer server: serves the palace + syncs players with Socket.IO
const express = require('express'), http = require('http'), { Server } = require('socket.io');
const ROOT = process.env.ROOT || __dirname, PORT = process.env.PORT || 3000;
const app = express(), srv = http.createServer(app), io = new Server(srv, { cors: { origin: '*' } });
app.use((q, r, n) => /^\/(server\.js|package.*\.json|node_modules)/.test(q.path) ? r.sendStatus(404) : n());
app.use(express.static(ROOT, { index: false }));
app.get('/', (q, r) => r.redirect('/bhawan-palace.html'));

// host-only reset (for testing): open http://localhost:3000/reset-cake on the server computer
app.get('/reset-cake', (q, r) => {
  const ok = process.env.RESET_KEY ? q.query.key === process.env.RESET_KEY : ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(q.socket.remoteAddress);
  if (!ok) return r.sendStatus(403);
  cake.cut = false; cake.by = ''; knife.holder = null; io.emit('cake', { cut: false }); io.emit('knife', { holder: null }); r.send('Cake reset');
});

const MAX = 10;
const COLORS = ['#e53935', '#1e88e5', '#43a047', '#ec407a', '#fb8c00', '#fdd835', '#607d8b', '#eceff1', '#8e24aa', '#00bcd4'];
const players = new Map(), dirty = new Set();
// shared birthday state: the server is the only authority (first player to cut wins, nobody can reset from the browser)
const cake = { cut: false, by: '' }, knife = { holder: null }, door = { open: false, by: null };
const num = (v, lo, hi, d) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;

io.on('connection', s => {
  s.on('join', d => {
    if (players.has(s.id)) return;
    if (players.size >= MAX) { s.emit('full'); return; }
    const used = new Set([...players.values()].map(p => p.color));
    const color = COLORS.find(c => !used.has(c)) || COLORS[0];
    const name = String((d && d.name) || 'Guest').replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 16) || 'Guest';
    const p = { id: s.id, name, color, x: 0, z: 48, ry: 0 };
    players.set(s.id, p);
    s.emit('init', { id: s.id, players: [...players.values()], cake, knife, door });
    s.broadcast.emit('joined', p);
  });
  s.on('move', d => {                      // d = {x, z, r}
    const p = players.get(s.id), now = Date.now();
    if (!p || !d || now - (s.lm || 0) < 30) return;   // basic rate limit
    s.lm = now;
    p.x = num(d.x, -27, 27, p.x); p.z = num(d.z, -56, 51, p.z); p.ry = num(d.r, -100, 100, p.ry);
    dirty.add(s.id);
  });
  s.on('door:open', () => { if (door.open || !players.has(s.id)) return; door.open = true; door.by = s.id; io.emit('door', { open: true, by: s.id }); });   // first player wins, everyone sees it
  s.on('knife:pickup', () => { if (!players.has(s.id) || cake.cut || knife.holder) return; knife.holder = s.id; io.emit('knife', { holder: s.id }); });
  s.on('knife:return', () => { if (knife.holder !== s.id || cake.cut) return; knife.holder = null; io.emit('knife', { holder: null }); });
  s.on('cake:cut', () => {
    if (cake.cut || knife.holder !== s.id || !players.has(s.id)) return;
    cake.cut = true; cake.by = players.get(s.id).name; knife.holder = null;
    io.emit('cake', { cut: true, by: cake.by });
  });
  s.on('disconnect', () => {
    if (knife.holder === s.id) { knife.holder = null; io.emit('knife', { holder: null }); }   // knife goes back to the table
    if (players.delete(s.id)) { dirty.delete(s.id); io.emit('left', s.id); }
  });
});

// send only changed players, 20 times a second
setInterval(() => {
  if (!dirty.size) return;
  const a = [];
  dirty.forEach(id => { const p = players.get(id); if (p) a.push([id, +p.x.toFixed(2), +p.z.toFixed(2), +p.ry.toFixed(2)]); });
  dirty.clear();
  io.emit('state', a);
}, 50);

srv.listen(PORT, () => console.log('Bhawan Palace running at http://localhost:' + PORT));
