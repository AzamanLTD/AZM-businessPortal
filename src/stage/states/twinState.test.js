import { describe, it, expect } from 'vitest';
import { twinState, TWIN_STATE_LABEL } from './twinState';

describe('twinState', () => {
  it('confirmed when the server has a value and nothing is in flight', () => {
    expect(twinState('seated', null)).toBe('confirmed');
  });
  it('pending while a request has not been echoed by the server', () => {
    expect(twinState('free', { requested: 'seated', status: 'sent' })).toBe('pending');
  });
  it('never confirmed before the server says so, even for a request that looks done', () => {
    expect(twinState(undefined, { requested: 'seated', status: 'sent' })).toBe('pending');
  });
  it('unknown server state is pending, not confirmed', () => {
    expect(twinState(undefined, null)).toBe('pending');
    expect(twinState(null, null)).toBe('pending');
  });
  it('confirmed once the server shows what was asked for', () => {
    expect(twinState('seated', { requested: 'seated', status: 'sent' })).toBe('confirmed');
    expect(twinState({ seats: 4 }, { requested: { seats: 4 } })).toBe('confirmed');
  });
  it('rejected when the server said no', () => {
    expect(twinState('free', { requested: 'seated', status: 'rejected' })).toBe('rejected');
    expect(twinState('free', { requested: 'seated', error: new Error('no') })).toBe('rejected');
  });
  it('rejected beats a matching value (the request failed)', () => {
    expect(twinState('seated', { requested: 'seated', status: 'rejected' })).toBe('rejected');
  });
  it('labels', () => {
    expect(TWIN_STATE_LABEL.pending).toBe('updating…');
    expect(TWIN_STATE_LABEL.confirmed).toBe('');
  });
});
