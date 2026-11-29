/**
 * The desk: the portal's frame.
 *
 *   the rail    the business's own mark, the six areas of work, the look
 *   the drawer  an area's pages; choosing one lays it on the desk
 *   the stack   the open pages (./Workspace.jsx)
 *   the tools   jump, alerts, the person (./DeskTools.jsx)
 *
 * There is no fixed second sidebar: an area's pages come out in a drawer and
 * go away again, so the pages themselves get the width. Anyone who wants the
 * menu to stay can pin it.
 */
import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { AnimatePresence, m } from 'motion/react';
import {
  Moon, Palette, Pin, PinOff, Sun, X,
} from 'lucide-react';

import { resolveNav } from '@/lib/nav';
import { adminContractFor, adminRouteRenderable } from '@/lib/adminContract';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { BusinessCard } from './BusinessCard';
import { DeskTools } from './DeskTools';
import { useGlow } from './glow';
import { pageFor } from './pages';
import { Weave } from './Weave';
import { Workspace } from './Workspace';

/** Why a page is shown but cannot be opened by an admin looking in. */
export function adminRefusal(to) {
  const { level } = adminContractFor(to);
  if (level === 'unverified') return 'Not yet certified for cross-business viewing (admin view fails closed for unverified routes).';
  if (level === 'mock-only') return 'Preview only — this surface has no live backend yet.';
  return 'Not available in admin view — the server only authorizes the business owner for this surface.';
}

function MenuItem({ item, current, refused, onDesk, onChosen }) {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      aria-current={current ? 'page' : undefined}
      // An admin looking in sees every page the business has; the ones the
      // server would refuse stay in the list, switched off, with the reason.
      onClick={refused ? (e) => e.preventDefault() : onChosen}
      aria-disabled={refused || undefined}
      title={refused ? adminRefusal(item.to) : undefined}
      className={cn('az-menu-item', current && 'is-active', refused && 'is-disabled')}
      data-glow
    >
      <span className="az-menu-item__icon"><Icon size={15} strokeWidth={2} /></span>
      <span className="az-menu-item__label">{item.label}</span>
      {item.badge != null && item.badge > 0 && <span className="az-menu-item__badge i-num">{item.badge}</span>}
      {onDesk && <span className="az-menu-item__open" title="On the desk" aria-label="On the desk" />}
    </Link>
  );
}

function AreaMenu({ domain, currentTo, isRefused, openKeys, onChosen }) {
  return (
    <nav className="az-drawer__nav" aria-label={domain.label}>
      {domain.groups.map((group) => (
        <div key={group.label} className="az-drawer__group">
          <div className="az-drawer__group-label">{group.label}</div>
          {group.items.map((item) => (
            <MenuItem
              key={item.to}
              item={item}
              current={item.to === currentTo}
              refused={isRefused(item.to)}
              onDesk={openKeys.has(pageFor(item.to)?.key) && pageFor(item.to)?.key === item.to}
              onChosen={onChosen}
            />
          ))}
        </div>
      ))}
    </nav>
  );
}

/**
 * @param {object} props
 * @param {object} props.navProps      who is looking and what they may open (see src/lib/nav.js)
 * @param {string} props.brandName
 * @param {string} props.brandShort
 * @param {object} props.user
 * @param {() => void} props.onLogout
 * @param {string} props.scope         whose desk (a business); a new scope is a new desk
 * @param {string} [props.home]
 * @param {string[]} [props.only]      when given, the only pages that may be opened
 * @param {(location: object) => import('react').ReactNode} props.renderPage
 */
export function Desk({
  navProps, brandName = 'Azaman', brandShort = 'AZ', user, onLogout, scope = 'none', home = '/', only, renderPage,
}) {
  const nav = useMemo(() => resolveNav(navProps), [navProps]);
  const location = useLocation();
  const { theme, toggle, comfort, setComfort } = useTheme();
  const pinned = comfort.menu === 'pinned';

  const here = pageFor(location.pathname);
  const hereArea = nav.find((d) => d.id === here?.area)?.id ?? nav[0]?.id ?? null;
  // The one menu entry that is "here": the longest entry the address starts
  // with, so Appearance does not also light Profile and brand above it.
  const currentTo = useMemo(() => {
    const path = location.pathname;
    let best = null;
    nav.forEach((d) => d.groups.forEach((g) => g.items.forEach((i) => {
      const within = path === i.to || (i.to !== '/' && path.startsWith(`${i.to}/`));
      if (within && (!best || i.to.length > best.length)) best = i.to;
    })));
    return best;
  }, [nav, location.pathname]);

  // The drawer: which area is out, and whether a press or the mouse brought it.
  const [drawer, setDrawer] = useState(null); // { id, by: 'press' | 'mouse' }
  const [pinnedArea, setPinnedArea] = useState(null);
  const [card, setCard] = useState(false);
  const [phoneMenu, setPhoneMenu] = useState(false);
  const [stack, setStack] = useState(null);
  const timer = useRef(0);
  const chrome = useRef(null);
  const deskEl = useRef(null);
  useGlow(deskEl);

  const shownId = pinned ? (pinnedArea && nav.some((d) => d.id === pinnedArea) ? pinnedArea : hereArea) : drawer?.id;
  const shown = nav.find((d) => d.id === shownId) || null;
  const openKeys = useMemo(() => new Set((stack?.panes || []).map((p) => p.key)), [stack?.panes]);

  const isRefused = useCallback(
    (to) => !!navProps.isAdminView && !adminRouteRenderable(adminContractFor(to)),
    [navProps.isAdminView],
  );
  const may = useCallback(
    (perm) => !navProps.isAdminView && (!!navProps.isOwner || !!navProps.hasPermission?.(perm)),
    [navProps.isAdminView, navProps.isOwner, navProps.hasPermission],
  );

  const wait = (fn, ms) => { window.clearTimeout(timer.current); timer.current = window.setTimeout(fn, ms); };
  const keep = () => window.clearTimeout(timer.current);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const pressArea = (id) => {
    keep();
    setCard(false);
    if (pinned) { setPinnedArea(id); return; }
    // A press on the area the mouse already brought out keeps it; a second press puts it away.
    setDrawer((d) => (d?.id === id && d.by === 'press' ? null : { id, by: 'press' }));
  };
  const mouseOnArea = (e, id) => {
    if (pinned || e.pointerType !== 'mouse') return;
    wait(() => setDrawer((d) => (d?.id === id ? d : { id, by: d?.by === 'press' ? 'press' : 'mouse' })), drawer ? 70 : 170);
  };
  const mouseLeft = (e) => {
    if (pinned || e.pointerType !== 'mouse') return;
    wait(() => setDrawer((d) => (d?.by === 'mouse' ? null : d)), 300);
  };

  // A page was chosen, or the address changed some other way: the drawer has done its work.
  useEffect(() => { setDrawer(null); setCard(false); setPhoneMenu(false); }, [location.pathname]);

  useEffect(() => {
    if (!drawer && !card) return undefined;
    const onDown = (e) => { if (chrome.current && !chrome.current.contains(e.target)) { setDrawer(null); setCard(false); } };
    const onKey = (e) => { if (e.key === 'Escape') { setDrawer(null); setCard(false); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [drawer, card]);

  const hereAt = Math.max(0, nav.findIndex((d) => d.id === hereArea));
  const logo = navProps.bizProfile?.logoUrl;

  const drawerBody = shown && (
    <>
      <header className="az-drawer__head">
        <div style={{ minWidth: 0 }}>
          <p className="az-drawer__eyebrow">{brandName}</p>
          <h2 className="az-drawer__title">{shown.label}</h2>
        </div>
        <button
          type="button"
          className="az-icon-btn"
          aria-label={pinned ? 'Unpin the menu' : 'Keep the menu open'}
          title={pinned ? 'Unpin the menu' : 'Keep the menu open'}
          onClick={() => { setPinnedArea(shown.id); setDrawer(null); setComfort({ menu: pinned ? 'drawer' : 'pinned' }); }}
        >
          {pinned ? <PinOff size={15} /> : <Pin size={15} />}
        </button>
      </header>
      <AreaMenu domain={shown} currentTo={currentTo} isRefused={isRefused} openKeys={openKeys} onChosen={() => { if (!pinned) setDrawer(null); }} />
      <footer className="az-drawer__foot">
        <span>Jump to any page</span>
        <span><kbd className="i-kbd">Ctrl</kbd> <kbd className="i-kbd">K</kbd></span>
      </footer>
    </>
  );

  return (
    <div className="az-desk" ref={deskEl} data-menu={pinned ? 'pinned' : 'drawer'}>
      <div className="az-desk__backdrop" aria-hidden><i /><i /><i /></div>

      <div className="az-chrome" ref={chrome}>
        <aside className="az-rail" data-glow onPointerLeave={mouseLeft}>
          <button
            type="button"
            className="az-seal"
            aria-label={`${brandName}: business details`}
            aria-expanded={card}
            onClick={() => { setDrawer(null); setCard((v) => !v); }}
          >
            {logo ? <img src={logo} alt="" /> : <span>{brandShort}</span>}
          </button>

          <nav className="az-rail__areas" data-tour="rail-nav" aria-label="Areas" style={{ '--at': hereAt }}>
            {nav.length > 0 && <span className="az-rail__bead" aria-hidden />}
            {nav.map((domain) => {
              const Icon = domain.icon;
              const waiting = domain.groups.some((g) => g.items.some((i) => i.badge > 0));
              return (
                <button
                  key={domain.id}
                  type="button"
                  className="az-area"
                  data-here={domain.id === hereArea || undefined}
                  data-out={domain.id === shownId || undefined}
                  aria-label={domain.label}
                  aria-expanded={domain.id === shownId}
                  onClick={() => pressArea(domain.id)}
                  onPointerEnter={(e) => mouseOnArea(e, domain.id)}
                >
                  <span className="az-area__icon"><Icon size={18} strokeWidth={1.9} /></span>
                  <span className="az-area__label">{domain.label}</span>
                  {waiting && <span className="az-area__dot" aria-hidden />}
                </button>
              );
            })}
          </nav>

          <div className="az-rail__foot">
            <NavLink to="/settings/appearance" className="az-rail__btn" aria-label="Appearance" title="Appearance">
              <Palette size={17} strokeWidth={1.9} />
            </NavLink>
            <button type="button" className="az-rail__btn" onClick={toggle} aria-label="Toggle theme" title={theme === 'dark' ? 'Light' : 'Dark'}>
              {theme === 'dark' ? <Sun size={17} strokeWidth={1.9} /> : <Moon size={17} strokeWidth={1.9} />}
            </button>
          </div>
          <Weave seed={scope} className="az-rail__weave" />
        </aside>

        {pinned ? (
          shown && <div className="az-drawer" data-pinned>{drawerBody}</div>
        ) : (
          <AnimatePresence>
            {shown && (
              <m.div
                key="drawer"
                className="az-drawer"
                onPointerEnter={keep}
                onPointerLeave={mouseLeft}
                initial={{ opacity: 0, x: -14 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              >
                {drawerBody}
              </m.div>
            )}
          </AnimatePresence>
        )}

        <AnimatePresence>
          {card && (
            <m.div
              key="card"
              className="az-card-pop"
              initial={{ opacity: 0, y: -8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.98 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            >
              <BusinessCard navProps={navProps} brandName={brandName} brandShort={brandShort} />
            </m.div>
          )}
        </AnimatePresence>
      </div>

      <Workspace
        home={home}
        only={only}
        scope={scope}
        renderPage={renderPage}
        may={may}
        onStack={setStack}
        tools={(
          <DeskTools
            bizProfile={navProps.bizProfile}
            notifCount={navProps.counts?.notifications}
            user={user}
            onLogout={onLogout}
            stack={stack}
            onMenu={() => setPhoneMenu(true)}
          />
        )}
      />

      {/* On a phone the rail is gone: the whole menu comes up as one sheet. */}
      <AnimatePresence>
        {phoneMenu && (
          <>
            <m.div
              key="scrim"
              className="az-scrim"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setPhoneMenu(false)}
            />
            <m.aside
              key="menu"
              className="az-phone-menu i-drawer"
              aria-label="Menu"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
            >
              <header className="az-drawer__head">
                <div style={{ minWidth: 0 }}>
                  <p className="az-drawer__eyebrow">Menu</p>
                  <h2 className="az-drawer__title">{brandName}</h2>
                </div>
                <button type="button" className="az-icon-btn" aria-label="Close the menu" onClick={() => setPhoneMenu(false)}>
                  <X size={16} />
                </button>
              </header>
              <div className="az-phone-menu__scroll">
                {nav.map((domain) => (
                  <section key={domain.id}>
                    <h3 className="az-phone-menu__area">{domain.label}</h3>
                    <AreaMenu domain={domain} currentTo={currentTo} isRefused={isRefused} openKeys={openKeys} onChosen={() => setPhoneMenu(false)} />
                  </section>
                ))}
              </div>
            </m.aside>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
