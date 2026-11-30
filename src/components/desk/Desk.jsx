/**
 * The desk: the portal's frame.
 *
 *   the rail    the portal's own mark, the areas of work, the look
 *   the drawer  an area's pages; choosing one lays it on the desk
 *   the stack   the open pages (./Workspace.jsx)
 *   the tools   jump, alerts, the person (./DeskTools.jsx)
 *
 * There is no fixed second sidebar: an area's pages come out in a drawer and
 * go away again, so the pages themselves get the width. Anyone who wants the
 * menu to stay can pin it.
 *
 * This file knows nothing about which portal it is in. What differs between
 * portals (the menu, who may open what, the card behind the mark) is handed in.
 */
import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  Moon, Palette, Pin, PinOff, Sun, X,
} from 'lucide-react';

import { useTheme } from '@/lib/theme';
import { safeImageUrl } from '@/lib/safeUrl';
import { DeskTools } from './DeskTools';
import { useGlow } from './glow';
import { AnimatePresence, m } from './motion';
import { pageFor } from './pages';
import { Weave } from './Weave';
import { Workspace } from './Workspace';

const cx = (...names) => names.filter(Boolean).join(' ');

function MenuItem({ item, current, refusedBecause, onDesk, onChosen }) {
  const Icon = item.icon;
  const refused = !!refusedBecause;
  return (
    <Link
      to={item.to}
      aria-current={current ? 'page' : undefined}
      // A page this person is refused stays in the list, switched off, with
      // the reason: the menu never pretends a page does not exist.
      onClick={refused ? (e) => e.preventDefault() : onChosen}
      aria-disabled={refused || undefined}
      title={refused ? refusedBecause : undefined}
      className={cx('az-menu-item', current && 'is-active', refused && 'is-disabled')}
      data-glow
    >
      <span className="az-menu-item__icon"><Icon size={15} strokeWidth={2} /></span>
      <span className="az-menu-item__label">{item.label}</span>
      {item.badge != null && item.badge > 0 && <span className="az-menu-item__badge i-num">{item.badge}</span>}
      {onDesk && <span className="az-menu-item__open" title="On the desk" aria-label="On the desk" />}
    </Link>
  );
}

function AreaMenu({ domain, currentTo, refusal, openKeys, onChosen }) {
  return (
    <nav className="az-drawer__nav" aria-label={domain.label}>
      {domain.groups.map((group) => (
        <div key={group.label} className="az-drawer__group">
          {/* An area with one group named after itself needs no second heading. */}
          {(domain.groups.length > 1 || group.label !== domain.label) && (
            <div className="az-drawer__group-label">{group.label}</div>
          )}
          {group.items.map((item) => (
            <MenuItem
              key={item.to}
              item={item}
              current={item.to === currentTo}
              refusedBecause={refusal ? refusal(item.to) : null}
              onDesk={openKeys.has(item.to) && pageFor(item.to)?.key === item.to}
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
 * @param {Array<object>} props.nav       the menu, already cut to what this person may see
 *   ([{ id, label, icon, groups: [{ label, items: [{ to, label, icon, badge? }] }] }])
 * @param {(to: string) => (string|null)} [props.refusal]  why a listed page cannot be opened, or null
 * @param {(perm: string|string[]) => boolean} props.may   whether this person may read a spine's figure
 * @param {string} props.brandName
 * @param {string} props.brandShort
 * @param {string} [props.logo]
 * @param {import('react').ReactNode} [props.card]   what opens behind the mark
 * @param {import('react').ReactNode} [props.chip]   a notice beside the tools (an unverified business, say)
 * @param {object} props.user
 * @param {() => void} props.onLogout
 * @param {number} [props.alerts]         unread alerts, when known
 * @param {string} [props.alertsTo]
 * @param {string} [props.appearanceTo]
 * @param {string} [props.settingsTo]
 * @param {string} props.scope            whose desk; a new scope is a new desk
 * @param {string} [props.home]
 * @param {string[]} [props.only]         when given, the only pages that may be opened
 * @param {(location: object) => import('react').ReactNode} props.renderPage
 */
export function Desk({
  nav, refusal, may, brandName = 'Azaman', brandShort = 'AZ', logo, card, chip,
  user, onLogout, alerts, alertsTo = '/notifications', appearanceTo = '/settings/appearance', settingsTo = '/settings',
  scope = 'none', home = '/', only, renderPage,
}) {
  const location = useLocation();
  const { theme, toggle, comfort, setComfort } = useTheme();
  const pinned = comfort.menu === 'pinned';

  const here = pageFor(location.pathname);
  const hereArea = nav.find((d) => d.id === here?.area)?.id ?? nav[0]?.id ?? null;
  // The one menu entry that is "here": the longest entry the address starts
  // with, so a page inside Settings does not also light Settings above it.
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
  const [cardOpen, setCardOpen] = useState(false);
  const [phoneMenu, setPhoneMenu] = useState(false);
  const [stack, setStack] = useState(null);
  const timer = useRef(0);
  const chrome = useRef(null);
  const deskEl = useRef(null);
  useGlow(deskEl);

  const shownId = pinned ? (pinnedArea && nav.some((d) => d.id === pinnedArea) ? pinnedArea : hereArea) : drawer?.id;
  const shown = nav.find((d) => d.id === shownId) || null;
  const openKeys = useMemo(() => new Set((stack?.panes || []).map((p) => p.key)), [stack?.panes]);

  const wait = (fn, ms) => { window.clearTimeout(timer.current); timer.current = window.setTimeout(fn, ms); };
  const keep = () => window.clearTimeout(timer.current);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const pressArea = (id) => {
    keep();
    setCardOpen(false);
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
  useEffect(() => { setDrawer(null); setCardOpen(false); setPhoneMenu(false); }, [location.pathname]);

  useEffect(() => {
    if (!drawer && !cardOpen && !phoneMenu) return undefined;
    const shut = () => { setDrawer(null); setCardOpen(false); };
    const onDown = (e) => { if (chrome.current && !chrome.current.contains(e.target)) shut(); };
    const onKey = (e) => { if (e.key === 'Escape') { shut(); setPhoneMenu(false); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [drawer, cardOpen, phoneMenu]);

  const onStack = useCallback((next) => setStack(next), []);
  const hereAt = Math.max(0, nav.findIndex((d) => d.id === hereArea));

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
      <AreaMenu domain={shown} currentTo={currentTo} refusal={refusal} openKeys={openKeys} onChosen={() => { if (!pinned) setDrawer(null); }} />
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
            aria-label={`${brandName}: details`}
            aria-expanded={card ? cardOpen : undefined}
            onClick={() => { setDrawer(null); if (card) setCardOpen((v) => !v); }}
          >
            {safeImageUrl(logo) ? <img src={safeImageUrl(logo)} alt="" /> : <span>{brandShort}</span>}
          </button>

          <nav className="az-rail__areas" data-tour="rail-nav" aria-label="Areas" style={/** @type {any} */ ({ '--at': hereAt })}>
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
            <NavLink to={appearanceTo} className="az-rail__btn" aria-label="Appearance" title="Appearance">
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
          {card && cardOpen && (
            <m.div
              key="card"
              className="az-card-pop"
              initial={{ opacity: 0, y: -8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.98 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            >
              {card}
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
        onStack={onStack}
        tools={(
          <DeskTools
            chip={chip}
            alerts={alerts}
            alertsTo={alertsTo}
            appearanceTo={appearanceTo}
            settingsTo={settingsTo}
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
                    <AreaMenu domain={domain} currentTo={currentTo} refusal={refusal} openKeys={openKeys} onChosen={() => setPhoneMenu(false)} />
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
