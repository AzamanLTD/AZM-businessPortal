// The design contract of the Rewards page, read from its sources: theme
// tokens only, Hugeicons through the shared set only, no glow and no
// decoration, squircle avatars, nothing that moves (so nothing to tier, and
// nothing that ignores reduced motion), cedi only, and no bare 0 for an
// unknown figure.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p) => readFileSync(resolve(__dirname, '..', p), 'utf8');
const JSX = [
  'pages/marketing/Rewards.jsx', 'pages/marketing/rewards/RewardForms.jsx', 'pages/marketing/rewards/RewardsTill.jsx',
  'pages/marketing/rewards/RewardsPeople.jsx', 'pages/marketing/rewards/NotYet.jsx',
];
const JS = ['lib/storeRewardsModel.js', 'lib/storeRewardsApi.js', 'pages/marketing/rewards/useWrite.js'];
const CSS = read('pages/marketing/rewards/rewards.css');

describe('the Rewards page keeps to the theme', () => {
  it('has no colour literals in its markup or its stylesheet', () => {
    for (const file of [...JSX, ...JS]) {
      const src = read(file);
      expect(src, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(src, file).not.toMatch(/\brgba?\(|\bhsla?\(/);
    }
    expect(CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(CSS).not.toMatch(/\brgba?\(|\bhsla?\(|\boklch\(/);
  });

  it('draws its icons only through the shared Hugeicons set', () => {
    for (const file of JSX) {
      const src = read(file);
      expect(src, file).not.toMatch(/from 'lucide-react'/);
      expect(src, file).not.toMatch(/@hugeicons\//);
    }
  });

  it('has no glow, no blur, no gradient and no motion of its own', () => {
    expect(CSS).not.toMatch(/box-shadow|text-shadow|drop-shadow|filter:|backdrop-filter|gradient\(|animation|transition|@keyframes/);
    for (const file of JSX) expect(read(file), file).not.toMatch(/boxShadow|textShadow|filter:|backdropFilter|gradient\(|animate=|initial=/);
  });

  it('draws avatars and marks as squircles, never circles', () => {
    expect(CSS).toMatch(/\.rw-avatar\s*\{[^}]*border-radius: 32%/);
    expect(CSS).toMatch(/\.rw-row__mark\s*\{[^}]*border-radius: 32%/);
    expect(CSS).not.toMatch(/border-radius: 50%/);
  });

  it('shows no USDC and no dollar sign, and never defaults an unknown figure to 0', () => {
    for (const file of [...JSX, ...JS]) {
      const src = read(file).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(src, file).not.toMatch(/USDC|Usdc|\$\{?\s*\d|'\$'/);
      expect(src, file).not.toMatch(/\?\? 0\b|\|\| 0\b(?!\))/);
    }
  });

  it('names no rights or limits of its own beyond the server\'s keys', () => {
    // A bound is read from the server's limits; none is written into the page.
    for (const file of ['lib/storeRewardsModel.js', ...JSX]) {
      const src = read(file);
      expect(src, file).not.toMatch(/maxPercentOff\s*[:=]\s*['"\d]|maxValidDays\s*[:=]\s*\d|maxRewardValueCedi\s*[:=]\s*['"\d]/);
    }
  });
});
