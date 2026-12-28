import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type WebSocket, WebSocketServer } from 'ws';
import { cleanLoadout, TICK } from '../shared/defs.ts';
import { type ClientMsg, decodeCmds, encodeSnapshot, type GameEvent } from '../shared/protocol.ts';
import { modeIndex } from '../shared/modes.ts';
import { Game, type Player } from './game.ts';

const PROD = process.argv.includes('--prod');
const PORT = Number(process.env.PORT ?? 3000);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAX_ROOMS = 20;
const MAX_BACKLOG = 256 * 1024;

// ---- rooms ----

class Room {
  name: string;
  game: Game;
  socks = new Map<number, WebSocket>();
  constructor(name: string, mode: string) {
    this.name = name;
    // 'all' starts with Standard and lets players vote on every next mode.
    this.game = mode === 'all' ? new Game(undefined, 'standard', true) : new Game(undefined, mode);
    this.game.onEvent = (to, ev, except) => {
      const msg = JSON.stringify(ev);
      if (to !== null) this.socks.get(to)?.send(msg);
      else for (const [id, s] of this.socks) if (id !== except) s.send(msg);
    };
    this.game.onSnapshot = (to, snap) => {
      const s = this.socks.get(to);
      // Snapshots are disposable: skip them for a congested client instead of queueing stale state.
      if (s && s.bufferedAmount < MAX_BACKLOG) s.send(encodeSnapshot(snap));
    };
  }
}
const rooms = new Map<string, Room>();
const cleanRoom = (s: string | null) => (s ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) || 'main';
const cleanMode = (s: string | null) => (s && modeIndex(s) >= 0 ? s : 'all');
const cleanText = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, max) : '');

// ---- http ----

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.json': 'application/json' };
const http = createServer();
if (PROD) {
  const dist = join(ROOT, 'dist');
  if (!existsSync(dist)) { console.error('Нет папки dist: сначала выполните npm run build'); process.exit(1); }
  http.on('request', (req, res) => {
    let path = '';
    try { path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
    if (path === '/healthz') { res.end('ok'); return; }
    let file = normalize(join(dist, path));
    if (path.includes('\0') || !(file + sep).startsWith(dist + sep)) { res.writeHead(403).end(); return; }
    if (path === '/') file = join(dist, 'index.html');
    if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    createReadStream(file).pipe(res);
  });
} else {
  const { createServer: vite } = await import('vite');
  const v = await vite({ configFile: join(ROOT, 'vite.config.ts'), server: { middlewareMode: true, hmr: { server: http } } });
  http.on('request', v.middlewares);
}

// ---- sockets ----

const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
http.on('upgrade', (req, sock, head) => {
  let url: URL;
  try { url = new URL(req.url ?? '/', 'http://x'); } catch { sock.destroy(); return; }
  if (url.pathname !== '/ws') { if (PROD) sock.destroy(); return; }
  // Only our own page may open a game socket.
  const origin = req.headers.origin;
  if (origin && URL.canParse(origin) && new URL(origin).host !== req.headers.host) { sock.destroy(); return; }
  wss.handleUpgrade(req, sock, head, ws => connect(ws, cleanRoom(url.searchParams.get('room')), cleanMode(url.searchParams.get('mode'))));
});

function connect(ws: WebSocket, base: string, mode: string): void {
  // Each mode of a room name is its own room, so an invite link always leads to the same match.
  const roomName = `${base}:${mode}`;
  let room = rooms.get(roomName), me: Player | null = null, budget = 200;
  ws.binaryType = 'arraybuffer';
  const send = (ev: GameEvent) => ws.send(JSON.stringify(ev));
  // Message budget per second; a normal client uses about 70.
  const refill = setInterval(() => { budget = 200; }, 1000);
  const joinTimer = setTimeout(() => { if (!me) ws.close(4000, 'join timeout'); }, 10000);
  let chatAt = 0;

  ws.on('message', (data, binary) => {
    if (--budget < 0) { ws.close(4008, 'rate limit'); return; }
    if (binary) {
      const cmds = decodeCmds(data as ArrayBuffer);
      if (cmds && me && room) room.game.pushCmds(me, cmds);
      return;
    }
    let m: ClientMsg;
    try { m = JSON.parse(data instanceof ArrayBuffer ? new TextDecoder().decode(data) : data.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'join' && !me) {
      room = rooms.get(roomName);
      if (!room) {
        if (rooms.size >= MAX_ROOMS) { ws.close(4001, 'Сервер заполнен'); return; }
        rooms.set(roomName, room = new Room(roomName, mode));
      }
      me = room.game.addPlayer(cleanText(m.name, 18) || 'Игрок', cleanLoadout(m.loadout), Number(m.team));
      if (!me) { ws.close(4001, 'Комната заполнена'); return; }
      room.socks.set(me.id, ws);
      send({ t: 'welcome', id: me.id, room: roomName, tick: room.game.tick });
      send({ t: 'match', s: room.game.match });
      if (room.game.mode.kind === 'koth') send({ t: 'koth', s: room.game.koth });
      room.game.pickupAt.forEach((at, i) => send({ t: 'pickup', i, up: !at, by: 0 }));
    } else if (!me || !room) {
      return;
    } else if (m.t === 'loadout') {
      room.game.setLoadout(me, cleanLoadout(m.loadout));
    } else if (m.t === 'vote') {
      room.game.castVote(me, m.i);
    } else if (m.t === 'ping') {
      if (Number.isFinite(m.c)) send({ t: 'pong', c: m.c });
      if (Number.isFinite(m.rtt)) me.ping = Math.max(0, Math.min(999, Math.round(m.rtt)));
    } else if (m.t === 'chat') {
      const msg = cleanText(m.msg, 120);
      if (!msg || Date.now() - chatAt < 500) return;
      chatAt = Date.now();
      room.game.onEvent(null, { t: 'chat', name: me.name, team: me.team, msg });
    }
  });
  ws.on('error', () => ws.terminate());
  ws.on('close', () => {
    clearInterval(refill);
    clearTimeout(joinTimer);
    if (!me || !room) return;
    room.socks.delete(me.id);
    room.game.removePlayer(me.id);
    if (!room.socks.size) rooms.delete(room.name);
  });
}

// ---- fixed-rate loop ----

let last = performance.now(), acc = 0;
setInterval(() => {
  const now = performance.now();
  acc = Math.min(acc + (now - last) / 1000, 0.25);
  last = now;
  while (acc >= TICK) {
    acc -= TICK;
    for (const r of rooms.values()) r.game.step();
  }
}, 5);

http.listen(PORT, () => console.log(`Игра запущена: http://localhost:${PORT}`));
