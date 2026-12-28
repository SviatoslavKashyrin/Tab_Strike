import { BTN } from '../../shared/defs.ts';
import { clamp } from '../../shared/math.ts';
import { settings } from './settings.ts';

const KEYS: Record<string, number> = {
  KeyW: BTN.FWD, ArrowUp: BTN.FWD, KeyS: BTN.BACK, ArrowDown: BTN.BACK, KeyA: BTN.LEFT, ArrowLeft: BTN.LEFT, KeyD: BTN.RIGHT, ArrowRight: BTN.RIGHT,
  Space: BTN.JUMP, ShiftLeft: BTN.DUCK, ControlLeft: BTN.DUCK, KeyC: BTN.DUCK,
};

/** Physical key codes, so controls work the same on a Russian or Latin layout. */
export class Input {
  yaw = 0;
  pitch = 0;
  slot = 0;
  prevSlot = 1;
  zoomed = false;
  /** One gun and one melee weapon: slot 2 does not exist. */
  single = false;
  scores = false;
  locked = false;
  /** True when the OS pointer acceleration is bypassed. */
  raw = false;
  private unbatched = false;
  private held = new Set<string>();
  private mouse = 0;
  /** Presses shorter than a tick still register. */
  private tapped = 0;
  onKey: (code: string) => boolean = () => false;
  onLock: (locked: boolean) => void = () => {};
  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) this.release();
      this.onLock(this.locked);
    });
    addEventListener('blur', () => this.release());
    addEventListener('keydown', e => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (this.locked) e.preventDefault();
      if (e.repeat || this.onKey(e.code) || !this.locked) return;
      if (e.code === 'Tab') this.scores = true;
      if (/^Digit[123]$/.test(e.code)) this.select(Number(e.code[5]) - 1);
      if (e.code === 'KeyQ') this.select(this.prevSlot);
      this.held.add(e.code);
      this.tapped |= KEYS[e.code] ?? 0;
    });
    addEventListener('keyup', e => { this.held.delete(e.code); if (e.code === 'Tab') this.scores = false; });
    addEventListener('mousedown', e => {
      if (!this.locked) return;
      const b = e.button === 0 ? BTN.FIRE : e.button === 2 ? BTN.ALT : 0;
      this.mouse |= b;
      this.tapped |= b;
    });
    addEventListener('mouseup', e => { this.mouse &= ~(e.button === 0 ? BTN.FIRE : e.button === 2 ? BTN.ALT : 0); });
    addEventListener('contextmenu', e => e.preventDefault());
    // Raw updates arrive as the device reports them; mousemove is batched to the frame rate and
    // repeats the same motion, so it is only a fallback (pointerrawupdate needs HTTPS or localhost).
    addEventListener('pointerrawupdate', e => {
      const m = e as PointerEvent;
      if (!this.locked || m.pointerType !== 'mouse' || (!m.movementX && !m.movementY)) return;
      this.unbatched = true;
      this.turn(m.movementX, m.movementY);
    });
    addEventListener('mousemove', e => { if (this.locked && !this.unbatched) this.turn(e.movementX, e.movementY); });
    addEventListener('wheel', e => { if (this.locked && e.deltaY) this.select(this.single ? 2 - this.slot : (this.slot + (e.deltaY > 0 ? 1 : 2)) % 3); }, { passive: true });
    // Ctrl is crouch: ask before Ctrl+W closes a running match.
    addEventListener('beforeunload', e => { if (this.locked) e.preventDefault(); });
  }

  private turn(dx: number, dy: number): void {
    // Some browsers emit a single huge delta on lock; ignore it.
    if (Math.abs(dx) > 700 || Math.abs(dy) > 700) return;
    const k = settings.sens * 0.022 * (Math.PI / 180) * (this.zoomed ? 0.3 : 1); // same scale as Source's m_yaw
    this.yaw = (this.yaw - dx * k) % (Math.PI * 2);
    this.pitch = clamp(this.pitch - dy * k, -1.55, 1.55);
  }

  select(s: number): void {
    if (this.single && s === 1) s = 2;
    if (s !== this.slot) { this.prevSlot = this.slot; this.slot = s; }
  }
  release(): void { this.held.clear(); this.mouse = this.tapped = 0; this.scores = false; }

  async lock(): Promise<void> {
    try {
      // Raw input: no OS acceleration.
      await this.canvas.requestPointerLock({ unadjustedMovement: true });
      this.raw = true;
    } catch (e) {
      if ((e as DOMException).name !== 'NotSupportedError') throw e;
      await this.canvas.requestPointerLock();
      this.raw = false;
    }
  }

  sample(): number {
    let b = this.mouse | this.tapped;
    this.tapped = 0;
    for (const k of this.held) b |= KEYS[k] ?? 0;
    return b;
  }
}
