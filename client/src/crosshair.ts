import { el } from './hud.ts';
import type { Cross } from './settings.ts';

export const CROSS_COLORS = ['#fff6de', '#4dff6a', '#38e8ff', '#ffe23d', '#ff5a4d', '#ff6bf0'];

/** The crosshair on the HUD and its sample in the settings: four bars and a dot, all drawn with CSS. */
export class Crosshair {
  root = el('div', 'xhair', el('i'), el('i'), el('i'), el('i'), el('b'));
  private c!: Cross;
  private open = 0;

  style(c: Cross): void {
    this.c = c;
    const s = this.root.style;
    s.setProperty('--c', c.color);
    s.setProperty('--len', `${c.size}px`);
    s.setProperty('--w', `${c.width}px`);
    s.setProperty('--line', c.outline ? '1px' : '0px');
    s.opacity = String(c.alpha);
    this.root.classList.toggle('dot', c.dot);
    this.root.classList.toggle('tee', c.tee);
    this.spread(this.open);
  }
  /** `px` is the radius of the cone the next shot falls into. */
  spread(px: number): void {
    this.open = px;
    this.root.style.setProperty('--gap', `${(this.c.gap + (this.c.dynamic ? px : 0)).toFixed(1)}px`);
  }
}
