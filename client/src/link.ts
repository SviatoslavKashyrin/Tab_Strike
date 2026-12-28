import { Game, type Player } from '../../server/game.ts';
import { cleanLoadout, TICK } from '../../shared/defs.ts';
import { type ClientMsg, decodeCmds, encodeSnapshot, type GameEvent } from '../../shared/protocol.ts';

export interface Handlers { open(): void; event(e: GameEvent): void; snapshot(b: ArrayBuffer): void; close(reason: string): void }
/** Where the game runs: on a server, or right here. The rest of the client cannot tell the difference. */
export interface Link {
  /** A local game stops while the menu is open. */
  local: boolean;
  open(): boolean;
  send(m: ClientMsg): void;
  cmds(b: ArrayBuffer): void;
  advance(dt: number): void;
  close(): void;
}

export function online(room: string, h: Handlers): Link {
  const url = new URL('/ws', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('room', room);
  const s = new WebSocket(url);
  let mine = true; // false once we hung up ourselves
  s.binaryType = 'arraybuffer';
  s.onopen = () => { if (mine) h.open(); };
  s.onmessage = e => { if (mine) { if (typeof e.data === 'string') h.event(JSON.parse(e.data)); else h.snapshot(e.data); } };
  s.onclose = e => { if (mine) h.close(e.reason); };
  const open = () => s.readyState === WebSocket.OPEN;
  return {
    local: false, open,
    send: m => { if (open()) s.send(JSON.stringify(m)); },
    cmds: b => { if (open()) s.send(b); },
    advance() {},
    close() { mine = false; s.close(); },
  };
}

export function local(o: { mode: string; map: number; players: number }, h: Handlers): Link {
  const game = new Game(o.players, o.mode, false, o.map);
  let me: Player | null = null, acc = 0, live = true;
  // Events point at live server objects: copy them, as the network would.
  const tell = (e: GameEvent) => h.event(JSON.parse(JSON.stringify(e)));
  game.onEvent = (to, e, except) => { if (me && except !== me.id && (to === null || to === me.id)) tell(e); };
  game.onSnapshot = (_, s) => h.snapshot(encodeSnapshot(s));
  queueMicrotask(() => { if (live) h.open(); });
  return {
    local: true, open: () => live,
    send(m) {
      if (m.t === 'join') {
        me = game.addPlayer(m.name || 'Игрок', cleanLoadout(m.loadout), -1, false, m.skin)!;
        tell({ t: 'welcome', id: me.id, room: '', tick: game.tick });
        game.greeting().forEach(tell);
      } else if (m.t === 'ping') tell({ t: 'pong', c: m.c });
      else if (m.t === 'chat') { if (me) tell({ t: 'chat', name: me.name, team: me.team, msg: m.msg }); }
      else if (me) game.message(me, m);
    },
    cmds(b) { const c = decodeCmds(b); if (c && me) game.pushCmds(me, c); },
    advance(dt) { for (acc += dt; acc >= TICK && live; acc -= TICK) game.step(); },
    close() { live = false; me = null; },
  };
}
