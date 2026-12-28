import * as THREE from 'three/webgpu';
import './style.css';
import { shotMask } from '../../shared/collision.ts';
import { pelletDirs, rocketLaunch, SHOT_RANGE } from '../../shared/combat.ts';
import { BTN, INTERP, isActive, TEAM_NAMES, TICK, WEAPONS, type WeaponDef } from '../../shared/defs.ts';
import { type GameMap, loadMap } from '../../shared/map.ts';
import { angDelta, clone, dist, lerp, lerpV, mad, sub, type Vec3, v3, viewDir, yawTo } from '../../shared/math.ts';
import { hasSides, maxHealth, type ModeDef, MODES, spawnYaw } from '../../shared/modes.ts';
import { type Cmd, eyeH, eyePos, type PlayerState, stepPlayer, weaponOf } from '../../shared/movement.ts';
import { type ClientMsg, decodeSnapshot, encodeCmds, FLAG, type GameEvent, type KothState, type MatchState, type RosterEntry } from '../../shared/protocol.ts';
import { Actors, type Figure, releaseFigure, takeFigure } from './actors.ts';
import { Fx } from './fx.ts';
import { Hud } from './hud.ts';
import { Input } from './input.ts';
import { figureMat, TEAM_COLOR } from './materials.ts';
import { type Handlers, type Link, local, online } from './link.ts';
import { loadKit } from './kit.ts';
import { Menu } from './menu.ts';
import { barrelGeo, MINIGUN, MUZZLE, standGeo, viewArms, weaponGeo } from './models.ts';
import { createView } from './renderer.ts';
import { buildScene } from './scene.ts';
import { settings } from './settings.ts';
import { Sound } from './sound.ts';

let map!: GameMap, world!: GameMap['world'];
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(74, 1, 1, 14000);
camera.rotation.order = 'YXZ';
scene.add(camera);
const canvas = document.getElementById('view') as HTMLCanvasElement;
const hud = new Hud(), menu = new Menu(), input = new Input(canvas);
menu.show(true);

await loadKit().catch(e => {
  menu.error('Не удалось загрузить модели. Обновите страницу.');
  throw e;
});
const stage = buildScene(scene), actors = new Actors(scene), fx = new Fx(scene);
let mapIndex = -1;
function useMap(i: number): void {
  if (i === mapIndex) return;
  mapIndex = i;
  map = loadMap(i);
  world = actors.world = map.world;
  stage.setMap(i);
  fx.clear();
  actors.clear();
}
useMap(Math.floor(Math.random() * 4));
const view = await createView(canvas, scene, camera).catch(e => {
  menu.error('Не удалось запустить графику: браузеру нужен WebGPU или WebGL 2.');
  throw e;
});

// ---- first-person weapon ----
// Small enough to stay inside the player's own collision hull, so it can never poke through a wall.
const VM = 0.4;
const gun = new THREE.Group(), gunMesh = new THREE.Mesh(weaponGeo(0, 0), figureMat), armMesh = new THREE.Mesh(viewArms(0, false, 0), figureMat);
const barrelMesh = new THREE.Mesh(barrelGeo(), figureMat);
gun.add(gunMesh, armMesh, barrelMesh);
gun.scale.setScalar(VM);
camera.add(gun);
let gunKey = '', kick = 0, draw = 0, swing = 0, barrel = 0, sway = { x: 0, y: 0 }, lastLook = { yaw: 0, pitch: 0 }, bob = 0;

// ---- session state ----
let link: Link | null = null, sound: Sound | null = null;
let me = 0, team = 0, joined = false;
let self: PlayerState | null = null, prevPos = v3(), health = 0;
let pending: Cmd[] = [], seq = 0, acc = 0;
let err = v3(), eye = 68, stepOff = 0, punch = 0, stride = 0;
let clockOff: number | null = null, rtt = 0, respawnAt = 0, killer = 0;
let match: MatchState | null = null;
const rules = (): ModeDef => MODES[match?.mode ?? 0];
/** Which team a shot passes through: nobody in a free-for-all, except the shooter. */
const friends = (id: number) => (rules().ffa ? -1 : teamOf(id));
let roster: RosterEntry[] = [], koth: KothState | null = null;
let deathCam = v3(), typing = false;
const now = () => performance.now() / 1000;
const who = (id: number) => roster.find(r => r.id === id);
const teamOf = (id: number) => (id === me ? team : actors.get(id)?.fig.team ?? who(id)?.team ?? 0);
const send = (m: ClientMsg) => link?.send(m);
const renderTick = () => (clockOff === null ? 0 : (now() + clockOff - INTERP) / TICK);

// ---- shots: the same code draws local (predicted) and remote ones ----

function muzzlePos(id: number, w: WeaponDef): Vec3 {
  if (id !== me) return actors.get(id)?.fig.muzzle() ?? v3();
  gun.updateWorldMatrix(true, false);
  const p = gun.localToWorld(new THREE.Vector3(0, 2, -MUZZLE[w.id]));
  return v3(p.x, p.y, p.z);
}

function drawShot(id: number, w: WeaponDef, seqNo: number, o: Vec3, yaw: number, pitch: number): void {
  const mine = id === me, t = teamOf(id), a = actors.get(id);
  if (!mine && !a?.now) return;
  a?.fig.shoot();
  sound?.play(`w${w.snd ?? w.id}`, mine ? undefined : o);
  if (w.kind === 'melee') return;
  const from = muzzlePos(id, w), dir = viewDir(yaw, pitch);
  if (!mine || !self?.zoom) fx.muzzle(from, dir, mine ? 1.3 : w.id === 3 ? 6 : w.proj && !w.proj.radius ? 1.5 : 4);
  if (w.kind === 'rocket') return;
  pelletDirs(w, seqNo, yaw, pitch).forEach((d, i) => {
    const end = mad(o, d, SHOT_RANGE), tr = world.ray(o, end, shotMask(t)), h = actors.hit(o, tr.end, friends(id), id);
    const at = h ? lerpV(o, tr.end, h.frac) : tr.end;
    if (h) fx.hit(at, TEAM_COLOR[h.team], w.pellets > 4 ? 1 : 3);
    else if (tr.frac < 1 && tr.brush?.mat !== 'clip') fx.impact(at, tr.normal);
    if (w.scope || w.beam) fx.beam(from, at, w.beam ? 0x59d5e8 : t ? 0x9fd4ff : 0xffc0a0);
    else if (i % 2 === 0) fx.tracer(from, at, 0xffe2a0, mine ? 0.3 : 0.6);
  });
}

function localFire(w: WeaponDef, c: Cmd): void {
  if (!self) return;
  const o = eyePos(self);
  kick = w.interval < 0.13 ? 0.3 : 1;
  if (w.kind === 'melee') swing = 1;
  punch += w.pellets > 4 || w.scope ? 0.022 : w.kind === 'rocket' ? 0.014 : 0.002;
  drawShot(me, w, c.seq, o, c.yaw, c.pitch);
  if (w.kind === 'rocket') {
    const r = rocketLaunch(world, o, c.yaw, c.pitch, team, w.proj!.speed);
    fx.rocket(w, 0, me, c.seq, team, r.o, r.v, muzzlePos(me, w));
  }
}

// ---- network ----

/** Forget the current game, whichever way it ended. */
function reset(): void {
  link = null;
  joined = false;
  self = null;
  match = null;
  clockOff = null;
  pending = [];
  acc = respawnAt = 0;
  actors.keep(new Set());
  fx.clear();
  stage.showPoint(false);
  document.exitPointerLock();
  hud.root.classList.remove('play');
  menu.ready(false);
  menu.show(true);
}
function leave(): void { link?.close(); reset(); }

function connect(where: 'online' | 'local'): void {
  menu.busy('Подключение…');
  menu.error('');
  const h: Handlers = {
    open: () => send({ t: 'join', name: settings.name, loadout: settings.loadout, team: -1, skin: settings.skin }),
    event: onEvent,
    snapshot: onSnapshot,
    close: reason => { reset(); menu.error(reason || 'Связь с сервером потеряна. Нажмите «Играть», чтобы вернуться.'); },
  };
  link = where === 'online' ? online(new URLSearchParams(location.search).get('room') ?? 'main', h) : local(settings, h);
}

function onSnapshot(buf: ArrayBuffer): void {
  const s = decodeSnapshot(buf), off = s.tick * TICK - now();
  clockOff = clockOff === null || Math.abs(off - clockOff) > 0.25 ? off : clockOff + (off - clockOff) * 0.05;
  actors.push(s.tick, s.players);
  pending = pending.filter(c => c.seq > s.ack);
  if (!s.self) { self = null; return; }
  health = s.self.health;
  const next = s.self.state, old = self;
  // Rewind to the server's answer and replay everything it has not seen yet.
  for (const c of pending) { if (c === pending.at(-1)) copyTo(prevPos, next.pos); stepPlayer(world, next, c); }
  if (!pending.length) copyTo(prevPos, next.pos);
  if (old) {
    const d = sub(old.pos, next.pos);
    // Blend small corrections away; larger ones are real teleports.
    err = Math.hypot(d.x, d.y, d.z) < 120 ? v3(err.x + d.x, err.y + d.y, err.z + d.z) : v3();
  } else {
    err = v3();
    eye = eyeH(next.ducked);
    // First state of a new life: face the middle of the map.
    team = next.team;
    input.yaw = spawnYaw(next.pos);
    input.pitch = 0;
    input.slot = 0;
  }
  self = next;
  input.single = next.loadout[0] === next.loadout[1];
}
const copyTo = (a: Vec3, b: Vec3) => { a.x = b.x; a.y = b.y; a.z = b.z; };

function explode(p: Vec3, w: WeaponDef): void {
  if (!w.proj!.radius) { fx.splat(p, w.proj!.look); return; }
  fx.explosion(p);
  sound?.play('boom', p);
  const g = world.ray(p, v3(p.x, p.y - 30, p.z), 1);
  if (g.frac < 1) fx.decal(g.end, g.normal, 38);
  if (self) punch += 0.05 * Math.max(0, 1 - dist(p, self.pos) / 450);
}

function onMatch(s: MatchState): void {
  const old = match, m = MODES[s.mode];
  match = s;
  if (!old || old.mode !== s.mode || old.map !== s.map || (old.over && !s.over)) {
    useMap(s.map);
    stage.setMap(s.map); // every match starts with all pickups in place
    fx.clear();
    koth = null;
    stage.showPoint(m.kind === 'koth');
    menu.weapons(m.kind === 'koth');
    stage.setPoint(-1, -1, 0, true);
    hud.mode(m);
    hud.voted = hud.votedMap = -1;
    if (s.lobby) hud.say('Выберите режим и карту', '', 5000);
    else hud.say(`${m.name}. ${m.info}`, '', 5000);
  }
  if (s.over && !s.lobby && !old?.over && m.kind !== 'koth') {
    const win = s.winTeam >= 0 ? s.winTeam === team : s.winner === me, name = who(s.winner)?.name;
    const side = m.kind === 'infect' ? ['Клоуны победили', 'Выжившие победили'][s.winTeam] : hasSides(m) && s.winTeam >= 0 ? `Победили ${TEAM_NAMES[s.winTeam].toLowerCase()}` : '';
    hud.say(s.winner === me ? 'Вы победили!' : [side, name && `Победитель: ${name}`].filter(Boolean).join('. ') || 'Ничья', win ? 'good' : 'bad', 9000);
    sound?.play(win ? 'good' : 'bad');
  }
  hud.match(s, roster, me);
}

function onEvent(e: GameEvent): void {
  switch (e.t) {
    case 'welcome':
      me = e.id;
      match = null;
      joined = true;
      seq = 0;
      pending = [];
      hud.root.classList.add('play');
      menu.ready(true);
      break;
    case 'roster':
      // In a free-for-all everyone else wears the enemy colour.
      roster = e.players.map(r => (rules().ffa && r.id !== me ? { ...r, team: 1 } : r));
      team = who(me)?.team ?? team;
      for (const r of roster) actors.skins.set(r.id, r.skin);
      hud.team(team);
      actors.keep(new Set(roster.map(r => r.id)));
      if (match) hud.match(match, roster, me);
      break;
    case 'match': onMatch(e.s); break;
    case 'gun':
      input.slot = 0;
      input.prevSlot = 2;
      hud.say(WEAPONS[e.w].name, e.w === 11 || e.w === 12 ? 'good' : '', 1300);
      sound?.play('level');
      break;
    case 'koth': {
      if (koth && koth.unlock > 0 && e.s.unlock <= 0) { hud.say('Точка открыта'); sound?.play('unlock'); }
      if (koth && koth.winner < 0 && e.s.winner >= 0) {
        const win = e.s.winner === team;
        hud.say(win ? 'Победа!' : 'Поражение', win ? 'good' : 'bad', 8000);
        sound?.play(win ? 'good' : 'bad');
      }
      koth = e.s;
      hud.koth(koth);
      stage.setPoint(koth.owner, koth.capTeam, koth.prog, koth.unlock > 0);
      break;
    }
    case 'spawn':
      actors.reset(e.id);
      if (e.id === me) {
        self = null;
        pending = [];
        respawnAt = 0;
        killer = 0;
        hud.respawn(null);
      }
      break;
    case 'shot': drawShot(e.id, WEAPONS[e.w], e.seq, e.o, e.yaw, e.pitch); break;
    case 'rocket': {
      const mine = e.owner === me ? fx.rockets.find(r => r.owner === me && r.seq === e.seq) : undefined;
      if (mine) mine.id = e.id;
      else fx.rocket(WEAPONS[e.w], e.id, e.owner, e.seq, teamOf(e.owner), e.o, e.v);
      break;
    }
    case 'boom': {
      const r = fx.rockets.find(x => x.id === e.id) ?? fx.rockets.find(x => x.owner === e.owner && x.seq === e.seq);
      const shown = r?.done && r.owner === me;
      if (r) fx.removeRocket(r);
      if (!shown) explode(e.p, WEAPONS[e.w]);
      break;
    }
    case 'hit':
      hud.hit(e.dmg, e.crit, e.kill, e.p);
      sound?.play(e.crit ? 'crit' : 'hit');
      if (e.kill) sound?.play('kill');
      break;
    case 'hurt': {
      const d = sub(e.from, self?.pos ?? e.from);
      hud.hurtFrom(angDelta(input.yaw, yawTo(d)), e.dmg);
      sound?.play('hurt');
      break;
    }
    case 'kill': {
      hud.kill(who(e.by), who(e.id), e.w, e.crit, e.by === me || e.id === me);
      if (e.id === me) {
        killer = e.by;
        deathCam = v3(e.p.x, e.p.y + 70, e.p.z);
        const weapon = self ? weaponOf(self).id : settings.loadout[0];
        actors.killSelf({ id: me, flags: FLAG.GROUND, weapon, health: 0, pos: e.p, vel: v3(), yaw: input.yaw, pitch: 0 }, team, who(me)?.skin ?? 0, e.push);
        self = null;
      } else actors.kill(e.id, e.push);
      fx.confetti(v3(e.p.x, e.p.y + 40, e.p.z), TEAM_COLOR[teamOf(e.id)]);
      break;
    }
    case 'dead': respawnAt = now() + e.in; break;
    case 'pickup':
      stage.pickup(e.i, e.up);
      if (!e.up && e.by) sound?.play('pickup', e.by === me ? undefined : map.pickups[e.i].pos);
      break;
    case 'cap':
      hud.say(e.ids.includes(me) ? 'Вы захватили точку!' : `${TEAM_NAMES[e.team]} захватили точку`, e.team === team ? 'good' : 'bad');
      sound?.play(e.team === team ? 'good' : 'bad');
      fx.confetti(v3(0, 120, 0), TEAM_COLOR[e.team]);
      break;
    case 'chat': hud.message(e.name, e.team, e.msg); break;
    case 'pong': rtt = lerp(rtt || performance.now() - e.c, performance.now() - e.c, 0.3); break;
  }
}
setInterval(() => { if (joined) send({ t: 'ping', c: performance.now(), rtt }); }, 1000);

// ---- fixed-step prediction ----

function tick(): void {
  const c: Cmd = { seq: ++seq, buttons: input.locked && !typing ? input.sample() : 0, yaw: input.yaw, pitch: input.pitch, slot: input.slot, viewTick: renderTick() };
  link!.cmds(encodeCmds([c]));
  if (!self) return;
  pending.push(c);
  if (pending.length > 130) pending.shift();
  copyTo(prevPos, self.pos);
  const ducked = self.ducked, ground = self.ground;
  const w = weaponOf(self);
  if (c.buttons & BTN.FIRE && self.next <= 0 && w.kind !== 'melee' && !(w.clip ? self.clip[self.slot] : self.ammo[self.slot])) { if (c.seq % 25 === 0) sound?.play('dry'); }
  const zoom = self.zoom;
  stepPlayer(world, self, c, {
    fire: s => localFire(s.weapon, c),
    jump: () => sound?.play('jump'),
    land: v => { if (v > 220) { sound?.play('land'); stepOff -= Math.min(9, v / 70); } },
    reload: () => sound?.play('reload'),
  });
  if (zoom !== self.zoom) sound?.play('zoom');
  if (ducked !== self.ducked && !ground) {
    // Mid-air ducking moves the feet, not the view: absorb the hull shift.
    const lift = self.ducked ? 20 : -20;
    prevPos.y += lift;
    eye -= lift;
  } else if (ground && self.ground) {
    const dy = self.pos.y - prevPos.y;
    if (Math.abs(dy) > 7) { stepOff -= dy; prevPos.y += dy; }
  }
  const sp = Math.hypot(self.vel.x, self.vel.z);
  if (self.ground && sp > 60 && !self.ducked) { stride += sp * TICK; if (stride > 95) { stride = 0; sound?.play('step'); } }
}

// ---- first-person view ----

function placeCamera(dt: number, t: number): void {
  let zoomed = false;
  if (self) {
    const k = Math.exp(-14 * dt);
    err = v3(err.x * k, err.y * k, err.z * k);
    stepOff *= Math.exp(-13 * dt);
    punch *= Math.exp(-11 * dt);
    eye += (eyeH(self.ducked) - eye) * (1 - Math.exp(-18 * dt));
    const p = lerpV(prevPos, self.pos, acc / TICK);
    camera.position.set(p.x + err.x, p.y + err.y + eye + stepOff, p.z + err.z);
    camera.rotation.set(input.pitch + punch, input.yaw, 0);
    zoomed = self.zoom;
  } else if (joined && respawnAt) {
    camera.position.lerp(new THREE.Vector3(deathCam.x, deathCam.y + 30, deathCam.z), 1 - Math.exp(-3 * dt));
    const k = actors.get(killer)?.now;
    if (k) {
      const d = sub(v3(k.pos.x, k.pos.y + 40, k.pos.z), camera.position), f = 1 - Math.exp(-6 * dt);
      input.yaw += angDelta(input.yaw, yawTo(d)) * f;
      input.pitch += (Math.atan2(d.y, Math.hypot(d.x, d.z)) - input.pitch) * f;
    }
    camera.rotation.set(input.pitch, input.yaw, 0);
  } else if (!joined) {
    const a = t * 0.05 + 0.6;
    const r = Math.min(900, map.bounds.x * 0.75);
    // The canyon's barns are tall enough to stand in the way.
    camera.position.set(Math.sin(a) * r, map.id === 'canyon' ? 640 : 420, Math.cos(a) * r);
    camera.lookAt(0, 120, 0);
  }
  input.zoomed = zoomed;
  const v = zoomed ? 20 : THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(settings.fov) / 2) * 0.75));
  if (Math.abs(camera.fov - v) > 0.01) { camera.fov = zoomed ? v : lerp(camera.fov, v, Math.min(1, dt * 18)); camera.updateProjectionMatrix(); }
}

/** The chosen character next to the start screen, slowly turning from side to side. */
let model: Figure | null = null;
const stand = new THREE.Mesh(standGeo(), figureMat);
stand.visible = false;
scene.add(stand);
function placeModel(dt: number, t: number): void {
  const on = stand.visible = !joined && menu.atStart;
  if (model && (!on || model.skin !== settings.skin)) { releaseFigure(model); model = null; }
  if (!on) return;
  const fresh = !model;
  model ??= takeFigure(0, settings.skin);
  scene.add(model.root);
  model.root.visible = true;
  // Stand in the free part of the screen, right of the panel.
  camera.updateMatrixWorld();
  const far = 140, half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * far, p = camera.localToWorld(new THREE.Vector3(half * camera.aspect * 0.5, 0, -far));
  stand.position.set(p.x, p.y - 45, p.z);
  const yaw = Math.atan2(p.x - camera.position.x, p.z - camera.position.z) + 0.2 + Math.sin(t * 0.7) * 0.45;
  model.pose({ id: 0, flags: FLAG.GROUND, weapon: 18, health: 100, pos: v3(p.x, p.y - 45, p.z), vel: v3(), yaw, pitch: 0 }, fresh ? 1 : dt);
}

function placeGun(dt: number): void {
  gun.visible = !!self && !self.zoom;
  if (!self) return;
  const w = weaponOf(self), skin = who(me)?.skin ?? 0, key = `${w.id}.${team}.${skin}`, melee = w.kind === 'melee';
  if (key !== gunKey) {
    gunKey = key;
    draw = 1;
    gunMesh.geometry = weaponGeo(w.id, team);
    armMesh.geometry = viewArms(team, melee, skin);
  }
  kick *= Math.exp(-13 * dt);
  swing = Math.max(0, swing - dt * 3.4);
  draw *= Math.exp(-9 * dt);
  const sp = self.ground ? Math.hypot(self.vel.x, self.vel.z) : 0, k = 1 - Math.exp(-12 * dt);
  bob += dt * (4 + sp * 0.026);
  sway.x += (angDelta(lastLook.yaw, input.yaw) / Math.max(dt, 0.004) * 0.09 - sway.x) * k;
  sway.y += ((input.pitch - lastLook.pitch) / Math.max(dt, 0.004) * 0.09 - sway.y) * k;
  lastLook = { yaw: input.yaw, pitch: input.pitch };
  const amp = 0.05 + Math.min(1, sp / 300) * 0.24, busy = self.reload > 0 ? 1 : 0, s = Math.sin(swing * Math.PI);
  const big = w.id === MINIGUN, launcher = w.id === 3;
  gun.scale.setScalar(launcher ? 0.27 : big ? 0.34 : VM);
  const tx = (big ? 4.9 : melee ? 5 : launcher ? 4.6 : 4.2) + Math.sin(bob) * amp + THREE.MathUtils.clamp(sway.x, -0.8, 0.8) - s * 6;
  const ty = (big ? -6.4 : melee ? -4.4 : launcher ? -4.8 : -4.5) + Math.abs(Math.cos(bob)) * amp - draw * 6 - THREE.MathUtils.clamp(sway.y, -0.6, 0.6) - busy * 0.7;
  gun.position.set(tx, ty, (big ? -7 : -8.4) + kick * 1.6 - s * 4);
  gun.rotation.set(kick * 0.09 - draw * 0.9 - busy * 0.22 - s * 1.1, 0.04 + s * 0.7, busy * 0.2);
  barrel += self.spin * dt * 28;
  barrelMesh.visible = big;
  barrelMesh.rotation.z = barrel;
}

// ---- frame ----

const tmp = new THREE.Vector3();
const project = (p: Vec3) => {
  tmp.set(p.x, p.y, p.z).project(camera);
  return tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1 ? { x: (tmp.x * 0.5 + 0.5) * innerWidth, y: (0.5 - tmp.y * 0.5) * innerHeight } : null;
};
let last = now(), frames = 0, fps = 0, fpsAt = last;

function frame(): void {
  const t = now(), dt = Math.min(0.1, t - last);
  last = t;
  frames++;
  if (t - fpsAt > 0.5) { fps = frames / (t - fpsAt); frames = 0; fpsAt = t; }

  if (joined && link?.open() && !(link.local && !input.locked)) {
    acc += dt;
    while (acc >= TICK) { acc -= TICK; tick(); }
    link.advance(dt);
  }
  actors.update(renderTick(), dt);
  placeCamera(dt, t);
  placeModel(dt, t);
  placeGun(dt);
  camera.updateMatrixWorld();
  fx.update(dt, (a, b, r) => {
    const tm = teamOf(r.owner), skip = friends(r.owner), tr = world.ray(a, b, shotMask(tm)), h = actors.hit(a, tr.end, skip, r.owner);
    return h ? lerpV(a, tr.end, h.frac) : tr.frac < 1 ? tr.end : null;
  }, (r, at) => { if (r.owner === me) explode(at, r.w); });
  stage.update(t, camera.position);

  const c = clone(camera.position), f = viewDir(input.yaw, input.pitch);
  sound?.listener(c, f);
  sound?.whine(self?.spin ?? 0);
  if (joined) {
    hud.self(health, maxHealth(rules(), team), self);
    hud.update(project);
    hud.scoreboard(input.scores, roster, me);
    hud.respawn(self || !respawnAt ? null : respawnAt - t);
    const wall = world.ray(c, mad(c, f, 3000), 1).end, h = self && actors.hit(c, wall, 1 - team);
    hud.aim(h ? who(h.id) ?? null : null, h?.p.health);
    hud.stats(`${Math.round(fps)} FPS  ${Math.round(rtt)} мс  ${view.backend}  Мышь: ${input.raw ? 'прямой ввод' : 'через систему'}`);
  }
  view.render();
}

// ---- menu and keys ----

async function enter(where?: 'online' | 'local'): Promise<void> {
  sound ??= new Sound();
  sound.resume();
  sound.volume(settings.volume);
  if (where) connect(where);
  else send({ t: 'loadout', loadout: settings.loadout });
  try { await input.lock(); } catch { menu.error('Браузер ещё не отпустил мышь. Подождите секунду и нажмите снова.'); }
}
menu.onOnline = () => void enter('online');
menu.onLocal = () => void enter('local');
menu.onResume = () => void enter();
menu.onLeave = leave;
menu.onChange = () => {
  view.setQuality(settings.quality);
  sound?.volume(settings.volume);
};
input.onLock = on => { menu.show(!on); if (on) menu.error(''); };
input.onKey = code => {
  if (!input.locked) return false;
  if (match?.vote.length && /^Digit[1-6]$/.test(code)) {
    const i = Number(code[5]) - 1;
    if (i < 3) hud.voted = i; else hud.votedMap = i - 3;
    send({ t: 'vote', i });
    return true;
  }
  if (code === 'KeyB') { document.exitPointerLock(); return true; }
  if (code === 'KeyF') { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen(); return true; }
  if (code === 'KeyY' || code === 'Enter') {
    typing = true;
    input.release();
    hud.chat.classList.add('on');
    setTimeout(() => hud.chat.focus());
    return true;
  }
  return false;
};
hud.chat.addEventListener('keydown', e => {
  if (e.code !== 'Enter' && e.code !== 'Escape') return;
  if (e.code === 'Enter' && hud.chat.value.trim()) send({ t: 'chat', msg: hud.chat.value });
  hud.chat.value = '';
  hud.chat.blur();
});
hud.chat.addEventListener('blur', () => { typing = false; hud.chat.classList.remove('on'); });

/** Build every model and draw each once behind the loading screen, so nothing compiles or uploads mid-fight. */
async function warmUp(): Promise<void> {
  const pause = () => new Promise(r => requestAnimationFrame(r)), cast = [];
  for (let i = 0; i < 18; i++) {
    const team = i % 2, skin = i % 3, f = takeFigure(team, skin);
    f.root.position.set(0, -400, i * 60);
    f.root.traverse(o => { o.frustumCulled = false; });
    scene.add(f.root);
    cast.push(f);
    if (i < 2) for (const w of WEAPONS) if (isActive(w.id)) weaponGeo(w.id, team);
    for (const melee of [false, true]) viewArms(team, melee, skin);
    if (i < 6) await pause();
  }
  gun.visible = true;
  hud.rehearse(true);
  hud.update(() => ({ x: 300, y: 300 }));
  fx.explosion(v3(0, -400, 0));
  const r = fx.rocket(WEAPONS[3], 0, 0, 0, 0, v3(0, -400, 0), v3(1, 0, 0));
  for (let i = 0; i < 6; i++) { view.render(); await pause(); }
  fx.removeRocket(r);
  for (const f of cast) { f.root.traverse(o => { o.frustumCulled = true; }); releaseFigure(f); }
  gun.visible = false;
  hud.rehearse(false);
}

view.setQuality(settings.quality);
await warmUp();
menu.ready(false);
void view.renderer.setAnimationLoop(frame);

if (import.meta.env.DEV) {
  Object.assign(window, { game: { input, actors, view, camera, get self() { return self; }, get err() { return err; }, get fps() { return fps; }, get koth() { return koth; }, get team() { return team; }, get match() { return match; } } });
}
