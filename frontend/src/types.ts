import { mappingActions, numericSettings } from './settingsSchema';

export type Mode = 'mouse' | 'browser' | 'presentation' | 'media' | 'reading';
export type Page = 'dashboard' | 'mouse' | 'reading' | 'presentation' | 'media' | 'browser' | 'settings' | 'history' | 'about';
export type Action = { name: string; value?: number | number[] };
export type AudioStatus = { volume: number | null; muted: boolean | null; device: string | null; error: string | null; receivedAt: number };
export type PresentationStatus = {
  provider: 'powerpoint' | 'browser' | null; state: string; name: string | null;
  current_slide: number | null; total_slides: number | null; progress: number | null;
  can_end: boolean; reason: string; receivedAt: number;
};
export type HandData = { landmarks: { x: number; y: number; z: number }[]; handedness: string; confidence: number };
export type Frame = {
  type: 'frame'; hands: HandData[]; gesture: string | null; confidence: number;
  action: Action | null; executed: boolean; enabled: boolean; test_mode: boolean; paused?: boolean;
  mode: Mode; fps: number; latency_ms: number; timestamp: number; error?: string | null;
};
export type Settings = {
  reading_palm_pause: boolean;
  sensitivity: number; scroll_speed: number; cursor_speed: number; pinch_threshold: number;
  cooldown_ms: number; confidence_threshold: number; smoothing: number;
  enabled_gestures: string[]; mappings: Record<string, string>;
};
export type HistoryEntry = { id: number; time: number; gesture: string; action: string; executed: boolean; confidence: number; mode: Mode };
export const gestures = [
  ['open_palm', 'Open palm', 'Hold your palm open and still. Activates controls; toggles playback in Media. Reading pause is off unless you opt in.'],
  ['index_point', 'Point', 'In Mouse, extend your index to move the cursor. In Browser, extend thumb and index in an L for cursor movement; tuck the thumb to scroll.'],
  ['scroll_up', 'Scroll up', 'Move your pointing index finger upward. Use Browser or Reading mode.'],
  ['scroll_down', 'Scroll down', 'Move your pointing index finger downward. Use Browser or Reading mode.'],
  ['swipe_left', 'Swipe left', 'Move an open hand left. Previous page by default; next page in Reading.'],
  ['swipe_right', 'Swipe right', 'Move an open hand right. Next page by default; previous page in Reading.'],
  ['circle', 'Circular motion', 'Draw a circle with your pointing finger to adjust volume in Media mode.'],
  ['pinch', 'Pinch', 'Touch thumb and index for a moment to zoom out once in Reading. In Air Mouse, pinch and release to click.'],
  ['double_pinch', 'Double pinch', 'Pinch and release twice quickly to double-click in Air Mouse. Reading uses single pinch for zoom out.'],
  ['pinch_hold', 'Pinch and hold', 'In Air Mouse, hold a pinch to drag. In Reading, a held pinch zooms out once and waits for release.'],
  ['three_fingers', 'Three fingers', 'Reading: swipe index, middle and ring fingers left for next page, right for previous. Outside Reading, hold for right-click.'],
  ['closed_fist', 'Closed fist', 'Close your hand to pause. In Media mode, move your fist to adjust volume.'],
  ['pinch_in', 'Pinch inward', 'In Browser mode, reduce the gap between thumb and index to zoom out.'],
  ['pinch_out', 'Pinch outward', 'In Browser mode, widen the gap between thumb and index to zoom in.'],
  ['five_finger_expansion', 'Five-Finger Expansion Zoom In', 'Reading: gather all five fingertips near your palm centre, hold briefly, then bloom outward. More expansion adds more zoom. Closing keeps your zoom.'],
  ['two_hand_zoom', 'Two-hand zoom', 'Pinch with both hands, then move them apart or together to adjust reading scale.'],
  ['fist_up', 'Fist upward', 'In Media mode, move a closed fist upward to raise volume.'],
  ['fist_down', 'Fist downward', 'In Media mode, move a closed fist downward to lower volume.'],
  ['two_finger_swipe_left', 'Two-finger swipe left', 'Swipe left with two fingers to scroll the PDF horizontally left in Reading; previous track in other modes.'],
  ['two_finger_swipe_right', 'Two-finger swipe right', 'Swipe right with two fingers to scroll the PDF horizontally right in Reading; next track in other modes.'],
  ['thumbs_up', 'Thumbs up', 'Raise your thumb to confirm or start a presentation.'],
  ['two_fingers', 'Two fingers', 'Hold index and middle fingers still to cycle modes outside Reading. In Reading, swipe them horizontally to pan the PDF.'],
] as const;
export const defaultSettings: Settings = {
  reading_palm_pause: false,
  sensitivity: 1, scroll_speed: 3, cursor_speed: 1, pinch_threshold: 0.3,
  cooldown_ms: 650, confidence_threshold: 0.7, smoothing: 0.35,
  enabled_gestures: gestures.map(([id]) => id), mappings: {},
};
export const label = (value: string) => value.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());

export function readStorage<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; }
}
export function saveStorage(key: string, value: unknown) {
  try {
    const encoded = JSON.stringify(value);
    localStorage.setItem(key, encoded);
    return localStorage.getItem(key) === encoded;
  } catch { return false; }
}

export function validateSettings(value: unknown): value is Settings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  if (Object.keys(data).some(key => !Object.prototype.hasOwnProperty.call(defaultSettings, key))) return false;
  if (!numericSettings.every(rule => typeof data[rule.key] === 'number' && Number.isFinite(data[rule.key]) && Number(data[rule.key]) >= rule.min && Number(data[rule.key]) <= rule.max && (!('integer' in rule) || Number.isInteger(data[rule.key])))) return false;
  if (typeof data.reading_palm_pause !== 'boolean') return false;
  const known = new Set<string>(gestures.map(([id]) => id));
  if (!Array.isArray(data.enabled_gestures) || data.enabled_gestures.some(id => typeof id !== 'string' || !known.has(id)) || new Set(data.enabled_gestures).size !== data.enabled_gestures.length) return false;
  return Boolean(data.mappings && typeof data.mappings === 'object' && !Array.isArray(data.mappings) && Object.entries(data.mappings).every(([id, action]) => known.has(id) && typeof action === 'string' && mappingActions.includes(action)));
}

export function sameSettings(a: unknown, b: Settings): boolean {
  if (!validateSettings(a)) return false;
  return numericSettings.every(({ key }) => a[key] === b[key]) && a.reading_palm_pause === b.reading_palm_pause
    && a.enabled_gestures.length === b.enabled_gestures.length && a.enabled_gestures.every(id => b.enabled_gestures.includes(id))
    && Object.keys(a.mappings).length === Object.keys(b.mappings).length && Object.entries(a.mappings).every(([key, value]) => b.mappings[key] === value);
}

export function settingsStored(settings: Settings) {
  return sameSettings(readStorage<unknown>('aircontrol.settings', null), settings);
}

export function loadSettings(): Settings {
  let raw: unknown;
  try { const stored = localStorage.getItem('aircontrol.settings'); raw = stored === null ? {} : JSON.parse(stored); }
  catch { raw = null; }
  const candidate = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Partial<Settings> : {};
  const merged = { ...defaultSettings, ...candidate };
  // Keep valid saved fields; invalid storage must not crash the UI or send an
  // invalid configure command that stops the companion. Do not rewrite it here.
  const settings: Settings = { ...defaultSettings, enabled_gestures: [...defaultSettings.enabled_gestures], mappings: {} };
  for (const rule of numericSettings) {
    const value = merged[rule.key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= rule.min && value <= rule.max && (!('integer' in rule) || Number.isInteger(value))) settings[rule.key] = value;
  }
  if (typeof merged.reading_palm_pause === 'boolean') settings.reading_palm_pause = merged.reading_palm_pause;
  const known = new Set<string>(gestures.map(([id]) => id));
  if (Array.isArray(merged.enabled_gestures)) settings.enabled_gestures = [...new Set(merged.enabled_gestures.filter(id => typeof id === 'string' && known.has(id)))];
  if (merged.mappings && typeof merged.mappings === 'object' && !Array.isArray(merged.mappings)) settings.mappings = Object.fromEntries(Object.entries(merged.mappings).filter(([id, action]) => known.has(id) && typeof action === 'string' && mappingActions.includes(action)));
  if (readStorage<number>('aircontrol.settingsVersion', 0) < 2) {
    // Enable the newly introduced gesture once for existing installations,
    // preserving all other choices and an explicitly disabled gesture library.
    if (settings.enabled_gestures.length && !settings.enabled_gestures.includes('five_finger_expansion')) {
      settings.enabled_gestures = [...settings.enabled_gestures, 'five_finger_expansion'];
    }
    if (validateSettings(merged) && raw && typeof raw === 'object' && !Array.isArray(raw) && saveStorage('aircontrol.settings', settings)) saveStorage('aircontrol.settingsVersion', 2);
  }
  return settings;
}
