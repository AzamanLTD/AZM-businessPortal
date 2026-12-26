/**
 * A till's categories: 'All' and each category the items are in, with how
 * many items each holds: one bar of pills that scrolls sideways, the chosen
 * one in ink with its count in a small round of its own.
 *
 * The count for 'All' is shown only once the items have arrived: a menu that
 * failed or was refused has no count, not 0.
 */

/** A category as the server names it ('FOOD_BEVERAGE') in words. */
export function categoryWords(s) {
  const words = String(s || 'Other').toLowerCase().replace(/_/g, ' ');
  if (words === 'food beverage') return 'Food and beverage';
  return words.replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * @param {object} props
 * @param {Array<[string, number|null, string?]>} props.categories  [key, how many, its name], in the order shown
 * @param {number|null} props.total                   every item, or null when not known
 * @param {string} props.value                        'ALL' or a key
 * @param {(key: string) => void} props.onChange
 * @param {string} [props.label]
 */
export default function CategoryRail({ categories, total, value, onChange, label = 'Categories' }) {
  const chip = (key, words, n) => (
    <button key={key} type="button" className="pos-cat" aria-pressed={value === key} onClick={() => onChange(key)}>
      <span>{words}</span>
      {n != null && <span className="pos-cat__n i-num">{n}</span>}
    </button>
  );
  return (
    <nav className="pos-cats" aria-label={label}>
      {chip('ALL', 'All', total)}
      {categories.map(([key, n, name]) => chip(key, name || categoryWords(key), n))}
    </nav>
  );
}
