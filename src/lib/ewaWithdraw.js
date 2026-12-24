/**
 * ewaWithdraw — pure withdrawal-integrity helpers for the EWA surface.
 *
 * Contract references (AZM-backend main, read-only):
 *  - POST /api/business-os/ewa/withdraw accepts `idempotencyKey` in the body
 *    (or clientRequestId / X-Idempotency-Key) and forwards it as the
 *    service's idempotency identity. WITH a key, a retry of the same
 *    committed request replays the committed outcome and moves no money;
 *    the same key reused with materially different parameters fails closed
 *    with EWA_IDEMPOTENCY_CONFLICT. WITHOUT a key the request has NO
 *    identity — a retry after a timeout or lost response is evaluated as a
 *    genuinely new withdrawal and can mint a second payout. The key is
 *    optional only for legacy callers; this portal is not one.
 *  - The 200 response is { success: true, result: { replayed, grossAmount,
 *    fee, netToEmployee, remainingWithdrawable, ... } } — the server-computed
 *    money truth. The UI must report THAT, not the amount the operator
 *    typed, and must never claim success without this response.
 *  - Amounts are exact decimals end to end: the backend re-parses the wire
 *    value with an exact-decimal constructor (max 8 dp), so the portal sends
 *    the operator's input as a plain decimal STRING — never a JS float.
 */
import { cediInput, fromUsdc, isCediInput } from './cedi';

/** The operator's input, as an exact decimal string, or null if unusable.
 * Accepts only plain decimal notation ("25", "25.5", "25.5050") so the wire
 * value is byte-exact — no float normalization, no scientific notation, no
 * silent rounding. The backend allows at most 8 decimal places; anything
 * else is refused here with an honest message rather than mangled. */
export function normalizeAmountInput(raw) {
  const s = String(raw ?? '').trim();
  if (!/^\d+(\.\d{1,8})?$/.test(s)) return null;
  return s;
}

/** Cedis typed by the operator, as whole pesewas (BigInt), or null if unusable. */
function pesewasOf(raw) {
  const s = String(raw ?? '').trim();
  if (!isCediInput(s)) return null;
  const [whole, part = ''] = s.split('.');
  return BigInt(whole) * 100n + BigInt(part.padEnd(2, '0'));
}
const EIGHT = 100_000_000n;
/** A figure the server sent (8 decimal places at most) in units of 0.00000001, or null. */
function unitsOf(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  const [whole, part] = (typeof value === 'string' && normalizeAmountInput(value) ? padded(value) : n.toFixed(8)).split('.');
  return BigInt(whole) * EIGHT + BigInt(part);
}
const padded = (s) => { const [w, f = ''] = s.trim().split('.'); return `${w}.${f.padEnd(8, '0')}`; };

/**
 * The amount to send for cedis the operator typed. The server keeps early
 * wages in USDC and treats a retry as the same withdrawal only when the exact
 * amount matches, so the cedis are converted ONCE, here, at the server's own
 * rate, and that exact string is kept with the request until it is resolved:
 * a retry never converts again at a rate that has moved.
 *
 * Rounded down, so it is never more than was typed. Typing the most that can
 * be taken, as shown, sends exactly what is left.
 * Returns an exact decimal string, or null without a usable amount or rate.
 */
export function withdrawAmountFromCedis(cedis, rate, remaining = null) {
  const pesewas = pesewasOf(cedis);
  const r = unitsOf(rate);
  if (pesewas === null || pesewas <= 0n || !r) return null;
  const left = unitsOf(remaining);
  const shownMost = left === null ? null : pesewasOf(cediInput(remaining, rate));
  const units = left && shownMost === pesewas ? left : (pesewas * 1_000_000n * EIGHT) / r;
  if (units <= 0n) return null;
  const part = String(units % EIGHT).padStart(8, '0').replace(/0+$/, '');
  return `${units / EIGHT}${part ? `.${part}` : ''}`;
}

/** UI-side hint only. The backend re-validates the cap with exact-decimal
 * math; this guard exists to catch obvious over-cap input early, not to
 * decide money. Float comparison is acceptable because it is advisory. */
export function exceedsCapHint(amountStr, maxWithdrawal) {
  const max = Number(maxWithdrawal);
  if (!Number.isFinite(max) || max <= 0) return false;
  return Number(amountStr) > max;
}

/**
 * Deterministic identity of a withdrawal's ECONOMIC intent: which employee
 * gets advanced which exact amount. The amount is the canonical string — the
 * same intent always has the same fingerprint, so a changed amount (or a
 * different employee) is a NEW intent and mints a NEW idempotency key, never
 * a conflicting reuse of the old one.
 */
export function withdrawIntentFingerprint({ employeeId, amount } = {}) {
  return `emp:${employeeId ?? ''}::amt:${amount ?? ''}`;
}

/**
 * The idempotency key for the CURRENT withdrawal intent, if the intent is
 * still economically the same as the last attempt. Returns null when there is
 * no reusable intent (first attempt, or any economic input changed) — the
 * caller must then mint a fresh key. Keeping one key per economic intent is
 * what makes a retry after a lost response replay the committed withdrawal
 * instead of creating a second payout.
 */
export function resolveWithdrawIntentKey(intent, input) {
  if (!intent || !intent.key || !intent.fingerprint) return null;
  return intent.fingerprint === withdrawIntentFingerprint(input) ? intent.key : null;
}

/**
 * A server amount (kept in USDC) for the owner to read: its cedi value at
 * the current rate, marked "≈", or a dash without a rate (src/lib/cedi.js).
 */
function money(value, rate) {
  if (value == null || value === '') return '—';
  return fromUsdc(value, rate);
}

/**
 * Honest success text for a withdrawal response. Reports the server-computed
 * truth (gross, fee, net) instead of the typed amount, distinguishes a
 * committed withdrawal from a replayed one, and refuses to invent an outcome
 * when the envelope carries no result.
 */
export function describeWithdrawResult(res, rate = null) {
  const result = res && typeof res === 'object' ? res.result : null;
  if (!result || typeof result !== 'object') {
    return 'Server acknowledged the withdrawal but returned no outcome — check the EWA history before acting on it.';
  }
  const gross = money(result.grossAmount, rate);
  const fee = money(result.fee, rate);
  const net = money(result.netToEmployee, rate);
  if (result.replayed) {
    return `Retry confirmed — the original withdrawal was replayed, no new funds moved. Gross ${gross}, fee ${fee}, net to employee ${net}.`;
  }
  return `Withdrawal processed per the server. Gross ${gross}, fee ${fee}, net to employee ${net}.`;
}

/* ── Authoritative-resolution contract for EWA withdrawals ─────────────────
 * Derived read-only from AZM-backend services/businessOS/ewaService.js
 * (requestWithdrawal + _assertWithdrawalAuthorization) and the route's
 * wrap() error mapper. Contract facts that shape this allowlist:
 *   • wrap() maps EVERY service error to HTTP 400 { success:false, message }
 *     and DROPS the typed settlement code — the catalog is therefore
 *     message-based, pinned to the backend's exact refusal strings.
 *   • every catalog entry throws before or inside the Serializable
 *     $transaction, which rolls back the whole withdrawal — proof that
 *     nothing committed.
 *   • EWA_IDEMPOTENCY_CONFLICT is deliberately NOT in the catalog: it means
 *     this key was already used with materially different parameters — a
 *     contradictory state requiring reconciliation, not a clean refusal.
 *   • everything else (401/403/404/408/409, 5xx, missing answers, any 400
 *     message outside the catalog, e.g. an exhausted serialization-retry
 *     error) is UNRESOLVED: the identity is kept.
 */
const PRE_COMMIT_REFUSAL_PATTERNS = [
    /^EWA destination .+ has no authoritative payout path/,            // EWA_EXTERNAL_DESTINATION_UNSUPPORTED
    /^Amount must be a valid number\.$/,                              // exact-decimal parse/validation
    /^Amount supports at most 8 decimal places\.$/,
    /^Minimum withdrawal is 1 AZM\.$/,
    /^idempotencyKey must be a string of 1-140 characters\.$/,
    /^Employee not found\.$/,
    /^Business scope mismatch\.$/,                                    // _assertWithdrawalAuthorization
    /^You do not have permission to manage EWA for this employee\.$/, // _assertWithdrawalAuthorization
    /^EWA is not available for this employee\.$/,
    /^Only active employees can request EWA\.$/,
    /^Amount exceeds available EWA balance\. Max: /,                  // exact cap math
    /^Business profile not found\.$/,
    /^EWA withdrawal failed — insufficient available balance/,         // atomic claim lost the race
    /insufficient spendable balance for this EWA withdrawal/,          // EWA_INSUFFICIENT_BUSINESS_FUNDS
];
const EWA_IDEMPOTENCY_CONFLICT = /Idempotency key was already used with different parameters/;

/** TRUE only for the endpoint's DOCUMENTED pre-commit refusals: HTTP 400
 * whose message matches the catalog above (minus the idempotency conflict,
 * which stays unresolved pending reconciliation). This is the ONLY response
 * class that proves a withdrawal was refused before commit — no broader
 * status-code rule is authoritative. */
export function isDefinitiveEwaRefusal(err) {
    const sc = err && typeof err === 'object' ? err.statusCode : undefined;
    if (sc !== 400) return false;
    const msg = String((err && err.message) || '');
    if (EWA_IDEMPOTENCY_CONFLICT.test(msg)) return false;
    return PRE_COMMIT_REFUSAL_PATTERNS.some(p => p.test(msg));
}

/** Validates the authoritative success envelope BEFORE any record is
 * cleared: route shape { success:true, result:{ success:true, grossAmount,
 * fee, netToEmployee, [replayed:true] } } with finite, economically
 * consistent amounts (gross = fee + net). The fresh-commit envelope carries
 * no `replayed` field; only replays do. A resolved 2xx that fails this
 * check is NOT proof of the outcome and must be treated as unresolved. */
export function isAuthoritativeWithdrawSuccess(res) {
    const result = res && typeof res === 'object' ? res.result : null;
    if (!res || typeof res !== 'object' || res.success !== true) return false;
    if (!result || typeof result !== 'object' || result.success !== true) return false;
    if (result.replayed !== undefined && typeof result.replayed !== 'boolean') return false;
    const { grossAmount, fee, netToEmployee } = result;
    for (const v of [grossAmount, fee, netToEmployee]) {
        if (typeof v !== 'number' || !Number.isFinite(v)) return false;
    }
    if (grossAmount <= 0 || fee < 0 || netToEmployee < 0) return false;
    if (Math.abs(grossAmount - (fee + netToEmployee)) > 1e-8) return false;
    return true;
}

/**
 * A request with no HTTP answer is not a failure: the withdrawal may have
 * committed. Reusing (not clearing) the intent key after such an outcome is
 * what makes the retry safe — the backend replays the committed withdrawal
 * instead of minting a second payout. Same definition as the POS surface.
 * NOTE: the EWA surface itself must use the STRICTER isDefinitiveEwaRefusal
 * above — a bare status-code rule is not proof of a pre-commit refusal.
 */
export function isUnknownOutcome(err) {
  const sc = err && typeof err === 'object' ? err.statusCode : undefined;
  // No HTTP answer (network loss, timeout, abort) — the request may have
  // committed. UNRESOLVED.
  if (typeof sc !== 'number') return true;
  // A definitive 4xx refusal. Per the backend contract these are pre-commit
  // typed refusals (cap exceeded, 8dp contract, eligibility, 403 permission,
  // EWA_IDEMPOTENCY_CONFLICT fail-closed) — proof that nothing committed.
  if (sc >= 400 && sc < 500) return false;
  // 5xx / gateway ambiguity: a server error can occur AFTER the mutation
  // committed (e.g. a failure during post-commit work). Not proof of a
  // refusal — UNRESOLVED.
  return true;
}

/* ─── Durable unresolved-intent store ──────────────────────────────────────
 * A withdrawal attempt whose outcome is UNKNOWN (no HTTP answer) may already
 * have committed. Its idempotency key is the ONLY thing that makes a later
 * retry safe (the backend replays the committed withdrawal for the same key).
 * That identity must therefore survive modal close, component unmount and a
 * full page reload — it is persisted per employee, carrying the exact
 * economic intent (amount + fingerprint), and is cleared ONLY by an
 * authoritative resolution: the server's 2xx commit/replay, or a definitive
 * 4xx refusal that proves nothing committed. There is NO operator-
 * acknowledgment escape hatch: an unresolved intent cannot be discarded to
 * mint a fresh key — it can only be retried with the original key, or
 * escalated to manual reconciliation (support).
 * Persistence is fail-closed, not best-effort: an attempt whose identity
 * cannot be durably saved AND verified must not be sent at all.
 */
const UNRESOLVED_KEY_PREFIX = 'azm:ewa:unresolved:';

function durableStore() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch { /* storage unavailable (private mode, sandbox …) */ }
  return null;
}

/** Persist the identity of an in-flight/unknown withdrawal attempt, scoped
 * to one employee and carrying the exact economic intent. `cedis` is what the
 * operator typed, kept only to show it back to them. */
export function saveUnresolvedWithdrawIntent({ employeeId, key, amount, fingerprint, cedis } = {}) {
  const store = durableStore();
  if (!store || !employeeId || !key || !fingerprint) return null;
  try {
    store.setItem(
      UNRESOLVED_KEY_PREFIX + String(employeeId),
      JSON.stringify({ employeeId, key, amount: String(amount ?? ''), fingerprint, ...(cedis ? { cedis: String(cedis) } : {}), savedAt: new Date().toISOString() }),
    );
    return key;
  } catch { return null; }
}

/** The unresolved withdrawal identity for this employee, or null. A corrupt
 * or foreign record is discarded rather than trusted. */
export function loadUnresolvedWithdrawIntent(employeeId) {
  const store = durableStore();
  if (!store || !employeeId) return null;
  let raw = null;
  try { raw = store.getItem(UNRESOLVED_KEY_PREFIX + String(employeeId)); } catch { return null; }
  if (!raw) return null;
  try {
    const rec = JSON.parse(raw);
    if (!rec || rec.employeeId !== employeeId || !rec.key || !rec.fingerprint || !rec.amount) {
      store.removeItem(UNRESOLVED_KEY_PREFIX + String(employeeId));
      return null;
    }
    return {
      employeeId: rec.employeeId, key: rec.key, amount: String(rec.amount), fingerprint: rec.fingerprint,
      ...(isCediInput(rec.cedis) ? { cedis: String(rec.cedis) } : {}),
    };
  } catch {
    try { store.removeItem(UNRESOLVED_KEY_PREFIX + String(employeeId)); } catch { /* ignore */ }
    return null;
  }
}

/** Remove the durable record — only for an authoritative resolution
 * (server commit/replay, or a definitive 4xx refusal). */
export function clearUnresolvedWithdrawIntent(employeeId) {
  const store = durableStore();
  if (!store || !employeeId) return;
  try { store.removeItem(UNRESOLVED_KEY_PREFIX + String(employeeId)); } catch { /* ignore */ }
}

/** Fail-closed persistence gate for an attempt: persist the identity and
 * verify it reads back identically. Returns true ONLY when the attempt's
 * identity is durably saved and recoverable — a withdrawal must never leave
 * the browser without a retry-safe identity that survives reload. */
export function ensureDurableWithdrawIntent({ employeeId, key, amount, fingerprint, cedis } = {}) {
  if (saveUnresolvedWithdrawIntent({ employeeId, key, amount, fingerprint, cedis }) !== key) return false;
  const back = loadUnresolvedWithdrawIntent(employeeId);
  return !!(back && back.key === key && back.amount === String(amount) && back.fingerprint === fingerprint);
}
