/**
 * What a customer must or may choose with an item (its size, its extras), what
 * that costs in cedis and how many of that size are left. No screen in it.
 *
 * The rules are the server's (services/storefrontProductConfigurationService.js
 * and services/sizeStock.js): a size or type is one choice and must be made
 * unless the group says otherwise; an extras group is free to leave out unless
 * it says it is needed, and holds as many as `maxSelection`. A choice is sent as
 * `selection: { "Size": "M", "Extras": ["Egg"] }`.
 *
 * Amounts are whole pesewas. A choice whose cedi price nobody has set yet has no
 * price here (null) and cannot be sold: it is never taken from another currency.
 */

const text = (value) => String(value ?? '').trim();

function readOptions(list) {
  return (Array.isArray(list) ? list : []).map((option) => {
    const isObject = option && typeof option === 'object';
    const name = text(isObject ? option.name ?? option.label ?? option.value : option);
    return { name, extra: isObject ? extraOf(option) : 0 };
  }).filter((option) => option.name);
}

/** What a choice adds, in pesewas: its cedi figure, 0 when it changes nothing, else null (not known in cedis). */
function extraOf(option) {
  if (option.priceDeltaGhs != null) {
    const typed = text(option.priceDeltaGhs);
    return /^-?\d+(\.\d{1,2})?$/.test(typed) ? Math.round(Number(typed) * 100) : null;
  }
  return Number(option.priceDelta ?? 0) === 0 ? 0 : null;
}

const named = (groups) => groups.filter((group) => group.name && group.options.length > 0);

function variantGroups(raw) {
  if (Array.isArray(raw)) {
    const objects = raw.filter((entry) => entry && typeof entry === 'object');
    // A plain list of sizes, saved before there were groups.
    if (objects.length > 0 && objects.every((entry) => !Array.isArray(entry.options) && !Array.isArray(entry.values))) {
      return named([{ name: 'Size', needed: true, most: 1, options: readOptions(raw) }]);
    }
    return named(raw.map((group, i) => ({
      name: text(group?.name ?? group?.id ?? `Variant ${i + 1}`), needed: group?.required !== false, most: 1,
      options: readOptions(group?.options ?? group?.values),
    })));
  }
  if (!raw || typeof raw !== 'object') return [];
  return named(Object.entries(raw).map(([name, values]) => ({ name: text(name), needed: true, most: 1, options: readOptions(values) })));
}

const extraGroups = (raw) => named((Array.isArray(raw) ? raw : []).map((group, i) => ({
  name: text(group?.name ?? group?.id ?? `Options ${i + 1}`),
  needed: group?.required === true,
  most: Math.max(1, Math.floor(Number(group?.maxSelection ?? group?.max ?? 1)) || 1),
  many: true,
  options: readOptions(group?.options ?? group?.values),
})));

/** The groups of one item, sizes and types first: [{ name, needed, most, many, options: [{ name, extra }] }]. */
export const choicesOf = (product) => [...variantGroups(product?.variants), ...extraGroups(product?.modifierGroups)];

/** The names chosen in one group. */
export const chosenIn = (group, selection) => {
  const value = selection?.[group.name];
  return (Array.isArray(value) ? value : value ? [value] : []).map(text).filter(Boolean);
};

/** The first group that still needs an answer, or that no longer offers what was chosen. Null when all is well. */
export function openGroup(product, selection) {
  return choicesOf(product).find((group) => {
    const chosen = chosenIn(group, selection);
    if (group.needed && chosen.length === 0) return true;
    return chosen.length > group.most || chosen.some((name) => !group.options.some((option) => option.name === name));
  }) ?? null;
}

/** The selection as it is sent: only groups with an answer, one choice as a word, extras as a sorted list. */
export function cleanSelection(product, selection) {
  const out = {};
  for (const group of choicesOf(product)) {
    const chosen = chosenIn(group, selection);
    if (chosen.length > 0) out[group.name] = group.many ? [...new Set(chosen)].sort() : chosen[0];
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** 'Large, Egg, Extra pepper': what was chosen, as a person says it. */
export const choiceWords = (selection) => Object.values(selection || {}).flat().join(', ');

/** One line of a cart: the item and what was chosen with it. Two sizes of one shirt are two lines. */
export const lineKey = (productId, selection) => {
  const parts = Object.entries(selection || {}).sort(([a], [b]) => a.localeCompare(b)).map(([group, value]) => [group, value]);
  return parts.length > 0 ? `${productId}#${JSON.stringify(parts)}` : String(productId);
};

/** What one costs with its choices, in pesewas, from the item's own cedi price. Null when any part is not known in cedis. */
export function priceWith(product, selection, basePesewas) {
  if (!Number.isSafeInteger(basePesewas)) return null;
  let sum = basePesewas;
  for (const group of choicesOf(product)) {
    for (const name of chosenIn(group, selection)) {
      const extra = group.options.find((option) => option.name === name)?.extra;
      if (extra == null) return null;
      sum += extra;
    }
  }
  return sum > 0 ? sum : null;
}

/** The group whose stock is counted choice by choice, or null. */
export const countedGroup = (product) => (product?.sizeStock && typeof product.sizeStock.left === 'object' && product.sizeStock.left
  ? product.sizeStock.group : null);

/** How many of one choice are left, or null when it is not counted. */
export function leftOf(product, groupName, optionName) {
  if (countedGroup(product) !== groupName) return null;
  const left = product.sizeStock.left[optionName];
  return Number.isInteger(left) ? left : 0;
}

/** How many can be sold with these choices: of the size when sizes are counted, else of the item. Null is not counted. */
export function leftWith(product, selection) {
  const group = countedGroup(product);
  const size = group ? selection?.[group] : null;
  if (typeof size === 'string') return leftOf(product, group, size);
  return Number.isInteger(product?.stockQty) ? product.stockQty : null;
}

/** The item with the units of these sold lines taken off its count, and off the count of their sizes. */
export function withoutSold(product, lines) {
  const units = lines.reduce((sum, line) => sum + line.qty, 0);
  const next = Number.isInteger(product.stockQty) ? { ...product, stockQty: Math.max(0, product.stockQty - units) } : product;
  const group = countedGroup(product);
  if (!group) return next;
  const left = { ...product.sizeStock.left };
  for (const line of lines) {
    const size = line.selection?.[group];
    if (typeof size === 'string' && Number.isInteger(left[size])) left[size] = Math.max(0, left[size] - line.qty);
  }
  return { ...next, sizeStock: { ...product.sizeStock, left } };
}
