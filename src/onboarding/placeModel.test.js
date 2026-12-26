import { describe, expect, it } from 'vitest';
import {
  INK, VERTICALS, confirmedSteps, contrastRatio, colourConfirmed, defaultHours, firstOpenStep, goLiveChecklist,
  normalizeHex, outletBody, outletProblem, profileOf, readability,
} from './placeModel';
import { weekSummary } from '@/lib/weekHours';

describe('verticals', () => {
  it('are the five, with the server categories and no Real Estate', () => {
    expect(VERTICALS.map((v) => v.short)).toEqual(['Eat', 'Shop', 'Stay', 'Ride', 'Fuel']);
    expect(VERTICALS.map((v) => v.value)).toEqual(['FOOD_BEVERAGE', 'RETAIL', 'HOSPITALITY', 'LOGISTICS', 'FUEL']);
  });
});

describe('colour', () => {
  it('starts neutral ink', () => expect(INK).toBe('#1F2328'));
  it('normalises hex and refuses anything else', () => {
    expect(normalizeHex('abc')).toBe('#AABBCC');
    expect(normalizeHex('#1f2328')).toBe('#1F2328');
    expect(normalizeHex('red')).toBeNull();
    expect(normalizeHex('')).toBeNull();
  });
  it('measures contrast, white on black is 21', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
    expect(contrastRatio('nope', '#FFFFFF')).toBeNull();
  });
  it('picks light lettering on ink and flags a colour nothing reads well on', () => {
    expect(readability(INK)).toMatchObject({ text: '#FFFFFF', ok: true });
    expect(readability('#777777').ok).toBe(false);
    expect(readability('zzz')).toBeNull();
  });
  it('confirms a colour only when the server profile carries it', () => {
    expect(colourConfirmed({ adAccentColor: '#1f2328' }, '#1F2328')).toBe(true);
    expect(colourConfirmed({ adAccentColor: null }, '#1F2328')).toBe(false);
    expect(colourConfirmed(undefined, '#1F2328')).toBe(false);
  });
});

describe('hours', () => {
  it('starts with nothing said, so no hours are sent that nobody chose', () => {
    expect('operatingHours' in outletBody({ label: 'Osu', hours: defaultHours() })).toBe(false);
  });
  it('sends the days that were said, the whole day included', () => {
    const hours = { ...defaultHours(), mon: { mode: 'times', open: '08:00', close: '22:00' }, sat: { mode: 'all' }, sun: { mode: 'closed' } };
    expect(outletBody({ label: 'Osu', hours }).operatingHours).toEqual({ mon: '08:00-22:00', sat: '00:00-24:00', sun: 'closed' });
  });
  it('says the hours are not set when the server has none, never "closed"', () => {
    expect(weekSummary(null)).toBe('Hours not set');
    expect(weekSummary(undefined)).toBe('Hours not set');
    expect(weekSummary({ mon: '08:00-22:00', tue: '08:00-22:00', wed: '08:00-22:00', thu: '08:00-22:00', fri: '08:00-22:00', sat: '08:00-22:00', sun: 'closed' })).toBe('Open 6 days a week');
  });
  it('refuses a day that opens and closes at the same time, and lets a bar close after midnight', () => {
    const base = { label: 'Osu', address: '1 Oxford St' };
    const tue = (open, close) => ({ ...base, hours: { ...defaultHours(), tue: { mode: 'times', open, close } } });
    expect(outletProblem(tue('20:00', '20:00'))).toMatch(/Tuesday/);
    expect(outletProblem(tue('', '20:00'))).toMatch(/Tuesday/);
    expect(outletProblem(tue('20:00', '02:00'))).toBeNull();
    expect(outletProblem({ ...base, hours: defaultHours() })).toBeNull();
  });
});

describe('the first outlet', () => {
  const base = { label: ' Osu ', address: ' 1 Oxford St ', city: 'Accra', region: '', phoneNumber: '', hours: defaultHours() };
  it('sends no coordinates when none were given', () => {
    const body = outletBody({ ...base, latitude: '', longitude: '' });
    expect('latitude' in body).toBe(false);
    expect('longitude' in body).toBe(false);
    expect(body.label).toBe('Osu');
    expect(body.isPrimary).toBe(true);
  });
  it('sends coordinates when both were given', () => {
    const body = outletBody({ ...base, latitude: '5.6037', longitude: '-0.187' });
    expect(body.latitude).toBe(5.6037);
    expect(body.longitude).toBe(-0.187);
  });
  it('sends neither when only one is valid', () => {
    const body = outletBody({ ...base, latitude: '5.6', longitude: '' });
    expect('latitude' in body).toBe(false);
  });
  it('checks the fields before sending', () => {
    expect(outletProblem({ ...base, label: '', latitude: '', longitude: '' })).toMatch(/name/);
    expect(outletProblem({ ...base, address: '', latitude: '', longitude: '' })).toMatch(/address/);
    expect(outletProblem({ ...base, latitude: '5', longitude: '' })).toMatch(/both/);
    expect(outletProblem({ ...base, latitude: '95', longitude: '1' })).toMatch(/not valid/);
    expect(outletProblem({ ...base, latitude: '', longitude: '' })).toBeNull();
  });
});

describe('what the server confirms', () => {
  it('is unknown (null), never false-as-done, before anything has loaded', () => {
    const c = confirmedSteps({});
    expect(Object.values(c).every((v) => v === null)).toBe(true);
  });
  it('confirms each step from the server copy only', () => {
    const c = confirmedSteps({
      profile: { category: 'RETAIL', businessName: 'Kofi', logoUrl: null, adAccentColor: '#1F2328' },
      locations: [{ isActive: true, operatingHours: { mon: '08:00-22:00' } }],
      products: [],
    });
    expect(c).toMatchObject({ kind: true, name: true, logo: false, colours: true, outlet: true, hours: true, items: false });
  });
  it('does not count a deactivated outlet', () => {
    expect(confirmedSteps({ profile: {}, locations: [{ isActive: false, operatingHours: { mon: 'closed' } }], products: [] }).outlet).toBe(false);
  });
  it('reads the profile out of either answer shape', () => {
    expect(profileOf({ business: { id: 1 } })).toEqual({ id: 1 });
    expect(profileOf({ businessProfile: { id: 2 } })).toEqual({ id: 2 });
    expect(profileOf({})).toBeNull();
  });
  it('opens on the first step the server has not confirmed', () => {
    expect(firstOpenStep(confirmedSteps({}))).toBe('kind');
    expect(firstOpenStep(confirmedSteps({ profile: { category: 'RETAIL', businessName: 'K' }, locations: [], products: [] }))).toBe('colours');
    expect(firstOpenStep(confirmedSteps({
      profile: { category: 'RETAIL', businessName: 'K', adAccentColor: '#1F2328' }, locations: [], products: [],
    }))).toBe('hours');
    expect(firstOpenStep(confirmedSteps({
      profile: { category: 'RETAIL', businessName: 'K', adAccentColor: '#1F2328' },
      locations: [{ operatingHours: { mon: 'closed' } }], products: [{ id: 1 }],
    }))).toBe('golive');
  });
});

describe('the go-live checklist', () => {
  const byId = (l) => Object.fromEntries(l.items.map((i) => [i.id, i]));
  it('shows "—" and never done while nothing has loaded', () => {
    const l = goLiveChecklist({});
    expect(l.items.every((i) => i.state === 'unknown' && i.detail === '—')).toBe(true);
    expect(l.readyForOrders).toBe(false);
    expect(l.anyUnknown).toBe(true);
  });
  it('keeps a list it could not read unknown while the rest is known', () => {
    const l = byId(goLiveChecklist({ profile: { businessName: 'K', kybStatus: 'UNVERIFIED' } }));
    expect(l.outlet.state).toBe('unknown');
    expect(l.items.state).toBe('unknown');
    expect(l.verified.state).toBe('todo');
  });
  it('is ready for orders only when verified, not suspended and not paused', () => {
    const profile = { businessName: 'K', isVerified: true, kybStatus: 'VERIFIED', isSuspended: false, isPausedByOwner: false, logoUrl: 'https://x/y.png', phoneNumber: '0200000000' };
    const ok = goLiveChecklist({ profile, locations: [{ isActive: true, operatingHours: { mon: 'closed' } }], products: [{ id: 1 }] });
    expect(ok.readyForOrders).toBe(true);
    expect(ok.readyOverall).toBe(true);
    expect(ok.remaining).toBe(0);
    expect(goLiveChecklist({ profile: { ...profile, isSuspended: true }, locations: [], products: [] }).readyForOrders).toBe(false);
    expect(byId(goLiveChecklist({ profile: { ...profile, isSuspended: true } }))['not-suspended'].state).toBe('blocked');
    expect(byId(goLiveChecklist({ profile: { ...profile, isPausedByOwner: true } }))['not-paused'].state).toBe('todo');
  });
  it('does not ask one of Azaman’s testing businesses to verify itself', () => {
    const profile = { businessName: 'T', isTesting: true, kybStatus: 'UNVERIFIED', isVerified: false, isSuspended: false, isPausedByOwner: false };
    const list = goLiveChecklist({ profile });
    expect(byId(list).verified).toBeUndefined();
    expect(list.readyForOrders).toBe(true);
  });
  it('explains where a pending or rejected verification stands', () => {
    expect(byId(goLiveChecklist({ profile: { kybStatus: 'PENDING' } })).verified.detail).toMatch(/review/);
    expect(byId(goLiveChecklist({ profile: { kybStatus: 'REJECTED' } })).verified.detail).toMatch(/rejected/);
  });
  it('mentions no money', () => {
    const text = JSON.stringify(goLiveChecklist({ profile: { businessName: 'K' }, locations: [], products: [] }));
    expect(text).not.toMatch(/USDC|₵|GHS|\$/);
  });
});
