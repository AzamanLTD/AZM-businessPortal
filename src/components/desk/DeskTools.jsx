/**
 * What sits at the top right of the desk: jump, alerts, the person. On a
 * phone, also the menu and the list of open sheets (there are no spines there).
 */
import { useEffect, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  Bell, Layers, LogOut, Menu, Palette, Search, Settings, X,
} from 'lucide-react';

import { useCommandPalette } from '@/lib/command';
import { MODES } from '@/lib/look/looks';
import { useTheme } from '@/lib/theme';
import { AnimatePresence, m } from './motion';
import { pageByKey } from './pages';

const pop = {
  initial: { opacity: 0, y: -6, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -4, scale: 0.98 },
  transition: { duration: 0.16, ease: [0.16, 1, 0.3, 1] },
};

/** Closes a popover on a press outside it or Escape. */
function useDismiss(open, close) {
  const ref = useRef(null);
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) latest.current(); };
    const onKey = (e) => { if (e.key === 'Escape') latest.current(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return ref;
}

function OpenSheets({ stack }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const panes = stack?.panes || [];
  return (
    <div ref={ref} className="az-tools__sheets">
      <button type="button" className="az-icon-btn" aria-label={`Open pages (${panes.length})`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Layers size={17} />
        {panes.length > 1 && <span className="az-icon-btn__count i-num">{panes.length}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <m.div className="az-pop" {...pop}>
            <p className="az-pop__eyebrow">On the desk</p>
            {panes.map((pane) => {
              const page = pageByKey(pane.key);
              if (!page) return null;
              return (
                <div key={pane.key} className="az-pop__row" data-on={pane.key === stack.activeKey || undefined}>
                  <button type="button" className="az-pop__item" onClick={() => { setOpen(false); stack.open(pane.key); }}>
                    <page.icon size={15} /> {page.label}
                  </button>
                  {pane.key !== panes[0].key && (
                    <button type="button" className="az-icon-btn" aria-label={`Close ${page.label}`} onClick={() => stack.close(pane.key)}>
                      <X size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Person({ user, onLogout, appearanceTo, settingsTo }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const { comfort, setComfort } = useTheme();
  const name = user?.fullName || user?.name || user?.username || user?.email || 'Operator';
  const initials = String(name).split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="az-person" aria-label="Your account" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {initials}
      </button>
      <AnimatePresence>
        {open && (
          <m.div className="az-pop az-pop--person" {...pop}>
            <div className="az-pop__who">
              <div className="az-pop__name">{name}</div>
              {user?.email && user.email !== name && <div className="az-pop__mail">{user.email}</div>}
            </div>
            <div className="az-seg" role="group" aria-label="Light or dark">
              {Object.entries(MODES).map(([id, label]) => (
                <button key={id} type="button" data-on={comfort.mode === id || undefined} aria-pressed={comfort.mode === id} onClick={() => setComfort({ mode: id })}>
                  {label}
                </button>
              ))}
            </div>
            <NavLink to={appearanceTo} className="az-pop__item" onClick={() => setOpen(false)}><Palette size={15} /> Appearance</NavLink>
            <NavLink to={settingsTo} className="az-pop__item" onClick={() => setOpen(false)}><Settings size={15} /> Settings</NavLink>
            <button type="button" className="az-pop__item az-pop__item--stop" onClick={() => { setOpen(false); onLogout?.(); }}>
              <LogOut size={15} /> Sign out
            </button>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * @param {object} props
 * @param {import('react').ReactNode} [props.chip]  a notice shown before the jump field
 * @param {number} [props.alerts]                   unread alerts, when known
 * @param {string} [props.alertsTo]
 * @param {string} [props.appearanceTo]
 * @param {string} [props.settingsTo]
 * @param {any} props.user
 * @param {() => void} props.onLogout
 * @param {any} props.stack                         the open sheets and how to open or close one
 * @param {() => void} props.onMenu                 open the phone menu
 */
export function DeskTools({
  chip, alerts, alertsTo = '/notifications', appearanceTo = '/settings/appearance', settingsTo = '/settings',
  user, onLogout, stack, onMenu,
}) {
  const palette = useCommandPalette();
  return (
    <>
      <button type="button" className="az-icon-btn az-tools__menu" aria-label="Menu" onClick={onMenu}>
        <Menu size={18} />
      </button>
      <span className="az-tools__gap" />
      {chip}
      <button type="button" className="az-jump" aria-label="Search" onClick={() => palette?.open()}>
        <Search size={15} />
        <span className="az-jump__words">Search or jump to…</span>
        <span className="az-jump__keys"><kbd className="i-kbd">Ctrl</kbd><kbd className="i-kbd">K</kbd></span>
      </button>
      <OpenSheets stack={stack} />
      <NavLink to={alertsTo} data-tour="notification-bell" className="az-icon-btn" aria-label="Notifications">
        <Bell size={17} />
        {alerts != null && alerts > 0 && <span className="az-icon-btn__dot" aria-hidden />}
      </NavLink>
      <Person user={user} onLogout={onLogout} appearanceTo={appearanceTo} settingsTo={settingsTo} />
    </>
  );
}
