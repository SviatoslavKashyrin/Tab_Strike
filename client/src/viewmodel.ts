import * as THREE from 'three/webgpu';
import type { WeaponDef } from '../../shared/defs.ts';
import { angDelta } from '../../shared/math.ts';
import { recoilOf } from '../../shared/recoil.ts';
import { figureMat } from './materials.ts';
import type { Grip } from './kit.ts';
import { barrelGeo, type Hold, MINIGUN, MUZZLE, type Palm, viewArms, weaponGeo } from './models.ts';

/**
 * First-person weapon, laid out as in Counter-Strike 2: low on the right, barrel turned in towards the crosshair,
 * right hand on the grip, left hand reaching in from below. Positions are real sizes seen through a narrow lens.
 */
const LENS = Math.tan(THREE.MathUtils.degToRad(47 / 2));
/** Shrunk towards the eye it looks the same, but stays inside the player's own hull and never pokes through walls. */
const SHRINK = 0.34;

type V = [number, number, number];
/** Grip position (right, up, forward), turn (muzzle up, muzzle left, roll), model scale and what the hands hold. */
interface Pose extends Hold { at: V; turn: V; scale: number }

const FIST: Grip = { bend: [0.75, 1.9], index: [0.45, 1.1], thumb: [1.25, 0.75] };
const CUP: Grip = { bend: [0.75, 1.7], thumb: [0.6, 0.5] };
const FLAT: Grip = { bend: [0.2, 0.5], thumb: [0.2, 0.2] };
/** Right hand on a pistol grip: palm behind it on the right, fingers around the front, thumb on the left. */
const onGrip = (y = -0.4, z = 0.6, x = 1.1): Palm => ({ at: [x - 0.2, y, z + 1.1], face: [-0.78, 0, -0.62], thumb: [0, 1, 0], elbow: [x + 9, y - 13, z + 22], grip: FIST });
/** Right hand on the neck of a shotgun's stock. */
const onStock = (z: number): Palm => ({ at: [1.1, 0.8, z], face: [-0.9, -0.35, -0.3], thumb: [0, 0.8, -0.6], elbow: [10, -13, z + 20], grip: FIST });
/** Left hand cupping the fore-end from below and from the left. */
const under = (y: number, z: number, x = -0.8, grip = CUP): Palm => ({ at: [x, y, z], face: [-0.25, 0.95, 0.1], thumb: [-0.45, 0, -0.9], elbow: [x - 15, y - 20, z + 17], grip });
/** Left hand on an upright magazine. */
const onMag = (y: number, z: number): Palm => ({ at: [-1.1, y, z], face: [1, 0, 0], thumb: [0, 1, 0.35], elbow: [-15, y - 17, z + 17], grip: FIST });
/** Left hand over the right one, for pistols. */
const wrap: Palm = { at: [-1.7, -1.5, 0.2], face: [0.95, 0, -0.3], thumb: [0, 1, -0.2], elbow: [-14, -15, 20], grip: { bend: [0.8, 1.7], thumb: [0.35, 0.1] } };

const rifle: Pose = { at: [10.4, -9.2, 25], turn: [0.06, 0.13, -0.04], scale: 0.64, right: onGrip(), left: under(3.7, -16) };
const pistol: Pose = { at: [8.6, -8, 29], turn: [0.05, 0.1, 0], scale: 0.72, right: onGrip(), left: wrap };
const blade: Pose = { at: [11.6, -9.4, 28], turn: [-0.45, 0.4, -0.3], scale: 0.75, right: onGrip(0, 0, 0.8) };
const POSES: Record<number, Pose> = {
  0: { ...rifle, at: [10, -8.6, 25], scale: 0.68, right: onStock(3), left: under(-0.1, -14.5) },
  1: pistol,
  3: { ...rifle, at: [12.4, -9.6, 29], scale: 0.4, left: under(5.2, -13, -1, FLAT) },
  4: { ...rifle, at: [10.2, -8.6, 25], right: onStock(3), left: under(-1.5, -20) },
  5: { ...blade, at: [11.4, -10.6, 28] },
  8: { ...rifle, scale: 0.56, left: under(0.5, -17) },
  9: { ...rifle, at: [10, -8.8, 26], scale: 0.7, left: onMag(-1, -9) },
  10: blade,
  11: pistol,
  12: blade,
  13: pistol,
  14: { ...pistol, at: [9.6, -8.6, 29], turn: [0.05, 0.04, 0], scale: 0.86, left: { ...onGrip(), at: [-9.9, -0.4, 1.7], face: [0.78, 0, -0.62], elbow: [-19, -13, 22] } },
  15: { ...pistol, scale: 0.68 },
  18: rifle,
  28: { ...rifle, at: [10.6, -9.6, 28], scale: 0.48, right: onGrip(-3.6, 9.6), left: under(-4.5, -16) },
  38: { ...rifle, scale: 0.54, left: under(2.8, -20) },
  [MINIGUN]: { ...rifle, at: [10.5, -11, 26], left: under(-3, -12) },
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
