import { serialLines, serialProblem } from '@/components/commerce/receiptSerials';

// Only the staff catalogue can identify a serialized product. Never infer a
// serial from a barcode, a choice or the number of units left on a shelf.
export function serialPlan(cart, products, ready) {
  const byId = new Map(products.map(product => [product.id, product]));
  const lines = [];
  let count = 0;
  for (const [index, line] of cart.entries()) {
    const product = byId.get(line.id);
    if (ready === true && typeof product?.serialRequired !== 'boolean') {
      return { lines: [], problem: 'Refresh the till to check which items require serial numbers.' };
    }
    if (!product?.serialRequired && !line.serialRequired) continue;
    if (ready !== true || product?.serialSaleReady !== true || product.serialRequired !== true) {
      return { lines: [], problem: 'Serial numbers cannot be checked right now. Refresh the till before selling these items.' };
    }
    if (product.countedGroup || product.sizeStock?.group) {
      return { lines: [], problem: 'Have the manager check the serials and sizes for this item.' };
    }
    count += line.qty;
    if (line.qty > 50 || count > 100) {
      return { lines: [], problem: 'Sell up to 50 numbered units per item and 100 per sale.' };
    }
    lines.push({ index, key: line.key ?? line.id, name: line.name, choices: line.choices, qty: line.qty });
  }
  return { lines, count };
}

export function checkSerials(plan, drafts) {
  if (plan.problem) return { problem: plan.problem };
  const seen = new Set();
  const sets = [];
  for (const line of plan.lines) {
    const serialNumbers = serialLines(drafts[line.index]);
    const problem = serialProblem(serialNumbers, line.qty);
    if (problem) return { problem: line.name + ' — ' + problem };
    for (const serial of serialNumbers) {
      const key = serial.toUpperCase();
      if (seen.has(key)) return { problem: 'The same serial appears on two items. Check both units.' };
      seen.add(key);
    }
    sets.push({ index: line.index, key: line.key, serialNumbers });
  }
  return { sets };
}

// Ignore letter case and entry order, but keep the exact item association.
// This value lives only in the active cashier's retry ref.
export function serialIntent(sets) {
  if (!sets?.length) return null;
  return JSON.stringify(sets.map(({ key, serialNumbers }) =>
    [key, serialNumbers.map(number => number.toUpperCase()).sort()])
    .sort(([a], [b]) => String(a).localeCompare(String(b))));
}
