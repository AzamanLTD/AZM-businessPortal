import { describe, expect, it } from 'vitest';
import {
  BLANK_REWARD, BLANK_RULE, fromPesewas, isNotInstalled, limitLines, percentText, problemText, rangeHint, rewardBody, rewardPhrase, ruleBody, ruleSentence, toPesewas,
} from './storeRewardsModel';
import { gateFor } from './routeGates';
import { adminContractFor } from './adminContract';
import { DOMAINS } from './nav';
import { pageFor } from '@/components/desk/pages';

const limits = {
  maxPercentOff: '30.00', maxRewardValueCedi: '200.00', minValidDays: 1, maxValidDays: 14, minThreshold: 2, maxThreshold: 100, maxGraceUnits: 1,
  minOrderCedi: '1.00', maxRulesPerProgram: 5, maxRewardsPerProgram: 10,
};

describe('exact cedi', () => {
  it('reads decimals exactly and refuses anything that is not one', () => {
    expect(toPesewas('12')).toBe(1200);
    expect(toPesewas('12.5')).toBe(1250);
    expect(toPesewas('0.07')).toBe(7);
    expect(toPesewas('12.345')).toBeNull();
    expect(toPesewas('-1')).toBeNull();
    expect(toPesewas('1e3')).toBeNull();
    expect(toPesewas('')).toBeNull();
    expect(toPesewas(null)).toBeNull();
    expect(fromPesewas(1205)).toBe('12.05');
  });
  it('writes a percentage plainly and a missing one as a dash', () => {
    expect(percentText('20.00')).toBe('20%');
    expect(percentText('12.50')).toBe('12.5%');
    expect(percentText(null)).toBe('—');
  });
});

describe('the limits, as the server sent them', () => {
  it('lists only what it was sent, with the server\'s numbers', () => {
    const lines = limitLines(limits);
    const by = Object.fromEntries(lines.map((l) => [l.key, l.value]));
    expect(by.maxPercentOff).toBe('30%');
    expect(by.validDays).toBe('1 to 14 days');
    expect(by.threshold).toBe('2 to 100');
    expect(by.maxRewardValueCedi).toBe('GH₵ 200.00');
    expect(limitLines({ ...limits, maxPercentOff: '10.00', maxValidDays: 5 }).find((l) => l.key === 'validDays').value).toBe('1 to 5 days');
  });
  it('leaves out a limit the server did not send instead of inventing one', () => {
    expect(limitLines({})).toEqual([]);
    expect(limitLines(null)).toEqual([]);
    expect(limitLines({ maxPercentOff: '30.00' }).map((l) => l.key)).toEqual(['maxPercentOff']);
    expect(rangeHint(undefined, 5)).toBe('');
    expect(rangeHint(1, 14, 'days')).toBe('Allowed: 1 to 14 days');
  });
});

describe('sentences', () => {
  const reward = { id: 'r', title: 'Free coffee' };
  it('says each kind of rule', () => {
    expect(ruleSentence({ kind: 'ORDER_COUNT', threshold: 1, repeatable: false }, reward)).toBe('A customer who places 1 paid order gets Free coffee. Earned once.');
    expect(ruleSentence({ kind: 'SPEND_CEDI', thresholdCedi: '100.00', repeatable: true }, reward)).toContain('has paid GH₵ 100.00 in orders');
    expect(ruleSentence({ kind: 'ORDER_STREAK', threshold: 4, streakUnit: 'DAY', graceUnits: 0 }, reward)).toContain('orders 4 days in a row');
  });
  it('is a dash for a rule the server sent without its figure', () => {
    expect(ruleSentence({ kind: 'ORDER_COUNT', threshold: null }, reward)).toBe('—');
    expect(ruleSentence({ kind: 'SPEND_CEDI', thresholdCedi: null }, reward)).toBe('—');
  });
  it('says each kind of reward, and a dash for what is not there', () => {
    expect(rewardPhrase({ type: 'DISCOUNT_PERCENT', percentOff: '15.00' })).toBe('15% off');
    expect(rewardPhrase({ type: 'DISCOUNT_FIXED', amountOffCedi: '5.00' })).toBe('GH₵ 5.00 off');
    expect(rewardPhrase({ type: 'DISCOUNT_FIXED', amountOffCedi: null })).toBe('— off');
    expect(rewardPhrase({ type: 'FREE_ITEM', itemName: 'Tea' })).toBe('Free Tea');
    expect(rewardPhrase({ type: 'BUNDLE', bundleItems: [{ name: 'Starter', qty: 1 }, { name: 'Drink', qty: 2 }], bundlePriceCedi: '30.00' })).toBe('Starter, 2 x Drink for GH₵ 30.00');
    expect(rewardPhrase(null)).toBe('—');
  });
});

describe('reward form', () => {
  const base = { ...BLANK_REWARD, title: 'Lunch deal', percentOff: '20', faceValueCedi: '15', validDays: '7' };
  it('builds exact strings', () => {
    expect(rewardBody(base, limits).body).toMatchObject({ type: 'DISCOUNT_PERCENT', percentOff: '20.00', faceValueCedi: '15.00', validDays: 7, minSpendCedi: null, totalIssueCap: null });
  });
  it('names the limit it hit', () => {
    expect(rewardBody({ ...base, percentOff: '45' }, limits).error).toBe('A discount cannot be more than 30%.');
    expect(rewardBody({ ...base, faceValueCedi: '250' }, limits).error).toBe('A reward cannot be worth more than GH₵ 200.00.');
    expect(rewardBody({ ...base, validDays: '30' }, limits).error).toBe('A reward must stay valid for 1 to 14 days.');
  });
  it('passes the value on when the server sent no limit, for the server to decide', () => {
    expect(rewardBody({ ...base, percentOff: '45' }, {}).body.percentOff).toBe('45.00');
  });
  it('a cedi discount defaults its cost to the amount off', () => {
    const out = rewardBody({ ...BLANK_REWARD, type: 'DISCOUNT_FIXED', title: 'Off', amountOffCedi: '15', validDays: '3' }, limits);
    expect(out.body).toMatchObject({ amountOffCedi: '15.00', faceValueCedi: '15.00' });
  });
  it('needs a name, a free item\'s name, a bundle\'s items and a price', () => {
    expect(rewardBody({ ...base, title: ' ' }, limits).error).toBeTruthy();
    expect(rewardBody({ ...BLANK_REWARD, type: 'FREE_ITEM', title: 'x', faceValueCedi: '5', validDays: '3' }, limits).error).toBe('Name the free item.');
    expect(rewardBody({ ...BLANK_REWARD, type: 'BUNDLE', title: 'x', faceValueCedi: '5', validDays: '3' }, limits).error).toBe('List what is in the bundle.');
    expect(rewardBody({ ...BLANK_REWARD, type: 'BUNDLE', title: 'x', bundleItems: [{ name: 'A', qty: '1' }], faceValueCedi: '5', validDays: '3' }, limits).error).toBe('Give the bundle a price, or an amount off.');
  });
});

describe('rule form', () => {
  const base = { ...BLANK_RULE, rewardId: 'rew', threshold: '3' };
  it('builds the body per kind', () => {
    expect(ruleBody(base, limits).body).toEqual({ kind: 'ORDER_COUNT', rewardId: 'rew', repeatable: false, threshold: 3, cooldownDays: 0 });
    expect(ruleBody({ ...base, kind: 'SPEND_CEDI', thresholdCedi: '100' }, limits).body.thresholdCedi).toBe('100.00');
    expect(ruleBody({ ...base, kind: 'ORDER_STREAK', streakUnit: 'DAY', graceUnits: '1' }, limits).body).toMatchObject({ streakUnit: 'DAY', graceUnits: 1 });
  });
  it('refuses what the limits refuse and says which', () => {
    expect(ruleBody({ ...base, threshold: '1' }, limits).error).toBe('The target must be from 2 to 100.');
    expect(ruleBody({ ...base, kind: 'SPEND_CEDI', thresholdCedi: '1' }, limits).error).toBe('The spend target must be at least GH₵ 2.00.');
    expect(ruleBody({ ...base, kind: 'ORDER_STREAK', graceUnits: '4' }, limits).error).toBe('A streak may forgive at most 1 missed period.');
    expect(ruleBody({ ...base, rewardId: '' }, limits).error).toBe('Choose the reward this rule gives.');
  });
});

describe('what the server said', () => {
  const err = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, code });
  it('503 is "not available yet"', () => {
    expect(isNotInstalled(err(503, 'x', 'NOT_INSTALLED'))).toBe(true);
    expect(problemText(err(503, 'x', 'NOT_INSTALLED'), { fallback: 'f' })).toContain('not available yet');
    expect(isNotInstalled(err(500, 'x'))).toBe(false);
  });
  it('a refusal names the rights it needs', () => {
    expect(problemText(err(403, 'You are not authorised to manage loyalty for this business.'), { right: ['marketing.promotions.manage'], fallback: 'f' }))
      .toBe('The server refused this for this account. It needs marketing.promotions.manage.');
  });
  it('a refusal with a reason of its own says it in the server\'s words', () => {
    expect(problemText(err(403, 'Store rewards are switched off by Azaman for now.', 'REWARDS_DISABLED'), { fallback: 'f' })).toBe('Store rewards are switched off by Azaman for now.');
    expect(problemText(err(403, 'The business must be verified before it can switch rewards on.', 'KYB_REQUIRED'), { fallback: 'f' })).toContain('The business must be verified');
  });
  it('anything else is the server\'s sentence, or the fallback for an engine message', () => {
    expect(problemText(err(409, 'This voucher has already been used.', 'ALREADY_REDEEMED'), { fallback: 'f' })).toBe('This voucher has already been used.');
    expect(problemText(err(500, 'Invalid `prisma.x.create()` invocation'), { fallback: 'It could not be saved.' })).toBe('It could not be saved.');
  });
});

describe('where the page lives', () => {
  it('is in the Marketing section, gated by the rights the server asks for', () => {
    const marketing = DOMAINS.find((d) => d.id === 'growth').groups.find((g) => g.id === 'marketing');
    const item = marketing.items.find((i) => i.to === '/marketing/rewards');
    expect(item.label).toBe('Rewards');
    expect(item.perm).toEqual(['marketing.view', 'marketing.promotions.manage', 'orders.manage']);
    expect(gateFor('/marketing/rewards').permission).toEqual(item.perm);
    expect(gateFor('/marketing').permission).not.toContain('orders.manage');
  });
  it('is a page of its own on the desk and owner-only in admin view', () => {
    expect(pageFor('/marketing/rewards').key).toBe('/marketing/rewards');
    expect(adminContractFor('/marketing/rewards').level).toBe('owner-only');
  });
});
