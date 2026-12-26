import { INK, defaultHours } from './placeModel';

/**
 * What the person has typed but the server has not confirmed yet, kept for this
 * browser tab so the guided set-up survives the page swapping when the business
 * is first created. Drafts are never read as "done": only the server's own copy is.
 */
export const DRAFT_KEY = 'azaman_build_place_draft';

export const blankDraft = () => ({
  vertical: '',
  name: '',
  colour: INK,
  hours: defaultHours(),
  itemNames: [],
  outlet: { label: '', address: '', city: '', region: '', phoneNumber: '', latitude: '', longitude: '' },
  step: null,
});

export function readDraft(storage = typeof window === 'undefined' ? null : window.sessionStorage) {
  const base = blankDraft();
  try {
    const raw = JSON.parse(storage?.getItem(DRAFT_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return base;
    return {
      ...base,
      ...raw,
      // A copy from before the days could be left unsaid has no mode: start those days again.
      hours: Object.fromEntries(Object.entries(base.hours).map(([d, blank]) => [d, raw.hours?.[d]?.mode ? { ...blank, ...raw.hours[d] } : blank])),
      outlet: { ...base.outlet, ...(raw.outlet || {}) },
      itemNames: Array.isArray(raw.itemNames) ? raw.itemNames.filter((s) => typeof s === 'string').slice(0, 8) : [],
    };
  } catch {
    return base;
  }
}

export function writeDraft(draft, storage = typeof window === 'undefined' ? null : window.sessionStorage) {
  try { storage?.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* storage blocked: the draft lasts this visit only */ }
}

export function clearDraft(storage = typeof window === 'undefined' ? null : window.sessionStorage) {
  try { storage?.removeItem(DRAFT_KEY); } catch { /* nothing to clear */ }
}
