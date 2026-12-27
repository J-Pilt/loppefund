// Loppefund-server. Ingen pakker: kør "node server.js" og åbn http://localhost:3000
// Serveren sender kun hver spillers tilstand rundt i rummet; selve spillet kører i browseren.
const http = require('http'), fs = require('fs'), path = require('path'), { randomBytes, createHash } = require('crypto');
const PORT = process.env.PORT || 3000, MAX_PEERS = 12, MAX_ROOMS = 500;
const FILES = { '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/data.js': ['data.js', 'text/javascript'] };
// Antal færdige spil gemmes i /data, som Home Assistant bevarer ved opdateringer
const DATA = process.env.DATA_DIR || (fs.existsSync('/data') ? '/data' : __dirname), TALLY = path.join(DATA, 'spil.json');
if (process.env.RUN_AS && process.getuid() === 0) { // startes som root for at få lov at skrive i /data, og fortsætter så uden rettigheder
  try { for (const f of [DATA, TALLY]) if (fs.existsSync(f)) { const u = +process.env.RUN_AS; fs.chownSync(f, u, u); } } catch (e) { console.error(e.message); }
  const u = +process.env.RUN_AS; process.setgroups([u]); process.setgid(u); process.setuid(u);
}
try { fs.accessSync(DATA, fs.constants.W_OK); console.log('Tælleren gemmes i ' + DATA); } catch { console.error('Kan ikke skrive i ' + DATA + ': tælleren nulstilles ved genstart'); }
let tally = { antal: 0, sidste: [] };
try { const t = JSON.parse(fs.readFileSync(TALLY, 'utf8')); if (Number.isInteger(t.antal) && Array.isArray(t.sidste)) tally = t; } catch (e) { if (e.code !== 'ENOENT') { console.error('Tælleren kunne ikke læses:', e.message); try { fs.renameSync(TALLY, TALLY + '.fejl'); } catch {} } }
function played(g) {
  if (tally.sidste.includes(g)) return;
  tally = { antal: tally.antal + 1, sidste: [...tally.sidste, g].slice(-200) };
  try { fs.writeFileSync(TALLY + '.ny', JSON.stringify(tally)); fs.renameSync(TALLY + '.ny', TALLY); } catch (e) { console.error('Tælleren kunne ikke gemmes:', e.message); }
}
const rooms = new Map(); // navn -> Map(token -> {id, res, presence})
const VERSION = createHash('sha1').update(fs.readFileSync(path.join(__dirname, 'index.html'))).update(fs.readFileSync(path.join(__dirname, 'data.js'))).digest('hex').slice(0, 12);
const id = n => randomBytes(n).toString('hex');

function broadcast(name) {
  const room = rooms.get(name); if (!room) return;
  const msg = 'data: ' + JSON.stringify({ peers: [...room.values()].map(p => ({ peer: p.id, presence: p.presence })) }) + '\n\n';
  for (const p of room.values()) p.res.write(msg);
}
const end = (res, code, body = '') => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(body); };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && Object.hasOwn(FILES, url.pathname)) {
    const [f, type] = FILES[url.pathname];
    return fs.readFile(path.join(__dirname, f), (e, buf) => {
      if (e) return end(res, 500, 'Filen mangler');
      if (f === 'index.html') buf = buf.toString().replace('LOPPE_V=""', `LOPPE_V="${VERSION}"`).replace('src="data.js"', `src="data.js?v=${VERSION}"`);
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(buf);
    });
  }
  if (req.method === 'GET' && url.pathname === '/api/ping') return end(res, 200, 'loppefund');
  if (req.method === 'GET' && url.pathname === '/api/version') { res.setHeader('Cache-Control', 'no-store'); return end(res, 200, VERSION); }
  if (url.pathname === '/api/spil' && (req.method === 'GET' || req.method === 'POST')) {
    let g = ''; req.setEncoding('utf8'); req.on('data', d => { if ((g += d).length > 20) req.destroy(); });
    return req.on('end', () => {
      if (req.method === 'POST') { if (!/^[a-z0-9]{1,8}$/.test(g)) return end(res, 400); played(g); }
      res.setHeader('Cache-Control', 'no-store'); end(res, 200, String(tally.antal));
    });
  }
  if (req.method === 'GET' && url.pathname === '/api/room') {
    const name = url.searchParams.get('name') || '';
    if (!/^loppe-[a-z]{4}$/.test(name)) return end(res, 400);
    if (url.searchParams.get('v') !== VERSION) return end(res, 409, 'Siden er en anden version. Hent den igen.'); // alle i en bod skal have samme version
    if (!rooms.has(name)) { if (rooms.size >= MAX_ROOMS) return end(res, 503); rooms.set(name, new Map()); }
    const room = rooms.get(name);
    if (room.size >= MAX_PEERS) return end(res, 503);
    const token = id(12), me = { id: id(5), res, presence: {} };
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    room.set(token, me);
    res.write('data: ' + JSON.stringify({ token }) + '\n\n');
    const beat = setInterval(() => res.write(': hej\n\n'), 20000);
    req.on('close', () => { clearInterval(beat); room.delete(token); if (!room.size) rooms.delete(name); else broadcast(name); });
    return broadcast(name);
  }
  if (req.method === 'POST' && url.pathname === '/api/presence') {
    let body = '', big = false; req.setEncoding('utf8');
    req.on('data', d => { if ((body += d).length > 8192 && !big) { big = true; end(res, 413); req.destroy(); } });
    return req.on('end', () => {
      if (big) return;
      let m; try { m = JSON.parse(body); } catch { return end(res, 400); }
      const p = rooms.get(m?.name)?.get(m?.token);
      if (!p || !m.presence || typeof m.presence !== 'object') return end(res, 404);
      p.presence = m.presence; end(res, 204); broadcast(m.name);
    });
  }
  end(res, 404, 'Findes ikke');
}).listen(PORT, () => console.log('Loppefund kører på http://localhost:' + PORT));
