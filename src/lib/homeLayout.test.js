import { beforeEach, describe, expect, it } from 'vitest';
import { HOME_LAYOUT_KEY, chooseHomeLayout, readHomeLayout } from './homeLayout';

describe('which home page is shown', () => {
  it('is the new today page unless something says otherwise', () => {
    expect(chooseHomeLayout()).toEqual({ layout: 'today', remember: null });
    expect(chooseHomeLayout({ search: '?x=1', stored: 'nonsense', env: 'also-nonsense' }).layout).toBe('today');
  });

  it('follows the build default, so one setting rolls everyone back', () => {
    expect(chooseHomeLayout({ env: 'classic' }).layout).toBe('classic');
  });

  it('prefers what the person chose in this browser to the build default', () => {
    expect(chooseHomeLayout({ stored: 'today', env: 'classic' }).layout).toBe('today');
    expect(chooseHomeLayout({ stored: 'classic' }).layout).toBe('classic');
  });

  it('prefers the address to everything, and says it is worth remembering', () => {
    expect(chooseHomeLayout({ search: '?home=classic', stored: 'today' })).toEqual({ layout: 'classic', remember: 'classic' });
    expect(chooseHomeLayout({ search: '?home=today', stored: 'classic', env: 'classic' })).toEqual({ layout: 'today', remember: 'today' });
    expect(chooseHomeLayout({ search: '?home=weird' }).remember).toBeNull();
  });
});

describe('reading the browser', () => {
  beforeEach(() => window.localStorage.clear());

  it('keeps a choice made in the address for the next visit', () => {
    expect(readHomeLayout('?home=classic')).toBe('classic');
    expect(window.localStorage.getItem(HOME_LAYOUT_KEY)).toBe('classic');
    expect(readHomeLayout('')).toBe('classic');
    expect(readHomeLayout('?home=today')).toBe('today');
    expect(readHomeLayout('')).toBe('today');
  });
});
