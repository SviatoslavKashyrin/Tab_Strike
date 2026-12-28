import { cleanLoadout, cleanSkin, DEFAULT_LOADOUT, type Loadout } from '../../shared/defs.ts';
import { MAPS } from '../../shared/map.ts';
import { modeIndex } from '../../shared/modes.ts';

/** Look of the crosshair, sizes in pixels. */
export interface Cross { color: string; size: number; width: number; gap: number; alpha: number; dot: boolean; tee: boolean; outline: boolean; dynamic: boolean }
export const defaultCross: Cross = { color: '#fff6de', size: 8, width: 2, gap: 4, alpha: 1, dot: false, tee: false, outline: true, dynamic: true };
/** Ranges for the sliders, also used to check saved values. */
export const CROSS_RANGE = { size: [0, 30, 1], width: [1, 8, 1], gap: [0, 20, 1], alpha: [0.2, 1, 0.05] } as const;
function cleanCross(c: unknown): Cross {
  const out: Cross = { ...defaultCross }, from = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
  if (typeof from.color === 'string' && /^#[0-9a-f]{6}$/i.test(from.color)) out.color = from.color;
  for (const k of ['size', 'width', 'gap', 'alpha'] as const) { const v = from[k]; if (typeof v === 'number' && v >= CROSS_RANGE[k][0] && v <= CROSS_RANGE[k][1]) out[k] = v; }
  for (const k of ['dot', 'tee', 'outline', 'dynamic'] as const) if (typeof from[k] === 'boolean') out[k] = from[k] as boolean;
  return out;
}

export interface Settings {
  cross: Cross;
  name: string; loadout: Loadout; sens: number; fov: number; volume: number; quality: 'high' | 'low';
  /** Chosen character, an index into SKIN_NAMES. */
  skin: number;
  /** The last local game: mode id, map index and total number of players. */
  mode: string; map: number; players: number;
}

const defaults: Settings = { cross: defaultCross, name: '', loadout: DEFAULT_LOADOUT, sens: 3, fov: 90, volume: 0.6, quality: 'high', skin: 0, mode: 'standard', map: 1, players: 10 };
const KEY = 'headshot.settings'; // the game's old name, kept so players do not lose their settings

export const settings: Settings = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return {
      ...defaults, ...saved, loadout: cleanLoadout(saved?.loadout), skin: cleanSkin(saved?.skin), cross: cleanCross(saved?.cross),
      mode: modeIndex(saved?.mode) >= 0 ? saved.mode : defaults.mode, map: MAPS[saved?.map] ? saved.map : defaults.map,
      players: Number.isInteger(saved?.players) ? Math.max(2, Math.min(16, saved.players)) : defaults.players,
    };
  } catch { return { ...defaults, cross: { ...defaultCross }, loadout: [...DEFAULT_LOADOUT] }; }
})();
export const saveSettings = (): void => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ } };
