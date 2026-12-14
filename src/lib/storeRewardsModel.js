// src/lib/storeRewardsModel.js
// =============================================================================
// Store rewards, the merchant side: what the server sends, read and said in
// words. Pure, so it is tested without a page.
//
// The server (AZM-backend, routes/storeRewardsRoutes.js, mounted at
// /api/store-rewards) is the only authority. Every bound a program must keep
// (the largest discount, the longest validity, how many rules and rewards,
// the target range) arrives with the program as `limits`; nothing here holds
// a default for one. A check here only spares a round trip: the server
// checks again and its words are what a person is told when it refuses.
//
// Cedi is an exact decimal string ("10.00") and stays one. A value the server
// did not send is shown as a dash, never 0. Nothing here adds money up.
// =============================================================================

import { ghs, isRefusal, listRights, plainError, statusOf } from '@/lib/growthShared';
import { businessRefusal } from '@/lib/refusal';

export const DASH = '—';

/** Who may do what (the keys the server's routes ask for). */
export const RIGHTS = Object.freeze({
  view: ['marketing.view', 'marketing.promotions.manage'],
  manage: ['marketing.promotions.manage'],
  redeem: ['marketing.promotions.manage', 'orders.manage'],
});

export const REWARD_TYPES = Object.freeze([
  { value: 'DISCOUNT_PERCENT', label: 'Percent off' },
  { value: 'DISCOUNT_FIXED', label: 'Cedis off' },
  { value: 'FREE_ITEM', label: 'A free item' },
  { value: 'BUNDLE', label: 'A bundle' },
]);

export const RULE_KINDS = Object.freeze([
  { value: 'ORDER_COUNT', label: 'Number of paid orders' },
  { value: 'SPEND_CEDI', label: 'Cedis spent' },
  { value: 'ORDER_STREAK', label: 'Orders in a row' },
]);

// ── Exact cedi ───────────────────────────────────────────────────────────────

/** An exact decimal string ("12", "12.5", "12.50") as whole pesewas, or null when it is not one. */
export function toPesewas(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(value).trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'));
}

/** Whole pesewas as "12.50". */
export const fromPesewas = (p) => `${Math.floor(p / 100)}.${String(p % 100).padStart(2, '0')}`;

/** A percentage the server sent ("20.00") as "20%", a dash when it sent none. */
export function percentText(value) {
  const p = toPesewas(value);
  if (p === null) return DASH;
  const text = fromPesewas(p).replace(/\.00$/, '').replace(/(\.\d)0$/, (_, tenths) => tenths);
  return `${text}%`;
}

const cedi = (v) => (toPesewas(v) === null ? DASH : ghs(v));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ── The limits, as ranges to show ────────────────────────────────────────────

/** A whole-number limit from the server, or null when it did not send one. */
const whole = (v) => (Number.isInteger(v) ? v : null);

/**
 * The limits as lines for a person: what Azaman allows a program. A limit the
 * server did not send is left out, not guessed.
 */
export function limitLines(limits) {
  if (!limits) return [];
  const out = [];
  const add = (key, label, value) => { if (value !== null && value !== DASH) out.push({ key, label, value }); };
  add('maxPercentOff', 'A percent discount can be at most', toPesewas(limits.maxPercentOff) === null ? null : percentText(limits.maxPercentOff));
  add('maxRewardValueCedi', 'A reward can be worth at most', toPesewas(limits.maxRewardValueCedi) === null ? null : cedi(limits.maxRewardValueCedi));
  if (whole(limits.minValidDays) !== null && whole(limits.maxValidDays) !== null) add('validDays', 'A reward stays valid for', `${limits.minValidDays} to ${plural(limits.maxValidDays, 'day', 'days')}`);
  if (whole(limits.minThreshold) !== null && whole(limits.maxThreshold) !== null) add('threshold', 'A rule target is', `${limits.minThreshold} to ${limits.maxThreshold}`);
  add('maxGraceUnits', 'A streak can forgive at most', whole(limits.maxGraceUnits) === null ? null : plural(limits.maxGraceUnits, 'missed period', 'missed periods'));
  add('maxRulesPerProgram', 'Active rules', whole(limits.maxRulesPerProgram) === null ? null : `up to ${limits.maxRulesPerProgram}`);
  add('maxRewardsPerProgram', 'Active rewards', whole(limits.maxRewardsPerProgram) === null ? null : `up to ${limits.maxRewardsPerProgram}`);
  add('minOrderCedi', 'An order counts from', toPesewas(limits.minOrderCedi) === null ? null : cedi(limits.minOrderCedi));
  add('maxGrantsPerCustomerPerWeek', 'Vouchers one customer can earn here in a week', whole(limits.maxGrantsPerCustomerPerWeek) === null ? null : `up to ${limits.maxGrantsPerCustomerPerWeek}`);
  add('maxRedemptionsPerCustomerPerDay', 'Vouchers one customer can use here in a day', whole(limits.maxRedemptionsPerCustomerPerDay) === null ? null : `up to ${limits.maxRedemptionsPerCustomerPerDay}`);
  add('codeTtlMinutes', 'A customer\'s code works for', whole(limits.codeTtlMinutes) === null ? null : plural(limits.codeTtlMinutes, 'minute', 'minutes'));
  return out;
}

/** "from 1 to 14", for a hint under a field; empty when the server sent no range. */
export const rangeHint = (min, max, unit = '') => (whole(min) !== null && whole(max) !== null
  ? `Allowed: ${min} to ${max}${unit ? ` ${unit}` : ''}`
  : '');

// ── Sentences ────────────────────────────────────────────────────────────────

/** One reward, in a phrase: "20% off", "GH₵ 15.00 off", "Free Coffee", "Starter and drink for GH₵ 30.00". */
export function rewardPhrase(r) {
  if (!r) return DASH;
  if (r.type === 'DISCOUNT_PERCENT') return `${percentText(r.percentOff)} off`;
  if (r.type === 'DISCOUNT_FIXED') return `${cedi(r.amountOffCedi)} off`;
  if (r.type === 'FREE_ITEM') return r.itemName ? `Free ${r.itemName}` : 'A free item';
  if (r.type === 'BUNDLE') {
    const items = Array.isArray(r.bundleItems) ? r.bundleItems.map((i) => (i.qty > 1 ? `${i.qty} x ${i.name}` : i.name)).join(', ') : '';
    const price = toPesewas(r.bundlePriceCedi) !== null ? ` for ${cedi(r.bundlePriceCedi)}` : (toPesewas(r.amountOffCedi) !== null ? `, ${cedi(r.amountOffCedi)} off` : '');
    return `${items || 'A bundle'}${price}`;
  }
  return DASH;
}

/** The rule as a sentence a customer would understand. `reward` is the reward it grants, when known. */
export function ruleSentence(rule, reward) {
  const gets = reward ? `${reward.title}` : 'a reward';
  let when = DASH;
  if (rule.kind === 'ORDER_COUNT' && Number.isInteger(rule.threshold)) when = `places ${plural(rule.threshold, 'paid order', 'paid orders')}`;
  else if (rule.kind === 'SPEND_CEDI' && toPesewas(rule.thresholdCedi) !== null) when = `has paid ${cedi(rule.thresholdCedi)} in orders`;
  else if (rule.kind === 'ORDER_STREAK' && Number.isInteger(rule.threshold)) {
    const unit = rule.streakUnit === 'DAY' ? 'day' : 'week';
    when = `orders ${plural(rule.threshold, unit, `${unit}s`)} in a row`;
  }
  if (when === DASH) return DASH;
  const grace = rule.kind === 'ORDER_STREAK' && Number.isInteger(rule.graceUnits) && rule.graceUnits > 0
    ? ` A streak survives ${plural(rule.graceUnits, `missed ${rule.streakUnit === 'DAY' ? 'day' : 'week'}`, `missed ${rule.streakUnit === 'DAY' ? 'days' : 'weeks'}`)}.` : '';
  const again = rule.repeatable ? ' Earned again each time.' : ' Earned once.';
  return `A customer who ${when} gets ${gets}.${again}${grace}`;
}

// ── Forms: what a person types, checked against the server's limits ──────────

export const BLANK_REWARD = Object.freeze({
  type: 'DISCOUNT_PERCENT', title: '', description: '', percentOff: '', amountOffCedi: '', minSpendCedi: '', itemName: '',
  bundleItems: [{ name: '', qty: '1' }], bundlePriceCedi: '', faceValueCedi: '', validDays: '', totalIssueCap: '', perCustomerCap: '',
});

export const BLANK_RULE = Object.freeze({
  kind: 'ORDER_COUNT', threshold: '', thresholdCedi: '', streakUnit: 'WEEK', graceUnits: '0', rewardId: '', repeatable: false, cooldownDays: '0',
});

const text = (v) => (v === undefined || v === null ? '' : String(v));

/** A reward from the server as form fields. */
export function rewardToForm(r) {
  return {
    type: r.type, title: text(r.title), description: text(r.description), percentOff: text(r.percentOff), amountOffCedi: text(r.amountOffCedi),
    minSpendCedi: text(r.minSpendCedi), itemName: text(r.itemName),
    bundleItems: Array.isArray(r.bundleItems) && r.bundleItems.length ? r.bundleItems.map((i) => ({ name: text(i.name), qty: text(i.qty || 1) })) : [{ name: '', qty: '1' }],
    bundlePriceCedi: text(r.bundlePriceCedi), faceValueCedi: text(r.faceValueCedi), validDays: text(r.validDays),
    totalIssueCap: text(r.totalIssueCap), perCustomerCap: text(r.perCustomerCap),
  };
}

/** A rule from the server as form fields. */
export function ruleToForm(r) {
  return {
    kind: r.kind, threshold: text(r.threshold), thresholdCedi: text(r.thresholdCedi), streakUnit: r.streakUnit || 'WEEK',
    graceUnits: text(r.graceUnits ?? '0'), rewardId: text(r.rewardId), repeatable: Boolean(r.repeatable), cooldownDays: text(r.cooldownDays ?? '0'),
  };
}

const intOf = (v) => (/^\d+$/.test(String(v).trim()) ? Number(String(v).trim()) : null);
const cap = (v) => (String(v).trim() === '' ? { ok: true, value: null } : (intOf(v) !== null && intOf(v) >= 1 ? { ok: true, value: intOf(v) } : { ok: false }));

/**
 * The body to send for a reward, or the first thing wrong with the form.
 * Bounds come from `limits` (the server's own); when the server sent none the
 * form is passed on and the server decides.
 */
export function rewardBody(form, limits) {
  const fail = (error) => ({ error });
  const title = form.title.trim();
  if (!title) return fail('Give the reward a name.');
  const body = { type: form.type, title, description: form.description.trim() || null };
  const money = (field, label, { required = false } = {}) => {
    const raw = text(form[field]).trim();
    if (!raw) return required ? { error: `${label} is needed.` } : { value: null };
    const p = toPesewas(raw);
    if (p === null || p <= 0) return { error: `${label} must be an amount in cedis above zero, such as 20.00.` };
    return { value: fromPesewas(p), pesewas: p };
  };
  let face;
  if (form.type === 'DISCOUNT_PERCENT') {
    const pct = money('percentOff', 'The percentage', { required: true });
    if (pct.error) return fail(pct.error);
    const max = limits ? toPesewas(limits.maxPercentOff) : null;
    if (max !== null && pct.pesewas > max) return fail(`A discount cannot be more than ${percentText(limits.maxPercentOff)}.`);
    body.percentOff = pct.value;
    face = money('faceValueCedi', 'The most this can cost you', { required: true });
    const min = money('minSpendCedi', 'The minimum spend');
    if (min.error) return fail(min.error);
    body.minSpendCedi = min.value;
  } else if (form.type === 'DISCOUNT_FIXED') {
    const off = money('amountOffCedi', 'The amount off', { required: true });
    if (off.error) return fail(off.error);
    body.amountOffCedi = off.value;
    face = money('faceValueCedi', 'The most this can cost you');
    if (face.value === null && !face.error) face = { value: off.value, pesewas: off.pesewas };
    const min = money('minSpendCedi', 'The minimum spend');
    if (min.error) return fail(min.error);
    body.minSpendCedi = min.value;
  } else if (form.type === 'FREE_ITEM') {
    const name = form.itemName.trim();
    if (!name) return fail('Name the free item.');
    body.itemName = name;
    face = money('faceValueCedi', 'What the item is worth', { required: true });
  } else {
    const items = form.bundleItems.map((i) => ({ name: i.name.trim(), qty: intOf(i.qty) })).filter((i) => i.name);
    if (!items.length) return fail('List what is in the bundle.');
    if (items.length > 10) return fail('A bundle can list up to 10 items.');
    for (const i of items) if (!i.name || i.qty === null || i.qty < 1 || i.qty > 20) return fail('Each bundle item needs a name and a quantity from 1 to 20.');
    body.bundleItems = items;
    const price = money('bundlePriceCedi', 'The bundle price');
    const off = money('amountOffCedi', 'The amount off');
    if (price.error || off.error) return fail(price.error || off.error);
    if (price.value === null && off.value === null) return fail('Give the bundle a price, or an amount off.');
    body.bundlePriceCedi = price.value;
    body.amountOffCedi = off.value;
    face = money('faceValueCedi', 'The most this can cost you', { required: true });
  }
  if (face.error) return fail(face.error);
  body.faceValueCedi = face.value;
  const maxValue = limits ? toPesewas(limits.maxRewardValueCedi) : null;
  if (maxValue !== null && face.pesewas > maxValue) return fail(`A reward cannot be worth more than ${cedi(limits.maxRewardValueCedi)}.`);

  const days = intOf(form.validDays);
  if (days === null) return fail('Say how many days the reward stays valid.');
  if (limits && whole(limits.minValidDays) !== null && whole(limits.maxValidDays) !== null && (days < limits.minValidDays || days > limits.maxValidDays)) {
    return fail(`A reward must stay valid for ${limits.minValidDays} to ${limits.maxValidDays} days.`);
  }
  body.validDays = days;
  const total = cap(form.totalIssueCap);
  const each = cap(form.perCustomerCap);
  if (!total.ok || !each.ok) return fail('A cap is a whole number of 1 or more, or left empty.');
  body.totalIssueCap = total.value;
  body.perCustomerCap = each.value;
  return { body };
}

/** The body to send for a rule, or the first thing wrong with the form. */
export function ruleBody(form, limits) {
  const fail = (error) => ({ error });
  if (!form.rewardId) return fail('Choose the reward this rule gives.');
  const body = { kind: form.kind, rewardId: form.rewardId, repeatable: Boolean(form.repeatable) };
  if (form.kind === 'SPEND_CEDI') {
    const p = toPesewas(text(form.thresholdCedi));
    if (p === null || p <= 0) return fail('The spend target must be an amount in cedis above zero, such as 100.00.');
    const floor = limits && toPesewas(limits.minOrderCedi) !== null && whole(limits.minThreshold) !== null ? toPesewas(limits.minOrderCedi) * limits.minThreshold : null;
    if (floor !== null && p < floor) return fail(`The spend target must be at least ${cedi(fromPesewas(floor))}.`);
    body.thresholdCedi = fromPesewas(p);
  } else {
    const n = intOf(form.threshold);
    if (n === null) return fail('Set the target as a whole number.');
    if (limits && whole(limits.minThreshold) !== null && whole(limits.maxThreshold) !== null && (n < limits.minThreshold || n > limits.maxThreshold)) {
      return fail(`The target must be from ${limits.minThreshold} to ${limits.maxThreshold}.`);
    }
    body.threshold = n;
  }
  if (form.kind === 'ORDER_STREAK') {
    body.streakUnit = form.streakUnit === 'DAY' ? 'DAY' : 'WEEK';
    const grace = intOf(form.graceUnits === '' ? '0' : form.graceUnits);
    if (grace === null) return fail('Forgiven missed periods is a whole number, 0 or more.');
    if (limits && whole(limits.maxGraceUnits) !== null && grace > limits.maxGraceUnits) {
      return fail(`A streak may forgive at most ${plural(limits.maxGraceUnits, 'missed period', 'missed periods')}.`);
    }
    body.graceUnits = grace;
  }
  const cool = intOf(form.cooldownDays === '' ? '0' : form.cooldownDays);
  if (cool === null || cool > 365) return fail('The wait before earning again is a whole number of days, 0 to 365.');
  body.cooldownDays = cool;
  return { body };
}

// ── The till and the vouchers ────────────────────────────────────────────────

export const GRANT_STATUS = Object.freeze({
  AVAILABLE: { label: 'Available', tone: 'go' },
  REDEEMED: { label: 'Used', tone: 'neutral' },
  EXPIRED: { label: 'Expired', tone: 'hold' },
  REVOKED: { label: 'Cancelled', tone: 'stop' },
});

/** Whether a voucher can still be cancelled (the server refuses a used one). */
export const canRevoke = (grant) => grant.status === 'AVAILABLE' || grant.status === 'EXPIRED';

/** Whether a failed request means the store rewards tables are not installed yet (the server answers 503). */
export const isNotInstalled = (err) => statusOf(err) === 503;

// Refusals (403) the server gives for a reason of its own, not for a missing right.
const OWN_REASON = new Set(['KYB_REQUIRED', 'BUSINESS_SUSPENDED', 'REWARDS_DISABLED', 'SELF_REDEMPTION']);

/**
 * One sentence for a request that did not go through, from the server's own
 * answer: not installed yet, a refusal that names the right, a refusal for a
 * reason of its own (the server's words), or the server's message.
 *
 * @param {any} err
 * @param {{ right?: string[], fallback: string }} about
 */
export function problemText(err, { right, fallback }) {
  if (isNotInstalled(err)) return 'Store rewards are not available yet. Nothing was changed.';
  if (isRefusal(err)) {
    if (err?.code === 'KYB_REQUIRED') return `${err.message || 'The business must be verified first.'} The owner finishes it under Verification.`;
    if (OWN_REASON.has(err?.code)) return businessRefusal(err) ? `${businessRefusal(err).title} ${businessRefusal(err).body}` : (err.message || fallback);
    return `The server refused this for this account.${right ? ` It needs ${listRights(right)}.` : ''}`;
  }
  return plainError(err, fallback);
}
