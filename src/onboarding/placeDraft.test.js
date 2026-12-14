import { describe, expect, it } from 'vitest';
import { DRAFT_KEY, blankDraft, clearDraft, readDraft, writeDraft } from './placeDraft';
import { INK } from './placeModel';

const memory = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };

describe('the draft', () => {
  it('starts on neutral ink with nothing chosen', () => {
    const d = blankDraft();
    expect(d.colour).toBe(INK);
    expect(d.vertical).toBe('');
    expect(d.itemNames).toEqual([]);
  });
  it('round-trips and survives a damaged copy', () => {
    const s = memory();
    writeDraft({ ...blankDraft(), name: 'Ama', itemNames: ['Jollof'], step: 'colours' }, s);
    expect(readDraft(s)).toMatchObject({ name: 'Ama', itemNames: ['Jollof'], step: 'colours' });
    s.setItem(DRAFT_KEY, '{not json');
    expect(readDraft(s).name).toBe('');
    s.setItem(DRAFT_KEY, JSON.stringify({ itemNames: [1, 'ok'] }));
    expect(readDraft(s).itemNames).toEqual(['ok']);
  });
  it('clears', () => {
    const s = memory();
    writeDraft({ ...blankDraft(), name: 'Ama' }, s);
    clearDraft(s);
    expect(readDraft(s).name).toBe('');
  });
});
