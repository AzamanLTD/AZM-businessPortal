// src/lib/storeRewardsApi.js
// The business side of store rewards: /api/store-rewards/business/:businessId/...
// (AZM-backend routes/storeRewardsRoutes.js). Answers are { success, ... };
// errors are { success: false, code, message }. Rights: marketing.view or
// marketing.promotions.manage to read, marketing.promotions.manage to change,
// marketing.promotions.manage or orders.manage to redeem at the till.
import { request } from '@/lib/apiCore';

const base = (businessId) => `/api/store-rewards/business/${encodeURIComponent(businessId)}`;
const send = (method, body) => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const query = (params) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
  return qs ? `?${qs}` : '';
};

export const storeRewardsApi = {
  /** { program: {...}|null, rules, rewards, limits } */
  program: (businessId) => request(`${base(businessId)}/program`),
  /** The first save creates the program switched off; { enabled: true } switches it on (the server checks). */
  saveProgram: (businessId, body) => request(`${base(businessId)}/program`, send('PUT', body)),
  createReward: (businessId, body) => request(`${base(businessId)}/rewards`, send('POST', body)),
  updateReward: (businessId, rewardId, body) => request(`${base(businessId)}/rewards/${encodeURIComponent(rewardId)}`, send('PATCH', body)),
  /** Archives the reward and the rules that grant it. */
  archiveReward: (businessId, rewardId) => request(`${base(businessId)}/rewards/${encodeURIComponent(rewardId)}`, send('DELETE')),
  createRule: (businessId, body) => request(`${base(businessId)}/rules`, send('POST', body)),
  updateRule: (businessId, ruleId, body) => request(`${base(businessId)}/rules/${encodeURIComponent(ruleId)}`, send('PATCH', body)),
  archiveRule: (businessId, ruleId) => request(`${base(businessId)}/rules/${encodeURIComponent(ruleId)}`, send('DELETE')),
  /** The till. The same key gives the same answer once, so a retry after a dropped connection never uses a voucher twice. */
  redeem: (businessId, { code, orderId }, key) => request(`${base(businessId)}/redeem`, {
    method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ code, ...(orderId ? { orderId } : {}) }),
  }),
  grants: (businessId, params = {}) => request(`${base(businessId)}/grants${query(params)}`),
  revokeGrant: (businessId, grantId, reason) => request(`${base(businessId)}/grants/${encodeURIComponent(grantId)}/revoke`, send('POST', { reason })),
  /** A plain list of the business's own customers: { customers: [{ userId, username, orderCount, lastOrderAt, vouchersHeld }], total } */
  customers: (businessId, params = {}) => request(`${base(businessId)}/customers${query(params)}`),
};
