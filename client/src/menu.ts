import { fitsSlot, LOADOUT_WEAPONS, MELEE_SLOT, WEAPONS } from '../../shared/defs.ts';
import { MODES } from '../../shared/modes.ts';
import { el } from './hud.ts';
import { saveSettings, settings } from './settings.ts';

/** Start screen, which doubles as the pause and weapon-change screen. */
export class Menu {
  root = document.getElementById('menu')!;
  private go = el('button', 'go', 'Загрузка…') as HTMLButtonElement;
  private err = el('div', 'err');
  private cards: HTMLElement[];
  private slots: HTMLElement[];
  private modes = new Map<string, HTMLElement>();
  private about = el('p', 'hint');
  private slotbar: HTMLElement;
  private gear = el('h3');
  /** Slot that the next picked weapon goes into. */
  private active = 0;
  onPlay: () => void = () => {};
  onChange: () => void = () => {};

  constructor() {
    this.slots = [0, 1, 2].map(i => {
      const b = el('button');
      b.addEventListener('click', () => { this.active = i; this.sync(); });
      return b;
    });
    this.cards = LOADOUT_WEAPONS.map(w => {
      const b = el('button', '', el('b', '', w.name), el('span', '', w.info));
      b.addEventListener('click', () => { this.pick(w.id); this.sync(); });
      return b;
    });
    this.slotbar = el('div', 'slotbar', ...this.slots);
    for (const [id, text] of [['all', 'Все режимы'], ...MODES.map(m => [m.id, m.name])]) {
      const b = el('button', '', text);
      b.addEventListener('click', () => { settings.mode = id; this.address(); this.sync(); });
      this.modes.set(id, b);
    }
    this.address();
    const name = el('input') as HTMLInputElement;
    name.type = 'text'; name.maxLength = 18; name.placeholder = 'Игрок'; name.value = settings.name;
    name.addEventListener('input', () => { settings.name = name.value; saveSettings(); });
    const range = (label: string, key: 'sens' | 'fov' | 'volume', min: number, max: number, step: number) => {
      const i = el('input') as HTMLInputElement, out = el('span', '', `${label}: ${settings[key]}`);
      Object.assign(i, { type: 'range', min, max, step });
      i.value = String(settings[key]);
      i.addEventListener('input', () => { settings[key] = Number(i.value); out.textContent = `${label}: ${i.value}`; this.sync(); });
      return el('label', '', out, i);
    };
    const q = el('select') as HTMLSelectElement;
    q.append(new Option('Высокая', 'high'), new Option('Быстрая', 'low'));
    q.value = settings.quality;
    q.addEventListener('change', () => { settings.quality = q.value as 'high' | 'low'; this.sync(); });
    this.go.disabled = true;
    this.go.addEventListener('click', () => this.onPlay());
    const invite = el('button', '', 'Скопировать ссылку для друзей');
    invite.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(location.href); invite.textContent = 'Ссылка скопирована'; } catch { invite.textContent = location.href; }
    });
    const keys = el('div', 'keys');
    for (const [k, v] of [['WASD', 'движение'], ['Пробел', 'прыжок'], ['Shift / C', 'присесть'], ['ЛКМ', 'огонь'], ['ПКМ', 'прицел, раскрутка'], ['1 2 3, Q', 'оружие, голосование'], ['Tab', 'счёт'], ['Y', 'чат'], ['B', 'меню и режимы'], ['F', 'полный экран']]) keys.append(el('div', '', el('b', '', k), ` ${v}`));
    this.root.append(el('div', 'panel', el('h1', '', 'Tab Strike'), el('div', 'modes', ...this.modes.values()), this.about,
      el('div', 'row', this.go, el('label', '', 'Имя', name), invite), this.err,
      this.gear, this.slotbar, el('div', 'weapons', ...this.cards),
      el('div', 'row', range('Чувствительность', 'sens', 0.5, 10, 0.1), range('Обзор', 'fov', 75, 110, 1), range('Громкость', 'volume', 0, 1, 0.05), el('label', '', 'Графика', q)), keys));
    this.sync();
  }

  /** Keep the address in step with the mode, so a copied link leads friends to the same match. */
  private address(): void {
    const u = new URL(location.href);
    if (settings.mode === 'all') u.searchParams.delete('mode'); else u.searchParams.set('mode', settings.mode);
    history.replaceState(null, '', u);
  }

  /** A weapon already carried in another slot trades places with the current one. */
  private pick(id: number): void {
    if (!fitsSlot(id, this.active)) return;
    const l = settings.loadout, other = l.indexOf(id), old = l[this.active];
    l[this.active] = id;
    if (other >= 0 && other !== this.active) l[other] = old;
  }

  private sync(): void {
    const l = settings.loadout, koth = settings.mode === 'koth';
    for (const [id, b] of this.modes) { b.classList.toggle('on', id === settings.mode); b.setAttribute('aria-pressed', String(id === settings.mode)); }
    this.about.textContent = MODES.find(m => m.id === settings.mode)?.info ?? 'Начинается со «Стандарта», после каждого матча игроки голосуют за следующий режим';
    // Elsewhere the mode hands out the guns and only the melee weapon is yours to choose.
    if (!koth) this.active = MELEE_SLOT;
    this.slotbar.hidden = !koth;
    this.gear.textContent = koth ? 'Набор оружия' : 'Оружие ближнего боя';
    this.slots.forEach((b, i) => {
      b.replaceChildren(el('i', '', String(i + 1)), el('b', '', WEAPONS[l[i]].name));
      b.classList.toggle('on', i === this.active);
      b.setAttribute('aria-pressed', String(i === this.active));
    });
    this.cards.forEach((c, id) => {
      c.hidden = !koth && !fitsSlot(id, MELEE_SLOT);
      (c as HTMLButtonElement).disabled = !fitsSlot(id, this.active);
      c.classList.toggle('on', l[this.active] === id);
      c.dataset.slot = l.includes(id) ? String(l.indexOf(id) + 1) : '';
      c.setAttribute('aria-pressed', String(l.includes(id)));
    });
    saveSettings();
    this.onChange();
  }
  ready(inGame: boolean): void { this.go.disabled = false; this.go.textContent = inGame ? 'Продолжить' : 'Играть'; }
  busy(t: string): void { this.go.disabled = true; this.go.textContent = t; }
  error(t: string): void { this.err.textContent = t; }
  show(on: boolean): void { this.root.classList.toggle('on', on); }
}
