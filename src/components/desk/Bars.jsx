/**
 * The three bars of the portal, one level each (see src/lib/nav.js):
 *
 *   BottomBar  the categories: always there, five at most
 *   TopNav     the sections of the category in use, along the top
 *   SideNav    the pages of the section in use, when it has more than one
 *
 * Every entry is a link, so the address holds where a person is: Back and
 * Forward walk through it, and a place can be shared. An entry this person
 * may see but not open (an admin looking in at an owner's page) stays in its
 * bar, switched off, with the reason.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { PanelLeftClose, PanelLeftOpen } from '@/components/icons';

import { sectionHref } from '@/lib/nav';

const cx = (...names) => names.filter(Boolean).join(' ');

/**
 * aria-current for an entry: "page" when it is the page on screen, "true"
 * when the page on screen is inside it (a section of the category in use).
 */
const currentness = (isHere, isExact) => (isHere ? (isExact ? 'page' : 'true') : undefined);

/** How many things wait behind these entries: 3, or "99+". 0 when nothing does. */
export function howMany(items) {
  const sum = items.reduce((all, i) => all + (Number.parseInt(String(i.badge), 10) || 0), 0);
  return sum > 99 || items.some((i) => String(i.badge).endsWith('+')) ? `${Math.min(sum, 99)}+` : sum;
}

/** A link that may be switched off: it stays in place, says why, and goes nowhere. */
export function BarLink({
  to, refusedBecause, current, className, title, onClick, children, ...rest
}) {
  if (refusedBecause || !to) {
    return (
      <Link
        {...rest}
        to={to || '#'}
        onClick={(e) => e.preventDefault()}
        aria-disabled="true"
        title={refusedBecause || title}
        className={cx(className, 'is-disabled')}
      >
        {children}
      </Link>
    );
  }
  return (
    <Link {...rest} to={to} aria-current={current} className={className} title={title} onClick={onClick}>
      {children}
    </Link>
  );
}

/** Why a whole section cannot be opened: each of its pages is refused. */
function sectionRefusal(section, refusal) {
  if (!refusal) return null;
  const reasons = section.items.map((i) => refusal(i.to));
  return reasons.every(Boolean) ? reasons[0] : null;
}

/**
 * The sections of one category: a segmented control whose ink pill slides to
 * the section in use.
 *
 * @param {object} props
 * @param {any} props.category       the category in use, resolved (lib/nav.js)
 * @param {string|null} props.sectionId
 * @param {string} props.pathname
 * @param {(to: string) => (string|null)} [props.refusal]
 */
export function TopNav({ category, sectionId, pathname, refusal }) {
  const track = useRef(null);
  const [pill, setPill] = useState(null);

  // Where the pill sits: measured, so it fits each label exactly. Measured
  // again when the track changes size (fonts arriving, the window resizing).
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return undefined;
    const measure = () => {
      const on = el.querySelector('[data-on="true"]');
      if (!on) { setPill(null); return; }
      setPill((was) => {
        const next = { x: on.offsetLeft, w: on.offsetWidth, of: category?.id };
        if (was && was.x === next.x && was.w === next.w && was.of === next.of) return was;
        // The pill slides between sections of one category; a new category's
        // bar starts with it already in place.
        return { ...next, moved: !!was && was.of === next.of };
      });
      // Keep the section in use in view when the bar scrolls (a narrow window).
      if (typeof on.scrollIntoView === 'function' && el.scrollWidth > el.clientWidth) {
        on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [category?.id, sectionId]);

  if (!category) return null;
  return (
    <nav className="az-topnav" aria-label={`${category.label} sections`} data-testid="top-nav">
      <div className="az-topnav__track" ref={track}>
        {pill && (
          <span
            className="az-topnav__pill"
            data-moved={pill.moved || undefined}
            aria-hidden
            style={/** @type {any} */ ({ '--x': `${pill.x}px`, '--w': `${pill.w}px` })}
          />
        )}
        {category.groups.map((section) => {
          const on = section.id === sectionId;
          const to = sectionHref(section, refusal);
          // Only a section that names what waits (lib/nav.js) says so here.
          const waiting = section.waitingNoun ? section.items.reduce((n, i) => n + (i.badge > 0 ? i.badge : 0), 0) : 0;
          return (
            <BarLink
              key={section.id}
              to={to}
              refusedBecause={sectionRefusal(section, refusal)}
              current={currentness(on, section.items.length === 1 && pathname === section.items[0].to)}
              className="az-topnav__link"
              data-on={on ? 'true' : undefined}
            >
              {section.label}
              {waiting > 0 ? (
                <>
                  <span className="az-topnav__count i-num" aria-hidden>{waiting > 99 ? '99+' : waiting}</span>
                  <span className="sr-only">, {waiting} {section.waitingNoun}</span>
                </>
              ) : null}
            </BarLink>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * The pages of one section, down the side.
 *
 * @param {object} props
 * @param {any} props.section
 * @param {string|null} props.currentTo   the page on screen, as its bar address
 * @param {(to: string) => (string|null)} [props.refusal]
 * @param {Set<string>} [props.openKeys]  pages lying on the desk
 * @param {boolean} [props.collapsed]
 * @param {() => void} [props.onCollapse]
 * @param {() => void} [props.onChosen]   a page was chosen (closes a sheet on a small screen)
 * @param {boolean} [props.inSheet]       drawn inside the small-screen sheet, not as the column
 */
export function SideNav({
  section, currentTo, refusal, openKeys, collapsed = false, onCollapse, onChosen, inSheet = false,
}) {
  // On a sub-page (/orders/42) the bar's page is where you are, not the page itself.
  const { pathname } = useLocation();
  if (!section) return null;
  return (
    <nav
      className={cx('az-sidenav', inSheet && 'az-sidenav--sheet')}
      aria-label={section.label}
      data-collapsed={collapsed || undefined}
      data-testid={inSheet ? 'side-nav-sheet' : 'side-nav'}
    >
      <p className="az-sidenav__title">{section.label}</p>
      <ul className="az-sidenav__list">
        {section.items.map((item) => {
          const Icon = item.icon;
          const on = item.to === currentTo;
          return (
            <li key={item.to}>
              <BarLink
                to={item.to}
                refusedBecause={refusal ? refusal(item.to) : null}
                current={currentness(on, pathname === item.to)}
                className="az-sidenav__link"
                data-on={on || undefined}
                title={collapsed ? item.label : undefined}
                onClick={onChosen}
              >
                <span className="az-sidenav__icon"><Icon size={17} strokeWidth={1.75} /></span>
                <span className="az-sidenav__label">{item.label}</span>
                {item.badge != null && item.badge > 0 ? <span className="az-sidenav__count i-num">{item.badge}</span> : null}
                {openKeys?.has(item.to) && !on ? <span className="az-sidenav__open" title="Open on the desk" aria-label="Open on the desk" /> : null}
              </BarLink>
            </li>
          );
        })}
      </ul>
      {onCollapse && !inSheet ? (
        <button
          type="button"
          className="az-sidenav__collapse"
          onClick={onCollapse}
          aria-label={collapsed ? 'Show page names' : 'Hide page names'}
          aria-expanded={!collapsed}
        >
          {collapsed ? <PanelLeftOpen size={17} strokeWidth={1.75} /> : <PanelLeftClose size={17} strokeWidth={1.75} />}
          <span className="az-sidenav__label">Hide page names</span>
        </button>
      ) : null}
    </nav>
  );
}

/**
 * The categories, along the bottom.
 *
 * @param {object} props
 * @param {Array<any>} props.categories
 * @param {string|null} props.currentId
 * @param {Record<string, string>} props.lastIn   where each category was left, to go back there
 * @param {(to: string) => (string|null)} [props.refusal]
 */
export function BottomBar({ categories, currentId, lastIn, refusal }) {
  return (
    <nav className="az-bar" aria-label="Main" data-testid="bottom-bar" data-tour="main-nav">
      <ul className="az-bar__list">
        {categories.map((category) => {
          const Icon = category.icon;
          const on = category.id === currentId;
          const first = category.groups.map((s) => sectionHref(s, refusal)).find(Boolean) || null;
          const waiting = howMany(category.groups.flatMap((s) => s.items).filter((i) => i.badge > 0));
          return (
            <li key={category.id} data-area={category.id}>
              {/* Another category opens where it was left; the one in use
                  goes back to its first section, as a tab bar does. */}
              <BarLink
                to={(on ? null : lastIn[category.id]) || first}
                refusedBecause={first ? null : sectionRefusal({ items: category.groups.flatMap((s) => s.items) }, refusal)}
                current={on ? 'true' : undefined}
                className="az-bar__link"
                data-on={on || undefined}
              >
                <span className="az-bar__icon">
                  <Icon size={20} strokeWidth={1.75} />
                  {waiting ? <span className="az-bar__count i-num" aria-hidden>{waiting}</span> : null}
                </span>
                <span className="az-bar__label">{category.label}</span>
                {waiting ? <span className="sr-only">, new items waiting</span> : null}
              </BarLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
