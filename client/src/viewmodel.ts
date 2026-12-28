import * as THREE from 'three/webgpu';
import type { WeaponDef } from '../../shared/defs.ts';
import { angDelta } from '../../shared/math.ts';
import { recoilOf } from '../../shared/recoil.ts';
import { figureMat } from './materials.ts';
import { barrelGeo, type Hold, MINIGUN, MUZZLE, viewArms, weaponGeo } from './models.ts';

/**
 * First-person weapon, laid out as in Counter-Strike 2: low on the right, barrel turned in towards the crosshair,
 * right hand on the grip, left hand reaching in from below. Positions are real sizes seen through a narrow lens.
 */
const LENS = Math.tan(THREE.MathUtils.degToRad(47 / 2));
/** Shrunk towards the eye it looks the same, but stays inside the player's own hull and never pokes through walls. */
const SHRINK = 0.4;

type V = [number, number, number];
/** Grip position (right, up, forward), turn (muzzle up, muzzle left, roll), model scale and what the hands hold. */
interface Pose extends Hold { at: V; turn: V; scale: number }
const rifle: Pose = { at: [6.1, -6.5, 16.5], turn: [0.05, 0.12, -0.04], scale: 0.64, right: [0.4, -1.6, 0.6], left: [-1.4, 0.2, -12], elbow: [-21, -15, 5], roll: 1 };
const pistol: Pose = { at: [4.6, -5.2, 22], turn: [0.04, 0.08, 0], scale: 0.72, right: [0.4, -2, 1], left: [-2.4, -3.4, -0.6], elbow: [-15, -13, 14], roll: 0.6 };
const blade: Pose = { at: [7.4, -6.6, 20], turn: [-0.45, 0.4, -0.3], scale: 0.75, right: [0.2, -1, 0.5] };
const POSES: Record<number, Pose> = {
  0: { ...rifle, at: [5.8, -5.7, 17], scale: 0.68, left: [-1.4, -1.6, -10] },
  1: pistol,
  3: { ...rifle, at: [7.4, -7.6, 21], scale: 0.42, left: [-2, -2, -9] },
  4: { ...rifle, at: [5.9, -5.8, 17], scale: 0.64, left: [-1.4, -1.6, -15] },
  5: { ...blade, at: [7, -8, 20] },
  8: { ...rifle, at: [6.2, -6.9, 16.5], scale: 0.56, left: [-1.4, 0.2, -14] },
  9: { ...rifle, at: [5.8, -6, 17.5], scale: 0.7, left: [-1.4, 0, -10] },
  10: blade,
  11: pistol,
  12: blade,
  13: pistol,
  14: { ...pistol, at: [4.2, -5.6, 21], turn: [0.04, 0, 0], scale: 0.86, twin: true },
  15: { ...pistol, scale: 0.68 },
  18: rifle,
  28: { ...rifle, at: [6.2, -7.4, 21], scale: 0.52, left: [-2, -2.6, -10] },
  38: { ...rifle, at: [6.4, -6.9, 16.5], scale: 0.54, left: [-1.4, 0.2, -15] },
  [MINIGUN]: { ...rifle, at: [6.5, -9, 20], left: [-1, 2, -10] },
};
export const poseOf = (w: WeaponDef): Pose => POSES[w.id] ?? (w.kind === 'melee' ? blade : MUZZLE[w.id] < 18 ? pistol : rifle);

/** Middle of the barrel's front end, read off the model: the bore sits at a different height on every gun. */
const tips = new Map<THREE.BufferGeometry, THREE.Vector3>();
function tipOf(g: THREE.BufferGeometry): THREE.Vector3 {
  let tip = tips.get(g);
  if (!tip) {
    const p = g.getAttribute('position');
    let front = Infinity, lo = Infinity, hi = -Infinity;
    for (let i = 0; i < p.count; i++) front = Math.min(front, p.getZ(i));
    for (let i = 0; i < p.count; i++) if (p.getZ(i) < front + 0.5) { lo = Math.min(lo, p.getY(i)); hi = Math.max(hi, p.getY(i)); }
    tips.set(g, tip = new THREE.Vector3(0, (lo + hi) / 2, front));
  }
  return tip;
}

export interface ViewInput { weapon: WeaponDef; team: number; skin: number; speed: number; ground: boolean; reloading: boolean; spin: number; yaw: number; pitch: number }

export class ViewModel {
  root = new THREE.Group();
  private gun = new THREE.Group();
  private mesh = new THREE.Mesh(weaponGeo(0, 0), figureMat);
  private arms = new THREE.Mesh(this.mesh.geometry, figureMat);
  private barrels = new THREE.Mesh(barrelGeo(), figureMat);
  private key = '';
  private draw = 0;
  private swing = 0;
  private bob = 0;
  private busy = 0;
  /** Recoil springs: back, up, twist. */
  private jolt = [0, 0, 0];
  private side = 1;
  private sway = { x: 0, y: 0 };
  private last = { yaw: 0, pitch: 0 };

  constructor() {
    this.gun.add(this.mesh, this.arms, this.barrels);
    this.root.add(this.gun);
  }

  fire(w: WeaponDef): void {
    if (w.kind === 'melee') { this.swing = 1; return; }
    const j = recoilOf(w).jolt;
    this.side = -this.side;
    this.jolt[0] = Math.min(this.jolt[0] + j[0], j[0] * 1.6);
    this.jolt[1] = Math.min(this.jolt[1] + j[1], j[1] * 1.6);
    this.jolt[2] = j[2] * this.side;
  }

  update(v: ViewInput, camera: THREE.PerspectiveCamera, dt: number): void {
    const w = v.weapon, p = poseOf(w), key = `${w.id}.${v.team}.${v.skin}`;
    if (key !== this.key) {
      this.key = key;
      this.draw = 1;
      this.jolt.fill(0);
      this.mesh.geometry = weaponGeo(w.id, v.team);
      this.arms.geometry = viewArms(v.team, v.skin, w.id, p);
    }
    // Undo the camera's own lens, so a wide field of view does not stretch the weapon.
    const lens = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / LENS;
    this.root.scale.set(lens * SHRINK, lens * SHRINK, SHRINK);

    const k = 1 - Math.exp(-12 * dt), clamp = THREE.MathUtils.clamp;
    this.jolt = this.jolt.map((x, i) => x * Math.exp(-(i ? 11 : 14) * dt));
    this.swing = Math.max(0, this.swing - dt * 3.4);
    this.draw *= Math.exp(-9 * dt);
    this.busy += ((v.reloading ? 1 : 0) - this.busy) * k;
    const speed = v.ground ? v.speed : 0, amp = 0.05 + Math.min(1, speed / 300) * 0.4;
    this.bob += dt * (3 + speed * 0.026);
    this.sway.x += (clamp((angDelta(this.last.yaw, v.yaw) / Math.max(dt, 0.004)) * 0.16, -1.4, 1.4) - this.sway.x) * k;
    this.sway.y += (clamp(((v.pitch - this.last.pitch) / Math.max(dt, 0.004)) * 0.16, -1, 1) - this.sway.y) * k;
    this.last = { yaw: v.yaw, pitch: v.pitch };

    const [back, up, twist] = this.jolt, s = Math.sin(this.swing * Math.PI), [x, y, z] = p.at;
    this.gun.position.set(
      x + Math.sin(this.bob) * amp + this.sway.x - s * 9,
      y + Math.abs(Math.cos(this.bob)) * amp - this.sway.y - this.draw * 12 - this.busy * 1.8 + up * 2,
      -z + back - s * 9);
    this.gun.rotation.set(p.turn[0] + up - this.draw * 0.8 - this.busy * 0.3 - s * 0.9, p.turn[1] + s * 0.7 + twist, p.turn[2] + this.busy * 0.35 + twist * 1.5);
    this.gun.scale.setScalar(p.scale);
    this.barrels.visible = w.id === MINIGUN;
    this.barrels.rotation.z += v.spin * dt * 28;
  }

  muzzle(): THREE.Vector3 {
    this.root.updateWorldMatrix(true, true);
    return this.gun.localToWorld(tipOf(this.mesh.geometry).clone());
  }
}
