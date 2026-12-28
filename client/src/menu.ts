import { fitsSlot, LOADOUT_WEAPONS, SKIN_NAMES, WEAPONS } from '../../shared/defs.ts';
import { KOTH_MAP, MAPS } from '../../shared/map.ts';
import { MODES } from '../../shared/modes.ts';
import { el } from './hud.ts';
import { CROSS_COLORS, Crosshair } from './crosshair.ts';
import { CROSS_RANGE, defaultCross, saveSettings, settings } from './settings.ts';

type Screen = 'main' | 'local' | 'settings' | 'pause';
const button = (cls: string, text: string, on: () => void): HTMLButtonElement => {
  const b = el('button', cls, text) as HTMLButtonElement;
  b.addEventListener('click', on);
  return b;
};

/** Everything outside the match: start screen, local game set-up, settings and pause. */
export class Menu {
  root = document.getElementById('menu')!;
  private screens: Record<Screen, HTMLElement>;
  private screen: Screen = 'main';
  /** Where "back" leads from the settings. */
  private from: Screen = 'main';
  private playing = false;
  private go: HTMLButtonElement;
  private start: HTMLButtonElement;
  private errors: HTMLElement[] = [];
  private skins: HTMLElement[];
  private modes: HTMLElement[];
  private maps: HTMLButtonElement[];
  private about = el('p', 'hint');
  private gear: HTMLElement;
  private cards: HTMLElement[];
  private slots: HTMLElement[];
  private sample = new Crosshair();
  /** Bring the crosshair controls in line with the settings. */
  private crossSync: (() => void)[] = [];
  /** Slot that the next picked weapon goes into. */
  private active = 0;
  onOnline: () => void = () => {};
  onLocal: () => void = () => {};
  onResume: () => void = () => {};
  onLeave: () => void = () => {};
  onChange: () => void = () => {};

  constructor() {
    const err = () => { const e = el('div', 'err'); this.errors.push(e); return e; };
    const title = (t: string) => el('h2', '', t);

    // --- start screen
    const name = el('input') as HTMLInputElement;
    Object.assign(name, { type: 'text', maxLength: 18, placeholder: 'Игрок', value: settings.name });
    name.addEventListener('input', () => { settings.name = name.value; saveSettings(); });
    this.go = button('go', 'Загрузка…', () => this.onOnline());
    this.go.disabled = true;
    const localBtn = button('big', 'Локальная игра', () => this.open('local')), settingsBtn = button('big', 'Настройки', () => this.open('settings'));
    const invite = button('', 'Скопировать ссылку для друзей', async () => {
      try { await navigator.clipboard.writeText(location.href); invite.textContent = 'Ссылка скопирована'; } catch { invite.textContent = location.href; }
    });
    this.skins = SKIN_NAMES.map((n, i) => button('', n, () => { settings.skin = i; this.sync(); }));
    const main = el('div', 'panel', el('h1', '', 'Tab Strike'), el('label', 'name', 'Имя', name), el('div', 'skins', el('span', '', 'Персонаж'), ...this.skins), el('div', 'stack', this.go, localBtn, settingsBtn), err(),
      el('p', 'hint', 'В онлайне режим и карту выбирают голосованием. В локальной игре против ботов всё выбираете вы.'), el('div', 'row', invite));

    // --- local game
    this.modes = MODES.map(m => button('', m.name, () => { settings.mode = m.id; this.sync(); }));
    this.maps = MAPS.map((m, i) => {
      const b = button('', '', () => { settings.map = i; this.sync(); });
      b.append(el('b', '', m.name), el('span', '', m.info));
      return b;
    });
    this.start = button('go', 'Начать', () => this.onLocal());
    this.start.disabled = true;
    const local = el('div', 'panel', title('Локальная игра'), el('h3', '', 'Режим'), el('div', 'modes', ...this.modes), this.about, el('h3', '', 'Карта'), el('div', 'weapons', ...this.maps),
      el('div', 'row', this.range('Игроков вместе с ботами', 'players', 2, 16, 2)), el('div', 'row', this.start, button('big', 'Назад', () => this.open('main'))), err());

    // --- settings
    const q = el('select') as HTMLSelectElement;
    q.append(new Option('Высокая', 'high'), new Option('Быстрая', 'low'));
    q.value = settings.quality;
    q.addEventListener('change', () => { settings.quality = q.value as 'high' | 'low'; this.sync(); });
    const keys = el('div', 'keys');
    for (const [k, v] of [['WASD', 'движение'], ['Пробел', 'прыжок'], ['Shift / C', 'присесть'], ['ЛКМ', 'огонь'], ['ПКМ', 'прицел, раскрутка'], ['1 2 3, Q', 'оружие'], ['1–6', 'голосование'], ['Tab', 'счёт'], ['Y', 'чат'], ['B, Esc', 'меню'], ['F', 'полный экран']]) keys.append(el('div', '', el('b', '', k), ` ${v}`));
    const options = el('div', 'panel', title('Настройки'), el('div', 'options', this.range('Чувствительность мыши', 'sens', 0.5, 10, 0.1), this.range('Угол обзора', 'fov', 75, 110, 1), this.range('Громкость', 'volume', 0, 1, 0.05), el('label', '', 'Графика', q)),
      el('h3', '', 'Прицел'), this.crossBox(), el('h3', '', 'Управление'), keys, el('div', 'row', button('big', 'Назад', () => this.open(this.from))));

    // --- pause, with the weapon set for the one mode that uses it
    this.slots = [0, 1, 2].map(i => button('', '', () => { this.active = i; this.sync(); }));
    this.cards = LOADOUT_WEAPONS.map(w => {
      const b = button('', '', () => { this.pick(w.id); this.sync(); });
      b.append(el('b', '', w.name), el('span', '', w.info));
      return b;
    });
    this.gear = el('div', 'gear', el('h3', '', 'Набор для «Царя горы»'), el('div', 'slotbar', ...this.slots), el('div', 'weapons', ...this.cards),
      el('p', 'hint', 'Выберите слот, затем оружие. На базе набор сменится сразу, в бою — после возрождения.'));
    this.gear.hidden = true;
    const pause = el('div', 'panel', title('Пауза'), el('div', 'stack', button('go', 'Продолжить', () => this.onResume()), button('big', 'Настройки', () => this.open('settings')), button('big', 'Выйти в главное меню', () => this.onLeave())), err(), this.gear);

    this.screens = { main, local, settings: options, pause };
    this.root.append(main, local, options, pause);
    this.open('main');
    this.sync();
  }

  private range(label: string, key: 'sens' | 'fov' | 'volume' | 'players', min: number, max: number, step: number): HTMLElement {
    const i = el('input') as HTMLInputElement, out = el('span', '', `${label}: ${settings[key]}`);
    Object.assign(i, { type: 'range', min, max, step });
    i.value = String(settings[key]);
    i.addEventListener('input', () => { settings[key] = Number(i.value); out.textContent = `${label}: ${i.value}`; this.sync(); });
    return el('label', '', out, i);
  }

  /** Crosshair editor: every change shows at once on the sample, half of it light and half dark. */
  private crossBox(): HTMLElement {
    const c = settings.cross;
    const slider = (label: string, key: keyof typeof CROSS_RANGE): HTMLElement => {
      const i = el('input') as HTMLInputElement, out = el('span'), [min, max, step] = CROSS_RANGE[key];
      Object.assign(i, { type: 'range', min, max, step });
      i.addEventListener('input', () => { c[key] = Number(i.value); this.sync(); });
      this.crossSync.push(() => { i.value = String(c[key]); out.textContent = `${label}: ${key === 'alpha' ? `${Math.round(c.alpha * 100)}%` : c[key]}`; });
      return el('label', '', out, i);
    };
    const toggle = (label: string, key: 'dot' | 'tee' | 'outline' | 'dynamic'): HTMLElement => {
      const b = button('', label, () => { c[key] = !c[key]; this.sync(); });
      this.crossSync.push(() => { b.classList.toggle('on', c[key]); b.setAttribute('aria-pressed', String(c[key])); });
      return b;
    };
    const names = ['Светлый', 'Зелёный', 'Голубой', 'Жёлтый', 'Красный', 'Розовый'];
    const swatches = CROSS_COLORS.map((color, n) => {
      const b = button('', '', () => { c.color = color; this.sync(); });
      b.style.setProperty('--c', color);
      b.title = names[n];
      b.setAttribute('aria-label', names[n]);
      this.crossSync.push(() => { b.classList.toggle('on', c.color === color); b.setAttribute('aria-pressed', String(c.color === color)); });
      return b;
    });
    const own = el('input') as HTMLInputElement;
    Object.assign(own, { type: 'color', title: 'Свой цвет' });
    own.setAttribute('aria-label', 'Свой цвет');
    own.addEventListener('input', () => { c.color = own.value; this.sync(); });
    this.crossSync.push(() => { own.value = c.color; });
    return el('div', 'crossbox', el('div', 'sample', this.sample.root),
      el('div', 'options', slider('Длина линий', 'size'), slider('Толщина', 'width'), slider('Зазор в центре', 'gap'), slider('Непрозрачность', 'alpha')),
      el('div', 'checks', el('div', 'swatches', ...swatches, own), toggle('Точка в центре', 'dot'), toggle('Без верхней линии', 'tee'), toggle('Обводка', 'outline'), toggle('Расширяется при стрельбе', 'dynamic'),
        button('', 'Сбросить прицел', () => { Object.assign(c, defaultCross); this.sync(); })));
  }

  /** A weapon already carried in another slot trades places with the current one. */
  private pick(id: number): void {
    if (!fitsSlot(id, this.active)) return;
    const l = settings.loadout, other = l.indexOf(id), old = l[this.active];
    l[this.active] = id;
    if (other >= 0 && other !== this.active) l[other] = old;
  }

  private sync(): void {
    const l = settings.loadout, mode = MODES.find(m => m.id === settings.mode)!, koth = mode.kind === 'koth';
    const mark = (b: HTMLElement, on: boolean) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); };
    this.skins.forEach((b, i) => mark(b, i === settings.skin));
    this.modes.forEach((b, i) => mark(b, MODES[i] === mode));
    this.about.textContent = koth ? `${mode.info}. Только на карте «${MAPS[KOTH_MAP].name}»` : mode.info;
    this.maps.forEach((b, i) => { b.disabled = koth && i !== KOTH_MAP; mark(b, i === (koth ? KOTH_MAP : settings.map)); });
    this.slots.forEach((b, i) => { b.replaceChildren(el('i', '', String(i + 1)), el('b', '', WEAPONS[l[i]].name)); mark(b, i === this.active); });
    this.cards.forEach((c, i) => {
      const id = LOADOUT_WEAPONS[i].id;
      (c as HTMLButtonElement).disabled = !fitsSlot(id, this.active);
      mark(c, l[this.active] === id);
      c.dataset.slot = l.includes(id) ? String(l.indexOf(id) + 1) : '';
    });
    this.sample.style(settings.cross);
    for (const f of this.crossSync) f();
    saveSettings();
    this.onChange();
  }

  open(s: Screen): void {
    if (s === 'settings') this.from = this.screen;
    this.screen = s;
    for (const [k, e] of Object.entries(this.screens)) e.hidden = k !== s;
    this.root.classList.toggle('start', s === 'main');
    this.root.scrollTop = 0;
  }
  /** The start screen is up, so the chosen character stands beside it. */
  get atStart(): boolean { return this.screen === 'main'; }
  /** Loading is over, or a match has just ended or begun. */
  ready(playing: boolean): void {
    this.playing = playing;
    this.go.disabled = this.start.disabled = false;
    this.go.textContent = 'Играть';
    this.open(playing ? 'pause' : 'main');
  }
  busy(t: string): void { this.go.disabled = this.start.disabled = true; this.go.textContent = t; }
  error(t: string): void { for (const e of this.errors) e.textContent = t; }
  weapons(on: boolean): void { this.gear.hidden = !on; }
  show(on: boolean): void {
    if (on && this.playing) this.open('pause');
    this.root.classList.toggle('on', on);
  }
}
