import { cleanLoadout, cleanSkin, DEFAULT_LOADOUT, type Loadout } from '../../shared/defs.ts';
import { MAPS } from '../../shared/map.ts';
import { modeIndex } from '../../shared/modes.ts';

export interface Settings {
  name: string; loadout: Loadout; sens: number; fov: number; volume: number; quality: 'high' | 'low';
  /** Chosen character, an index into SKIN_NAMES. */
  skin: number;
  /** The last local game: mode id, map index and total number of players. */
  mode: string; map: number; players: number;
}

const defaults: Settings = { name: '', loadout: DEFAULT_LOADOUT, sens: 3, fov: 90, volume: 0.6, quality: 'high', skin: 0, mode: 'standard', map: 1, players: 10 };
const KEY = 'headshot.settings'; // the game's old name, kept so players do not lose their settings

export const settings: Settings = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return {
      ...defaults, ...saved, loadout: cleanLoadout(saved?.loadout), skin: cleanSkin(saved?.skin),
      mode: modeIndex(saved?.mode) >= 0 ? saved.mode : defaults.mode, map: MAPS[saved?.map] ? saved.map : defaults.map,
      players: Number.isInteger(saved?.players) ? Math.max(2, Math.min(16, saved.players)) : defaults.players,
    };
  } catch { return { ...defaults, loadout: [...DEFAULT_LOADOUT] }; }
})();
export const saveSettings = (): void => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ } };
