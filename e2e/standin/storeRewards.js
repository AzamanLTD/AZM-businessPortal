// e2e/standin/storeRewards.js
// =============================================================================
// A stand-in server for the Rewards page: the business side of store rewards,
// /api/store-rewards/business/:businessId/... as AZM-backend PR #491
// (feat/store-rewards-server, not merged yet) answers it: the same envelopes,
// field names, error codes and refusals, each named beside the route. When the
// routes change, change it here. Test infrastructure only.
//
//   ?rw=none      the business has no program yet ({ program: null, rules: [], rewards: [] })
//   ?rw=missing   the tables are not installed: every route answers 503 NOT_INSTALLED
//   ?rw=kyb       the business is not verified: switching on is refused 403 KYB_REQUIRED
//   ?rw=kill      the platform kill switch is on: switching on is refused 403 REWARDS_DISABLED
//   ?rw=narrow    admin limits: discount at most 10 percent, validity 2 to 5 days
//   ?fail=<feed>  500 on: sr-program, sr-write, sr-grants, sr-customers
//
// Rights (routes/storeRewardsRoutes.js): view = marketing.view or
// marketing.promotions.manage; manage = marketing.promotions.manage; redeem =
// marketing.promotions.manage or orders.manage. The guard
// (middleware/loyaltyBusinessAccess.js) refuses with
// 403 { success:false, message:'You are not authorised to manage loyalty for this business.' }
// and names no right.
// =============================================================================

import { ok, created, notFound, daysAgo, inDays } from './kit.js';

const MANAGE = ['marketing.promotions.manage'];
const VIEW = ['marketing.view', 'marketing.promotions.manage'];
const REDEEM = ['marketing.promotions.manage', 'orders.manage'];

const pes = (s) => {
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(s ?? '').trim());
  return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0') || 0) : null;
};
const dec = (p) => `${Math.floor(p / 100)}.${String(p % 100).padStart(2, '0')}`;
const cediOrNull = (s) => (pes(s) === null ? null : dec(pes(s)));

export function storeRewardsStandIn(q, who) {
  const { holds, empty, bizProfile } = who;
  const BIZ = bizProfile.id;
  const mode = q.get('rw') || '';
  const failing = new Set((q.get('fail') || '').split(',').filter(Boolean));
  const base = `/api/store-rewards/business/${BIZ}`;

  // services/storeRewards/limits.js defaults, or the admin's own.
  const limits = {
    minThreshold: 2, maxThreshold: 100, maxGraceUnits: 1, minValidDays: 1, maxValidDays: 14, maxRewardsPerProgram: 10, maxRulesPerProgram: 5,
    maxGrantsPerCustomerPerWeek: 2, maxRedemptionsPerCustomerPerDay: 2, drawEntryCapPerCustomer: 10, drawCooloffDays: 7, drawMonthlyWinCap: 2,
    maxDrawWinnersPerWeek: 3, codeTtlMinutes: 10, maxRewardValueCedi: '200.00', minOrderCedi: '1.00', maxDrawWeeklyBudgetCedi: '300.00',
    maxPercentOff: '30.00', killSwitch: mode === 'kill', requireKybVerified: true,
    source: mode === 'narrow' ? 'admin' : 'defaults', updatedAt: null, updatedById: null,
  };
  if (mode === 'narrow') Object.assign(limits, { maxPercentOff: '10.00', minValidDays: 2, maxValidDays: 5 });

  let seq = 0;
  const id = (p) => `${p}-${(seq += 1)}`;
  const state = {
    program: mode === 'none' ? null : {
      id: 'prog-1', businessProfileId: BIZ, enabled: false, timezone: 'Africa/Accra', startsAt: null, endsAt: null, termsText: null, version: 4,
      drawEnabled: false, drawWeeklyBudgetCedi: '30.00', drawWinnersPerWeek: 1, createdAt: daysAgo(9), updatedAt: daysAgo(2),
    },
    rewards: [], rules: [], grants: [], seen: new Map(),
  };
  if (mode !== 'none' && !empty) {
    state.rewards.push(
      { id: 'rew-1', type: 'DISCOUNT_PERCENT', title: 'Lunch 20% off', description: null, percentOff: '20.00', amountOffCedi: null, minSpendCedi: '30.00', productId: null, itemName: null, bundleItems: null, bundlePriceCedi: null, faceValueCedi: '15.00', validDays: 7, totalIssueCap: null, perCustomerCap: null, issuedCount: 6, drawPrize: false, status: 'ACTIVE' },
      { id: 'rew-2', type: 'FREE_ITEM', title: 'Free coffee', description: null, percentOff: null, amountOffCedi: null, minSpendCedi: null, productId: null, itemName: 'Iced coffee', bundleItems: null, bundlePriceCedi: null, faceValueCedi: '12.00', validDays: 5, totalIssueCap: 100, perCustomerCap: 2, issuedCount: 3, drawPrize: false, status: 'ACTIVE' },
      { id: 'rew-9', type: 'DISCOUNT_FIXED', title: 'Old offer', description: null, percentOff: null, amountOffCedi: '5.00', minSpendCedi: null, productId: null, itemName: null, bundleItems: null, bundlePriceCedi: null, faceValueCedi: '5.00', validDays: 3, totalIssueCap: null, perCustomerCap: null, issuedCount: 1, drawPrize: false, status: 'ARCHIVED' },
    );
    state.rules.push(
      { id: 'rule-1', kind: 'ORDER_COUNT', threshold: 3, thresholdCedi: null, streakUnit: null, graceUnits: null, rewardId: 'rew-2', repeatable: true, cooldownDays: 0, countFrom: daysAgo(8), status: 'ACTIVE' },
      { id: 'rule-2', kind: 'ORDER_STREAK', threshold: 4, thresholdCedi: null, streakUnit: 'WEEK', graceUnits: 1, rewardId: 'rew-1', repeatable: false, cooldownDays: 14, countFrom: daysAgo(8), status: 'ACTIVE' },
    );
    const g = (n, status, who2, extra = {}) => ({
      id: `grant-${n}`, status, source: 'RULE', businessProfileId: BIZ, businessName: bizProfile.businessName,
      reward: { id: 'rew-2', type: 'FREE_ITEM', title: 'Free coffee', description: null, percentOff: null, amountOffCedi: null, minSpendCedi: null, itemName: 'Iced coffee', productId: null, bundleItems: null, bundlePriceCedi: null },
      grantedAt: daysAgo(3 + n), expiresAt: inDays(4 - n), redeemedAt: null, revokedAt: null, daysLeft: status === 'AVAILABLE' ? 4 - n : null, codeActive: false,
      customer: who2, faceValueCedi: '12.00', discountCedi: null, ...extra,
    });
    state.grants.push(
      g(1, 'AVAILABLE', { userId: 301, username: 'ama.owusu' }),
      g(2, 'REDEEMED', { userId: 302, username: 'kofi.b' }, { redeemedAt: daysAgo(1), discountCedi: '12.00', daysLeft: null }),
      g(3, 'EXPIRED', { userId: 303, username: 'efua_m' }, { expiresAt: daysAgo(1), daysLeft: null }),
    );
  }
  // The codes a customer has shown (kept as the code itself: the server keeps only a hash).
  const codes = new Map([['K7M2QX9P', 'grant-1']]);

  const view = () => ({ success: true, program: state.program, rules: state.rules, rewards: state.rewards, limits });
  const err = (status, code, message, extra = {}) => ({ status, body: { success: false, code, message, ...extra } });
  const guard = (rights) => (holds(...rights) ? null : { status: 403, body: { success: false, message: 'You are not authorised to manage loyalty for this business.' } });
  const missing = () => (mode === 'missing' ? err(503, 'NOT_INSTALLED', 'Store rewards are not available yet.') : null);
  const r = (verb, pattern, feed, answer) => ({ verb, pattern, feed, full: false, answer: (m, body, url, headers) => answer(m, body || {}, url, headers) });
  const after = (feed, rights, run) => (m, body, url, headers) => guard(rights) || missing()
    || (failing.has(feed) ? err(500, undefined, 'Internal error') : null) || run(m, body, url, headers);

  // services/storeRewards/programService.js validateReward / validateRule, as far as the page can reach them.
  const limitErr = (message, limit, extra = {}) => err(400, 'LIMIT_EXCEEDED', message, { detail: { limit, ...extra } });
  const checkReward = (b, current) => {
    const x = { ...(current || {}), ...b };
    if (!['DISCOUNT_PERCENT', 'DISCOUNT_FIXED', 'FREE_ITEM', 'BUNDLE'].includes(x.type)) return err(400, 'INVALID_TYPE', 'type must be one of DISCOUNT_PERCENT, DISCOUNT_FIXED, FREE_ITEM, BUNDLE.');
    if (!String(x.title || '').trim()) return err(400, 'INVALID_TEXT', 'A title of 1 to 120 characters is required.');
    let face = null;
    if (x.type === 'DISCOUNT_PERCENT') {
      const p = pes(x.percentOff);
      if (!p) return err(400, 'INVALID_VALUE', 'percentOff is required, as a decimal above zero.');
      if (p > pes(limits.maxPercentOff)) return limitErr(`A discount cannot be more than ${limits.maxPercentOff} percent.`, 'maxPercentOff', { max: limits.maxPercentOff });
      face = pes(x.faceValueCedi);
      if (face === null) return err(400, 'INVALID_VALUE', 'faceValueCedi is required.');
    } else if (x.type === 'DISCOUNT_FIXED') {
      const off = pes(x.amountOffCedi);
      if (!off) return err(400, 'INVALID_VALUE', 'amountOffCedi is required.');
      face = pes(x.faceValueCedi) ?? off;
    } else if (x.type === 'FREE_ITEM') {
      if (!String(x.itemName || '').trim()) return err(400, 'INVALID_VALUE', 'Name the free item (itemName) or link a product (productId).');
      face = pes(x.faceValueCedi);
      if (face === null) return err(400, 'INVALID_VALUE', 'faceValueCedi is required.');
    } else {
      if (!Array.isArray(x.bundleItems) || !x.bundleItems.length) return err(400, 'INVALID_VALUE', 'bundleItems must list 1 to 10 items.');
      if (pes(x.bundlePriceCedi) === null && pes(x.amountOffCedi) === null) return err(400, 'INVALID_VALUE', 'Give the bundle a fixed price (bundlePriceCedi) or an amount off (amountOffCedi).');
      face = pes(x.faceValueCedi);
      if (face === null) return err(400, 'INVALID_VALUE', 'faceValueCedi is required.');
    }
    if (face > pes(limits.maxRewardValueCedi)) return limitErr(`A reward cannot be worth more than GHS ${limits.maxRewardValueCedi}.`, 'maxRewardValueCedi', { max: limits.maxRewardValueCedi });
    if (!Number.isInteger(x.validDays) || x.validDays < limits.minValidDays || x.validDays > limits.maxValidDays) {
      return limitErr(`A reward must stay valid for ${limits.minValidDays} to ${limits.maxValidDays} days.`, 'maxValidDays', { min: limits.minValidDays, max: limits.maxValidDays });
    }
    return null;
  };
  const rewardRow = (b, current) => ({
    id: current?.id || id('rew'), type: b.type, title: String(b.title).trim(), description: b.description || null,
    percentOff: b.type === 'DISCOUNT_PERCENT' ? cediOrNull(b.percentOff) : null,
    amountOffCedi: ['DISCOUNT_FIXED', 'BUNDLE'].includes(b.type) ? cediOrNull(b.amountOffCedi) : null,
    minSpendCedi: ['DISCOUNT_PERCENT', 'DISCOUNT_FIXED'].includes(b.type) ? cediOrNull(b.minSpendCedi) : null,
    productId: null, itemName: b.type === 'FREE_ITEM' ? String(b.itemName).trim() : null,
    bundleItems: b.type === 'BUNDLE' ? b.bundleItems : null, bundlePriceCedi: b.type === 'BUNDLE' ? cediOrNull(b.bundlePriceCedi) : null,
    faceValueCedi: cediOrNull(b.faceValueCedi) ?? cediOrNull(b.amountOffCedi), validDays: b.validDays,
    totalIssueCap: b.totalIssueCap ?? null, perCustomerCap: b.perCustomerCap ?? null, issuedCount: current?.issuedCount ?? 0, drawPrize: false, status: current?.status || 'ACTIVE',
  });
  const checkRule = (b) => {
    if (!['ORDER_COUNT', 'SPEND_CEDI', 'ORDER_STREAK'].includes(b.kind)) return err(400, 'INVALID_TYPE', 'kind must be one of ORDER_COUNT, SPEND_CEDI, ORDER_STREAK.');
    if (b.kind === 'SPEND_CEDI') {
      const p = pes(b.thresholdCedi);
      if (!p) return err(400, 'INVALID_VALUE', 'thresholdCedi must be an exact decimal string above zero.');
      if (p < pes(limits.minOrderCedi) * limits.minThreshold) return limitErr('The spend target is too low.', 'minThreshold');
    } else if (!Number.isInteger(b.threshold) || b.threshold < limits.minThreshold || b.threshold > limits.maxThreshold) {
      return limitErr(`The target must be from ${limits.minThreshold} to ${limits.maxThreshold}.`, 'minThreshold', { min: limits.minThreshold, max: limits.maxThreshold });
    }
    if (b.kind === 'ORDER_STREAK' && b.graceUnits > limits.maxGraceUnits) {
      return limitErr(`A streak may forgive at most ${limits.maxGraceUnits} missed ${b.streakUnit === 'DAY' ? 'days' : 'weeks'}.`, 'maxGraceUnits', { max: limits.maxGraceUnits });
    }
    if (!state.rewards.find((x) => x.id === b.rewardId && x.status === 'ACTIVE')) return err(400, 'REWARD_NOT_FOUND', 'rewardId must be an active reward of this program.');
    return null;
  };
  const ruleRow = (b, current) => ({
    id: current?.id || id('rule'), kind: b.kind, threshold: b.kind === 'SPEND_CEDI' ? null : b.threshold, thresholdCedi: b.kind === 'SPEND_CEDI' ? cediOrNull(b.thresholdCedi) : null,
    streakUnit: b.kind === 'ORDER_STREAK' ? b.streakUnit : null, graceUnits: b.kind === 'ORDER_STREAK' ? (b.graceUnits ?? 0) : null,
    rewardId: b.rewardId, repeatable: b.repeatable === true, cooldownDays: b.cooldownDays ?? 0, countFrom: current?.countFrom || new Date().toISOString(), status: current?.status || 'ACTIVE',
  });

  const routes = [
    // GET /business/:businessId/program — VIEW
    r('GET', new RegExp(`^${base}/program$`), 'sr-program', after('sr-program', VIEW, () => ok(view()))),
    // PUT /business/:businessId/program — MANAGE. The first save creates the program OFF; switching on is checked.
    r('PUT', new RegExp(`^${base}/program$`), 'sr-write', after('sr-write', MANAGE, (m, b) => {
      if (!state.program) {
        state.program = { id: 'prog-1', businessProfileId: BIZ, enabled: false, timezone: 'Africa/Accra', startsAt: null, endsAt: null, termsText: null, version: 1, drawEnabled: false, drawWeeklyBudgetCedi: '30.00', drawWinnersPerWeek: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        return ok({ success: true, program: state.program });
      }
      if (b.enabled === true && !state.program.enabled) {
        if (limits.killSwitch) return err(403, 'REWARDS_DISABLED', 'Store rewards are switched off by Azaman for now.');
        if (mode === 'kyb') return err(403, 'KYB_REQUIRED', 'The business must be verified before it can switch rewards on.');
        if (!state.rules.some((x) => x.status === 'ACTIVE') || !state.rewards.some((x) => x.status === 'ACTIVE')) return err(400, 'PROGRAM_INCOMPLETE', 'Add at least one rule and one reward before switching the program on.');
      }
      for (const k of ['enabled', 'termsText', 'startsAt', 'endsAt']) if (b[k] !== undefined) state.program[k] = b[k];
      state.program.version += 1;
      return ok({ success: true, program: state.program });
    })),
    // POST/PATCH/DELETE rewards — MANAGE
    r('POST', new RegExp(`^${base}/rewards$`), 'sr-write', after('sr-write', MANAGE, (m, b) => {
      if (!state.program) return notFound('This business has no rewards program yet.');
      if (state.rewards.filter((x) => x.status === 'ACTIVE').length >= limits.maxRewardsPerProgram) return limitErr(`A program may have at most ${limits.maxRewardsPerProgram} active rewards.`, 'maxRewardsPerProgram', { max: limits.maxRewardsPerProgram });
      const bad = checkReward(b, null);
      if (bad) return bad;
      const row = rewardRow(b, null);
      state.rewards.push(row);
      return created({ success: true, reward: row });
    })),
    r('PATCH', new RegExp(`^${base}/rewards/([^/]+)$`), 'sr-write', after('sr-write', MANAGE, (m, b) => {
      const cur = state.rewards.find((x) => x.id === m[1]);
      if (!cur) return err(404, 'REWARD_NOT_FOUND', 'Reward not found.');
      const bad = checkReward(b, cur);
      if (bad) return bad;
      Object.assign(cur, rewardRow({ ...cur, ...b }, cur));
      return ok({ success: true, reward: cur });
    })),
    r('DELETE', new RegExp(`^${base}/rewards/([^/]+)$`), 'sr-write', after('sr-write', MANAGE, (m) => {
      const cur = state.rewards.find((x) => x.id === m[1]);
      if (!cur) return err(404, 'REWARD_NOT_FOUND', 'Reward not found.');
      cur.status = 'ARCHIVED';
      state.rules.forEach((x) => { if (x.rewardId === cur.id) x.status = 'ARCHIVED'; });
      return ok({ success: true, reward: cur });
    })),
    // POST/PATCH/DELETE rules — MANAGE
    r('POST', new RegExp(`^${base}/rules$`), 'sr-write', after('sr-write', MANAGE, (m, b) => {
      if (!state.program) return notFound('This business has no rewards program yet.');
      if (state.rules.filter((x) => x.status === 'ACTIVE').length >= limits.maxRulesPerProgram) return limitErr(`A program may have at most ${limits.maxRulesPerProgram} active rules.`, 'maxRulesPerProgram', { max: limits.maxRulesPerProgram });
      const bad = checkRule(b);
      if (bad) return bad;
      const row = ruleRow(b, null);
      state.rules.push(row);
      return created({ success: true, rule: row });
    })),
    r('PATCH', new RegExp(`^${base}/rules/([^/]+)$`), 'sr-write', after('sr-write', MANAGE, (m, b) => {
      const cur = state.rules.find((x) => x.id === m[1]);
      if (!cur) return err(404, 'RULE_NOT_FOUND', 'Rule not found.');
      const merged = { ...cur, ...b, kind: cur.kind };
      const bad = checkRule(merged);
      if (bad) return bad;
      Object.assign(cur, ruleRow(merged, cur));
      return ok({ success: true, rule: cur });
    })),
    r('DELETE', new RegExp(`^${base}/rules/([^/]+)$`), 'sr-write', after('sr-write', MANAGE, (m) => {
      const cur = state.rules.find((x) => x.id === m[1]);
      if (!cur) return err(404, 'RULE_NOT_FOUND', 'Rule not found.');
      cur.status = 'ARCHIVED';
      return ok({ success: true, rule: cur });
    })),
    // POST /business/:businessId/redeem — REDEEM; same Idempotency-Key, same answer
    r('POST', new RegExp(`^${base}/redeem$`), 'sr-write', after('sr-write', REDEEM, (m, b, url, headers) => {
      const key = new Headers(headers || {}).get('Idempotency-Key');
      const grantId = codes.get(String(b.code || '').toUpperCase());
      const grant = state.grants.find((x) => x.id === grantId);
      if (key && state.seen.has(key)) return ok({ success: true, redemption: { ...state.seen.get(key), replayed: true } });
      if (!grant) return err(404, 'INVALID_CODE', 'That code is not valid.');
      if (grant.status === 'REDEEMED') return err(409, 'ALREADY_REDEEMED', 'This voucher has already been used.');
      if (b.orderId && b.orderId !== 'ord-1') return err(409, 'ORDER_MISMATCH', 'That order is not this customer\'s order at this store.');
      grant.status = 'REDEEMED'; grant.redeemedAt = new Date().toISOString(); grant.daysLeft = null;
      grant.discountCedi = b.orderId ? '12.00' : null;
      const redemption = {
        grantId: grant.id, status: 'REDEEMED', redeemedAt: grant.redeemedAt, redeemedOrderId: b.orderId || null, discountCedi: grant.discountCedi,
        reward: grant.reward, customer: grant.customer, replayed: false,
      };
      if (key) state.seen.set(key, redemption);
      return ok({ success: true, redemption });
    })),
    // GET /business/:businessId/grants?status=&limit=&offset= — VIEW; the status filter is applied to the newest `limit` rows
    r('GET', new RegExp(`^${base}/grants$`), 'sr-grants', after('sr-grants', VIEW, (m, b, url) => {
      const sp = new URL(url, 'http://stand-in.local').searchParams;
      const status = sp.get('status');
      return ok({ success: true, grants: state.grants.filter((x) => !status || x.status === status) });
    })),
    // POST /business/:businessId/grants/:grantId/revoke { reason } — MANAGE
    r('POST', new RegExp(`^${base}/grants/([^/]+)/revoke$`), 'sr-write', after('sr-write', MANAGE, (m, b) => {
      const why = String(b.reason || '').trim();
      if (!why || why.length > 300) return err(400, 'REASON_REQUIRED', 'A reason of up to 300 characters is required.');
      const grant = state.grants.find((x) => x.id === m[1]);
      if (!grant) return err(404, 'GRANT_NOT_FOUND', 'Voucher not found.');
      if (grant.status === 'REDEEMED') return err(409, 'ALREADY_REDEEMED', 'A used voucher cannot be cancelled.');
      grant.status = 'REVOKED'; grant.revokedAt = new Date().toISOString(); grant.daysLeft = null;
      return ok({ success: true, grantId: grant.id, status: 'REVOKED' });
    })),
    // GET /business/:businessId/customers?sort=recent|name — VIEW; a plain list, never ranked; orderCount is sent but the page does not show it
    r('GET', new RegExp(`^${base}/customers$`), 'sr-customers', after('sr-customers', VIEW, (m, b, url) => {
      const sort = new URL(url, 'http://stand-in.local').searchParams.get('sort');
      const rows = empty || mode === 'none' ? [] : [
        { userId: 303, username: 'efua_m', orderCount: 9, lastOrderAt: daysAgo(6), vouchersHeld: 0 },
        { userId: 301, username: 'ama.owusu', orderCount: 4, lastOrderAt: daysAgo(1), vouchersHeld: 1 },
        { userId: 302, username: 'kofi.b', orderCount: 2, lastOrderAt: daysAgo(3), vouchersHeld: 0 },
      ];
      rows.sort(sort === 'name' ? (a, c) => String(a.username).localeCompare(String(c.username)) : (a, c) => new Date(c.lastOrderAt) - new Date(a.lastOrderAt));
      return ok({ success: true, customers: rows, total: rows.length });
    })),
  ];
  return { routes, state, limits };
}
