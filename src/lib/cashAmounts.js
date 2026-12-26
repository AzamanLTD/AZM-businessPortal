/**
 * Quick amounts for the cash field: the exact sum, then the next round sums
 * a customer usually hands over (the next 5, 10, 50 and 100 cedis above it),
 * each sum once, at most four in all, in pesewas.
 */
export function cashSuggestions(due) {
  if (!Number.isInteger(due) || due <= 0) return [];
  const out = [due];
  for (const step of [500, 1000, 5000, 10000]) {
    const next = Math.ceil(due / step) * step;
    const above = next === due ? next + step : next;
    if (!out.includes(above)) out.push(above);
  }
  return out.slice(0, 4);
}
