import { modeIndex } from '../../shared/modes.ts';
import { cleanLoadout, DEFAULT_LOADOUT, type Loadout } from '../../shared/defs.ts';

export interface Settings { name: string; mode: string; loadout: Loadout; sens: number; fov: number; volume: number; quality: 'high' | 'low' }

const defaults: Settings = { name: '', mode: 'all', loadout: DEFAULT_LOADOUT, sens: 3, fov: 90, volume: 0.6, quality: 'high' };
const KEY = 'headshot.settings'; // the game's old name, kept so players do not lose their settings

export const settings: Settings = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    // An invite link carries the mode and wins over the last choice.
    const mode = new URLSearchParams(location.search).get('mode') ?? saved?.mode;
    return { ...defaults, ...saved, loadout: cleanLoadout(saved?.loadout), mode: modeIndex(mode) >= 0 ? mode : 'all' };
  } catch { return { ...defaults, loadout: [...DEFAULT_LOADOUT] }; }
})();
export const saveSettings = (): void => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ } };
