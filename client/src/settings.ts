import { cleanLoadout, DEFAULT_LOADOUT, type Loadout } from '../../shared/defs.ts';

export interface Settings { name: string; loadout: Loadout; sens: number; fov: number; volume: number; quality: 'high' | 'low' }

const defaults: Settings = { name: '', loadout: DEFAULT_LOADOUT, sens: 3, fov: 90, volume: 0.6, quality: 'high' };
const KEY = 'headshot.settings';

export const settings: Settings = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...defaults, ...saved, loadout: cleanLoadout(saved?.loadout) };
  } catch { return { ...defaults }; }
})();
export const saveSettings = (): void => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ } };
