// The rules behind merchant-cedi-guard.test.js, kept apart so they can be
// run by hand (node) as well as by the test.
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = 'blocked on schema: the server field stores USDC and has no cedi column yet, and a USDC-storing input is never relabelled as cedis';

/**
 * Lines allowed to keep text the rules would catch, each with why. Every
 * entry is an INPUT (its label, hint or check) whose server field stores
 * USDC: the owner's rule is never to fake a cedi input that stores USDC, so
 * these stay until the schema gives them cedi columns. Figures they produce
 * are still shown in cedis. Keep this short.
 *
 * { file, line: a piece of the line, why }
 */
export const ALLOW = [
  { file: 'pages/Finance.jsx', line: 'label="Amount (USDC)"', why: `recurring expense amount: RecurringExpenseTemplate.amount, ${SCHEMA}` },

  { file: 'components/commerce/ProductEditor.jsx', line: 'label="Price (USDC)"', why: `BusinessProduct.priceUsdc is required; the cedi price (priceGhs) is set separately. ${SCHEMA}` },
  { file: 'components/commerce/ProductOptionRows.jsx', line: 'added to the base price, in USDC', why: `variant price changes are stored against priceUsdc. ${SCHEMA}` },
  { file: 'components/commerce/ProductBulkPriceDialog.jsx', line: "'no USDC price'", why: `the bulk change moves priceUsdc only. ${SCHEMA}` },
  { file: 'components/commerce/ProductBulkPriceDialog.jsx', line: 'Moves the USDC price of every item', why: `the bulk change moves priceUsdc only. ${SCHEMA}` },
  { file: 'lib/productsModel.js', line: 'The price in USDC must be more than 0', why: `check on the priceUsdc input. ${SCHEMA}` },

  { file: 'components/commerce/RetailProductTable.jsx', line: 'in USDC.', why: `BusinessProduct.costPrice. ${SCHEMA}` },
  { file: 'components/commerce/RetailProductTable.jsx', line: 'label="Cost price (USDC)"', why: `BusinessProduct.costPrice. ${SCHEMA}` },
  { file: 'components/commerce/RetailPurchaseOrders.jsx', line: '(cost in USDC)', why: `PurchaseOrderItem.unitCost. ${SCHEMA}` },

  { file: 'components/transit/TripSeatMap.jsx', line: 'at most 10,000 USDC', why: `per-tier fares are stored as USDC. ${SCHEMA}` },
  { file: 'components/transit/TripSeatMap.jsx', line: 'fare (USDC)', why: `per-tier fares are stored as USDC. ${SCHEMA}` },
  { file: 'pages/TransitTrips.jsx', line: 'more than 0 USDC', why: `TransitTrip.fareUsdc / TransitRouteTemplate.typicalFareUsdc. ${SCHEMA}` },
  { file: 'pages/TransitTrips.jsx', line: 'label="Fare (USDC)"', why: `TransitTrip.fareUsdc / TransitRouteTemplate.typicalFareUsdc. ${SCHEMA}` },
  { file: 'pages/TransitCargo.jsx', line: 'an amount in USDC', why: `TransitCargo.priceUsdc. ${SCHEMA}` },
  { file: 'pages/TransitCargo.jsx', line: 'label="Price (USDC)"', why: `TransitCargo.priceUsdc. ${SCHEMA}` },
  { file: 'pages/TransitManifests.jsx', line: 'an amount in USDC', why: `TransitCargo.priceUsdc. ${SCHEMA}` },
  { file: 'pages/TransitManifests.jsx', line: 'label="Price (USDC)"', why: `TransitCargo.priceUsdc. ${SCHEMA}` },
  { file: 'pages/TransitFleet.jsx', line: 'an amount in USDC', why: `VehicleMaintenance.cost (costGhs exists but no route writes it). ${SCHEMA}` },
  { file: 'pages/TransitFleet.jsx', line: 'label="Cost (USDC, optional)"', why: `VehicleMaintenance.cost (costGhs exists but no route writes it). ${SCHEMA}` },

  { file: 'pages/Marketing.jsx', line: "'Fixed amount off (USDC)'", why: `BusinessPromotion.discountValue. ${SCHEMA}` },
  { file: 'pages/Marketing.jsx', line: "'Amount off (USDC)'", why: `BusinessPromotion.discountValue. ${SCHEMA}` },
  { file: 'pages/Marketing.jsx', line: 'label="Minimum spend (USDC)"', why: `BusinessPromotion.minSpendUsdc. ${SCHEMA}` },

  { file: 'pages/employees/Employees.jsx', line: '(USDC)', why: `BusinessEmployee.salaryAmount / hourlyRate. ${SCHEMA}` },
  { file: 'pages/employees/Payroll.jsx', line: 'Enter an exact amount in USDC', why: `early wage access withdrawal amount is USDC. ${SCHEMA}` },
  { file: 'pages/employees/Payroll.jsx', line: 'USDC is still unresolved', why: `repeats the USDC amount typed into the withdrawal input. ${SCHEMA}` },
  { file: 'pages/employees/Payroll.jsx', line: 'USDC may have gone through', why: `repeats the USDC amount typed into the withdrawal input. ${SCHEMA}` },
  { file: 'pages/employees/Payroll.jsx', line: 'hint={`USDC, up to 8 decimal places', why: `early wage access withdrawal amount is USDC. ${SCHEMA}` },
];

/** Every shipped source file under `dir` (tests left out). */
export function sourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'test' || entry.name === '__tests__') continue;
      sourceFiles(full, out);
    } else if (/\.(jsx?|tsx?)$/.test(entry.name) && !/\.(test|spec|cases)\.[jt]sx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** The source with its comments blanked out (strings and template literals kept). */
export function stripComments(source) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\') { out += next ?? ''; i += 2; continue; }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end < 0 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }
    if (ch === '/' && next === '/' && source[i - 1] !== ':') {
      const end = source.indexOf('\n', i);
      i = end < 0 ? source.length : end;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') quote = ch;
    out += ch;
    i += 1;
  }
  return out;
}

// "USDC" as code: a quoted value, a property, an object key, an identifier part, or the rate pair.
const USDC_AS_CODE = [
  /(['"`])USDC\1/g,
  /\.USDC\b/g,
  /\bUSDC\s*:/g,
  /[{,]\s*USDC\s*(?=[,}])/g,
  /(['"`])USDC\/GHS\1/g,
  /\w+USDC\w*|USDC_\w+/g,
];
// A dollar money format. (`${…}` is a template literal, not a dollar.)
const DOLLAR = [
  { re: /\$\$\{/, what: 'a `$${…}` amount' },
  { re: /(['"`])\$\1/, what: "a '$' sign" },
  { re: /(['"`>\s(])\$\d+(?:[.,]\d+)?(?!['"`\d])/, what: 'a "$12" amount' },
];
// In JSX, text like <b>${total}</b> renders a dollar sign.
const JSX_DOLLAR = { re: />\s*\$\{[^}]*\}\s*</, what: 'a JSX "$" before a figure' };

/** What on each line would show a merchant USDC or dollars. `jsx`: the file is JSX. */
export function findings(source, { jsx = false } = {}) {
  const found = [];
  const rules = jsx ? [...DOLLAR, JSX_DOLLAR] : DOLLAR;
  stripComments(source).split('\n').forEach((line, n) => {
    let rest = line;
    for (const re of USDC_AS_CODE) rest = rest.replace(re, '');
    if (/USDC/.test(rest)) found.push({ line: n + 1, what: 'the word USDC', text: line.trim() });
    for (const { re, what } of rules) {
      // Inside a template literal (an HTML string), `${…}` is interpolation.
      if (re === JSX_DOLLAR.re && line.includes('`')) continue;
      if (re.test(line)) found.push({ line: n + 1, what, text: line.trim() });
    }
  });
  return found;
}

/** The findings in one file that no allowlist entry covers. */
export function fileFindings(rel, source) {
  const allowed = ALLOW.filter((a) => a.file === rel);
  return findings(source, { jsx: rel.endsWith('.jsx') || rel.endsWith('.tsx') })
    .filter((f) => !allowed.some((a) => f.text.includes(a.line)));
}
