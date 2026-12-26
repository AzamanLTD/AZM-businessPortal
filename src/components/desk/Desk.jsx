/**
 * The desk: the portal's frame.
 *
 *   the header      the business's mark, the sections of the category in use
 *                   (./Bars.jsx TopNav), search, alerts, the account
 *   the side        the pages of the section in use, when it has more than one
 *   the pages       the open ones as tabs, the one in use below (./Workspace.jsx)
 *   the bottom bar  the categories: Home, Operations, Money, People, Growth
 *
 * Whoever keeps the open pages at the left has them in one column there, with
 * the whole map under them as a tree (./NavTree.jsx); the three bars are then
 * not needed. On a phone it is always the bars.
 *
 * The address is the truth about where a person is: every bar reads it, and
 * every entry in a bar is a link.
 *
 * This file knows nothing about which portal it is in. What differs between
 * portals (the map, who may open what, the card behind the mark) is handed in.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronDown } from '@/components/icons';

import { barCategories, locate, sectionHref } from '@/lib/nav';
import { useTheme } from '@/lib/theme';
import { safeImageUrl } from '@/lib/safeUrl';
import { BottomBar, SideNav, TopNav } from './Bars';
import { HeaderTools, PhonePages, StripTools, pop, useDismiss } from './DeskTools';
import { AnimatePresence, m } from './motion';
import { NavTree } from './NavTree';
import { pageFor } from './pages';
import { Workspace } from './Workspace';

/** Whether the window is wide enough for a column at the left. */
function useWide() {
  const ask = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(min-width: 1024px)') : null);
  const [wide, setWide] = useState(() => ask()?.matches ?? false);
  useEffect(() => {
    const query = ask();
    if (!query) return undefined;
    const say = () => setWide(query.matches);
    say();
    query.addEventListener?.('change', say);
    return () => query.removeEventListener?.('change', say);
  }, []);
  return wide;
}

/**
 * @param {object} props
 * @param {Array<object>} props.nav       the map, already cut to what this person may see (lib/nav.js)
 * @param {(to: string) => (string|null)} [props.refusal]  why a listed page cannot be opened, or null
 * @param {(perm: string|string[]) => boolean} props.may   whether this person may read a tab's figure
 * @param {string} props.brandName
 * @param {string} props.brandShort
 * @param {string} [props.logo]
 * @param {import('react').ReactNode} [props.card]   what opens behind the mark
 * @param {import('react').ReactNode} [props.chip]   a notice beside the tools (an unverified business, say)
 * @param {object} props.user
 * @param {string} [props.role]           Owner, Staff, Admin: said in the account menu
 * @param {() => void} props.onLogout
 * @param {number} [props.alerts]         unread alerts, when known
 * @param {string} props.scope            whose desk; a new scope is a new desk
 * @param {string} [props.home]
 * @param {string[]} [props.only]         when given, the only pages that may be opened
 * @param {(location: object) => import('react').ReactNode} props.renderPage
 */
export function Desk({
  nav, refusal, may, brandName = 'Azaman', brandShort = 'AZ', logo, card, chip,
  user, role, onLogout, alerts, scope = 'none', home = '/', only, renderPage,
}) {
  const location = useLocation();
  const { comfort, setComfort } = useTheme();

  // Where the address is on the map. A page on no bar (reached by a link)
  // still belongs to a category, through the page registry.
  const here = useMemo(() => locate(nav, location.pathname), [nav, location.pathname]);
  const category = here?.category
    || nav.find((d) => d.id === pageFor(location.pathname)?.area)
    || nav[0]
    || null;
  const section = here?.section || null;
  const currentTo = here?.item.to || null;

  // Each category remembers where it was left, as tabs in an app do: going
  // back to Money opens the Money page that was last in use.
  const [lastIn, setLastIn] = useState({});
  useEffect(() => {
    if (!here || refusal?.(here.item.to)) return;
    const at = `${location.pathname}${location.search}`;
    setLastIn((was) => (was[here.category.id] === at ? was : { ...was, [here.category.id]: at }));
  }, [here, location.pathname, location.search, refusal]);

  const [stack, setStack] = useState(null);
  const onStack = useCallback((next) => setStack(next), []);
  const openKeys = useMemo(() => new Set((stack?.panes || []).map((p) => p.key)), [stack?.panes]);

  // On a phone: the page's name, while its own heading is scrolled away.
  const [passed, setPassed] = useState(/** @type {string|null} */ (null));

  const [cardOpen, setCardOpen] = useState(false);
  const brandRef = useDismiss(cardOpen, () => setCardOpen(false));
  useEffect(() => { setCardOpen(false); }, [location.pathname]);

  const wide = useWide();
  const left = wide && comfort.tabs === 'left';
  const bar = left ? [] : barCategories(nav);
  const hasSide = !left && !!section && section.items.length > 1;
  const collapsed = comfort.sidenav === 'collapsed';
  const settings = nav.find((d) => d.id === 'settings');
  const settingsTo = settings ? settings.groups.map((s) => sectionHref(s, refusal)).find(Boolean) || null : null;
  const alertsTo = currentTo === '/notifications' || nav.some((d) => d.groups.some((s) => s.items.some((i) => i.to === '/notifications' && !refusal?.(i.to))))
    ? '/notifications' : null;

  return (
    <div
      className="az-app"
      data-counter={currentTo === '/transit-counter' || undefined}
      data-side={hasSide ? (collapsed ? 'collapsed' : 'open') : undefined}
      data-bar={bar.length > 1 || undefined}
    >
      <a className="az-skip" href="#az-content">Skip to the page</a>

      <header className="az-header">
        <div className="az-header__start" ref={brandRef}>
          <button
            type="button"
            className="az-brand"
            aria-expanded={card ? cardOpen : undefined}
            aria-label={`${brandName}: business details`}
            onClick={() => { if (card) setCardOpen((v) => !v); }}
          >
            <span className="az-brand__mark">
              {safeImageUrl(logo) ? <img src={safeImageUrl(logo)} alt="" /> : brandShort}
            </span>
            <span className="az-brand__name">{brandName}</span>
            {card ? <ChevronDown className="az-brand__chev" size={16} strokeWidth={1.75} aria-hidden /> : null}
          </button>
          <AnimatePresence>
            {card && cardOpen && (
              <m.div key="card" className="az-menu az-menu--start az-menu--card" {...pop}>
                {card}
              </m.div>
            )}
          </AnimatePresence>
        </div>

        <PhonePages passed={passed} nav={nav} category={category} currentTo={currentTo} openKeys={openKeys} refusal={refusal} />
        {left ? null : <TopNav category={category} sectionId={section?.id || null} pathname={location.pathname} refusal={refusal} />}

        <div className="az-header__end">
          <HeaderTools
            chip={chip}
            alerts={alerts}
            alertsTo={alertsTo}
            settingsTo={settingsTo}
            user={user}
            role={role}
            onLogout={onLogout}
          />
        </div>
      </header>

      <div className="az-body">
        {hasSide ? (
          <SideNav
            section={section}
            currentTo={currentTo}
            refusal={refusal}
            openKeys={openKeys}
            collapsed={collapsed}
            onCollapse={() => setComfort({ sidenav: collapsed ? 'open' : 'collapsed' })}
          />
        ) : null}
        <div className="az-content" id="az-content" tabIndex={-1}>
          <Workspace
            home={home}
            only={only}
            scope={scope}
            renderPage={renderPage}
            may={may}
            onStack={onStack}
            onPassed={setPassed}
            left={left}
            tree={left ? <NavTree nav={nav} categoryId={category?.id} currentTo={currentTo} refusal={refusal} openKeys={openKeys} /> : null}
            tools={(
              <StripTools
                section={hasSide ? section : null}
                currentTo={currentTo}
                refusal={refusal}
                openKeys={openKeys}
              />
            )}
          />
        </div>
      </div>

      {bar.length > 1 ? (
        <BottomBar categories={bar} currentId={category?.id || null} lastIn={lastIn} refusal={refusal} />
      ) : null}
    </div>
  );
}
