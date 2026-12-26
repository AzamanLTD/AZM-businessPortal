/**
 * The whole map of the portal as a tree: each category, a thin line down from
 * it, and a branch to every section and page under it.
 *
 * It stands in the left column when a person keeps their open pages there
 * (Appearance, "Open pages"), and behind the title on a phone. The category
 * in use is unfolded; the others unfold when pressed and stay as they were
 * left. The branch that leads to the page on screen is drawn darker.
 */
import { useEffect, useState } from 'react';
import { ChevronDown } from '@/components/icons';

import { BarLink, howMany } from './Bars';

/** A badge is something waiting: a count above 0, or "50+". */
const waits = (/** @type {unknown} */ badge) => (typeof badge === 'number' ? badge > 0 : typeof badge === 'string' && badge !== '');

/**
 * @param {object} props
 * @param {any[]} props.nav                the map, resolved (lib/nav.js)
 * @param {string|null} [props.categoryId]  the category in use
 * @param {string|null} props.currentTo     the page on screen, as its bar address
 * @param {(to: string) => (string|null)} [props.refusal]
 * @param {Set<string>} [props.openKeys]    pages open as tabs
 * @param {() => void} [props.onChosen]     a page was chosen (closes the sheet on a phone)
 */
export function NavTree({ nav, categoryId, currentTo, refusal, openKeys, onChosen }) {
  const [unfolded, setUnfolded] = useState(() => new Set(categoryId ? [categoryId] : []));
  useEffect(() => {
    if (categoryId) setUnfolded((was) => (was.has(categoryId) ? was : new Set(was).add(categoryId)));
  }, [categoryId]);
  const toggle = (id) => setUnfolded((was) => {
    const next = new Set(was);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const pageRow = (item) => {
    const Icon = item.icon;
    const on = item.to === currentTo;
    const refused = refusal ? refusal(item.to) : null;
    return (
      <li key={item.to} className="az-tree__row" data-on={on || undefined}>
        <BarLink
          to={item.to}
          refusedBecause={refused}
          current={on ? 'page' : undefined}
          className="az-tree__link"
          data-on={on || undefined}
          onClick={onChosen}
        >
          <Icon size={16} strokeWidth={1.75} aria-hidden />
          <span className="az-tree__label">{item.label}</span>
          {!refused && waits(item.badge) ? <span className="az-tree__count i-num">{item.badge}</span> : null}
          {openKeys?.has(item.to) && !on ? <span className="az-tree__open">Open</span> : null}
        </BarLink>
      </li>
    );
  };

  return (
    <nav className="az-tree" aria-label="All pages" data-testid="nav-tree">
      <ul className="az-tree__roots">
        {nav.map((category) => {
          const Icon = category.icon;
          const open = unfolded.has(category.id);
          const waiting = howMany(category.groups.flatMap((s) => s.items).filter((i) => waits(i.badge) && !refusal?.(i.to)));
          return (
            <li key={category.id}>
              <button
                type="button"
                className="az-tree__root"
                aria-expanded={open}
                data-on={category.id === categoryId || undefined}
                onClick={() => toggle(category.id)}
              >
                <Icon size={18} strokeWidth={1.75} aria-hidden />
                <span className="az-tree__label">{category.label}</span>
                {waiting && !open ? <><span className="az-tree__count i-num" aria-hidden>{waiting}</span><span className="sr-only">, items waiting</span></> : null}
                <ChevronDown className="az-tree__chev" size={15} strokeWidth={1.75} aria-hidden />
              </button>
              {open ? (
                <ul className="az-tree__branch">
                  {category.groups.map((section) => (section.items.length === 1
                    ? pageRow({ ...section.items[0], label: section.label })
                    : (
                      <li key={section.id} className="az-tree__row" data-on={section.items.some((i) => i.to === currentTo) || undefined}>
                        <span className="az-tree__section">{section.label}</span>
                        <ul className="az-tree__branch">{section.items.map(pageRow)}</ul>
                      </li>
                    )))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
