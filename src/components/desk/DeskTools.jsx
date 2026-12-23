import { businessTypeOf } from '@/lib/capabilities';
import { useAuth } from '@/lib/AuthContext';
/**
 * The tools around the bars.
 *
 *   HeaderTools  at the top right: search, alerts, light or dark, the account
 *   StripTools   above the sheets: the open pages (when some are not drawn as
 *                spines) and, on a narrow screen, the section's pages
 */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import {
  Bell, Keyboard, Layers, LogOut, Moon, Palette, PanelLeft, Search, Settings, Sun, X,
} from '@/components/icons';

import { useCommandPalette } from '@/lib/command';
import { MODES } from '@/lib/look/looks';
import { useTheme } from '@/lib/theme';
import { AnimatePresence, m } from './motion';
import { pageByKey } from './pages';
import { SideNav } from './Bars';

/** Menus open and close quickly, from the control that opened them. */
export const pop = {
  initial: { opacity: 0, y: -4 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, transition: { duration: 0.12 } },
  transition: { duration: 0.2, ease: [0.2, 0.8, 0.2, 1] },
};

/** Closes a popover on a press outside it or Escape, and gives focus back. */
export function useDismiss(open, close) {
  const ref = useRef(null);
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) latest.current(); };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      latest.current();
      ref.current?.querySelector('[aria-expanded]')?.focus?.();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return ref;
}

const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');

const SHORTCUTS = (mod) => [
  { keys: [mod, 'K'], what: 'Search, or jump to any page' },
  { keys: ['Alt', '1–8'], what: 'Bring forward the open page in that place' },
  { keys: ['Alt', '['], what: 'The open page before this one' },
  { keys: ['Alt', ']'], what: 'The open page after this one' },
  { keys: ['Alt', 'W'], what: 'Close the page in use' },
];

function Shortcuts({ open, onOpenChange }) {
  const mod = isMac() ? '⌘' : 'Ctrl';
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="az-scrim" />
        <Dialog.Content className="az-dialog" aria-describedby={undefined}>
          <div className="az-dialog__head">
            <Dialog.Title className="az-dialog__title">Keyboard shortcuts</Dialog.Title>
            <Dialog.Close className="az-icon-btn" aria-label="Close"><X size={17} strokeWidth={1.75} /></Dialog.Close>
          </div>
          <dl className="az-keys">
            {SHORTCUTS(mod).map((s) => (
              <div key={s.what} className="az-keys__row">
                <dt>{s.what}</dt>
                <dd>{s.keys.map((k) => <kbd key={k} className="i-kbd">{k}</kbd>)}</dd>
              </div>
            ))}
          </dl>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Account({ user, role, onLogout, settingsTo, appearanceTo }) {
  const [open, setOpen] = useState(false);
  const [keys, setKeys] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const { comfort, setComfort } = useTheme();
  const name = user?.fullName || user?.name || user?.username || user?.email || 'Signed in';
  const initials = String(name).split(/[\s@.]+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase();
  const close = () => setOpen(false);
  return (
    <div ref={ref} className="az-account">
      <button type="button" className="az-avatar" aria-label="Your account" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {initials}
      </button>
      <AnimatePresence>
        {open && (
          <m.div className="az-menu az-menu--account" {...pop}>
            <div className="az-menu__who">
              <span className="az-avatar az-avatar--lg" aria-hidden>{initials}</span>
              <div style={{ minWidth: 0 }}>
                <div className="az-menu__name">{name}</div>
                {user?.email && user.email !== name ? <div className="az-menu__mail">{user.email}</div> : null}
              </div>
              {role ? <span className="az-menu__role">{role}</span> : null}
            </div>
            <div className="az-menu__group">
              {settingsTo ? (
                <Link to={settingsTo} className="az-menu__item" onClick={close}><Settings size={17} strokeWidth={1.75} /> Business settings</Link>
              ) : null}
              <Link to={appearanceTo} className="az-menu__item" onClick={close}><Palette size={17} strokeWidth={1.75} /> Appearance</Link>
              <button type="button" className="az-menu__item" onClick={() => { close(); setKeys(true); }}>
                <Keyboard size={17} strokeWidth={1.75} /> Keyboard shortcuts
              </button>
            </div>
            <div className="az-menu__group">
              <p className="az-menu__label" id="az-mode-label">Theme</p>
              <div className="az-seg" role="group" aria-labelledby="az-mode-label">
                {Object.entries(MODES).map(([id, label]) => (
                  <button key={id} type="button" data-on={comfort.mode === id || undefined} aria-pressed={comfort.mode === id} onClick={() => setComfort({ mode: id })}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="az-menu__group">
              <button type="button" className="az-menu__item" onClick={() => { close(); onLogout?.(); }}>
                <LogOut size={17} strokeWidth={1.75} /> Sign out
              </button>
            </div>
          </m.div>
        )}
      </AnimatePresence>
      <Shortcuts open={keys} onOpenChange={setKeys} />
    </div>
  );
}

/**
 * @param {object} props
 * @param {import('react').ReactNode} [props.chip]  a notice before the search (an unverified business)
 * @param {number} [props.alerts]                   unread alerts, when known
 * @param {string|null} [props.alertsTo]            where alerts are read; none for someone who may not
 * @param {string} [props.appearanceTo]
 * @param {string|null} [props.settingsTo]
 * @param {any} props.user
 * @param {string} [props.role]
 * @param {() => void} props.onLogout
 */
export function HeaderTools({
  chip, alerts, alertsTo, appearanceTo = '/settings/appearance', settingsTo, user, role, onLogout,
}) {
  const palette = useCommandPalette();
  const { theme, toggle } = useTheme();
  const mod = isMac() ? '⌘' : 'Ctrl';
  const unread = alerts != null && alerts > 0 ? alerts : 0;
  return (
    <>
      {chip}
      <button type="button" className="az-search" aria-label="Search" aria-keyshortcuts={isMac() ? 'Meta+K' : 'Control+K'} onClick={() => palette?.open()}>
        <Search size={16} strokeWidth={1.75} />
        <span className="az-search__words">Search</span>
        <span className="az-search__keys"><kbd className="i-kbd">{mod}</kbd><kbd className="i-kbd">K</kbd></span>
      </button>
      {alertsTo ? (
        <Link to={alertsTo} data-tour="notification-bell" className="az-icon-btn" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
          <Bell size={18} strokeWidth={1.75} />
          {unread ? <span className="az-icon-btn__count i-num" aria-hidden>{unread > 99 ? '99+' : unread}</span> : null}
        </Link>
      ) : null}
      <button type="button" className="az-icon-btn az-theme-btn" onClick={toggle} aria-label={theme === 'dark' ? 'Use light theme' : 'Use dark theme'}>
        {theme === 'dark' ? <Sun size={18} strokeWidth={1.75} /> : <Moon size={18} strokeWidth={1.75} />}
      </button>
      <Account user={user} role={role} onLogout={onLogout} settingsTo={settingsTo} appearanceTo={appearanceTo} />
    </>
  );
}

function OpenPages({ stack }) {
  const kind = businessTypeOf(useAuth()?.bizProfile);
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const panes = stack?.panes || [];
  return (
    <div ref={ref} className="az-strip__menu">
      <button type="button" className="az-strip__btn" aria-label={`Open pages, ${panes.length}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Layers size={16} strokeWidth={1.75} />
        <span className="i-num">{panes.length}</span>
      </button>
      <AnimatePresence>
        {open && (
          <m.div className="az-menu az-menu--end" {...pop}>
            <p className="az-menu__label">Open pages</p>
            {panes.map((pane) => {
              const page = pageByKey(pane.key, kind);
              if (!page) return null;
              return (
                <div key={pane.key} className="az-menu__row" data-on={pane.key === stack.activeKey || undefined}>
                  <button type="button" className="az-menu__item" aria-current={pane.key === stack.activeKey ? 'page' : undefined} onClick={() => { setOpen(false); stack.open(pane.key); }}>
                    <page.icon size={17} strokeWidth={1.75} /> {page.label}
                  </button>
                  {pane.key !== panes[0].key && (
                    <button type="button" className="az-icon-btn az-icon-btn--sm" aria-label={`Close ${page.label}`} onClick={() => stack.close(pane.key)}>
                      <X size={15} strokeWidth={1.75} />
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

function SectionPages({ section, currentTo, refusal, openKeys }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const here = section.items.find((i) => i.to === currentTo);
  return (
    <div ref={ref} className="az-strip__menu az-strip__views">
      <button type="button" className="az-strip__btn" aria-expanded={open} aria-label={`${section.label} pages`} onClick={() => setOpen((v) => !v)}>
        <PanelLeft size={16} strokeWidth={1.75} />
        <span>{here ? here.label : section.label}</span>
      </button>
      <AnimatePresence>
        {open && (
          <m.div className="az-menu az-menu--end az-menu--views" {...pop}>
            <SideNav section={section} currentTo={currentTo} refusal={refusal} openKeys={openKeys} onChosen={() => setOpen(false)} inSheet />
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * @param {object} props
 * @param {any} props.stack            the open sheets and how to open or close one
 * @param {any} [props.section]        the section in use, when it has pages of its own
 * @param {string|null} [props.currentTo]
 * @param {(to: string) => (string|null)} [props.refusal]
 * @param {Set<string>} [props.openKeys]
 */
export function StripTools({ stack, section, currentTo, refusal, openKeys }) {
  return (
    <>
      <span className="az-strip__gap" />
      {section ? <SectionPages section={section} currentTo={currentTo} refusal={refusal} openKeys={openKeys} /> : null}
      <OpenPages stack={stack} />
    </>
  );
}


// On a phone, the page title opens both the current section and the other
// desks. The task can then use the entire area below the single header.
export function MobilePages({ nav, category, stack, currentTo, openKeys, refusal, title }) {
  const kind = businessTypeOf(useAuth()?.bizProfile);
  const [open, setOpen] = useState(false);
  const panes = stack?.panes || [];
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className="az-phone-pages" aria-label={`Pages, ${title}`}>
        <span>{title}</span><Layers size={16} aria-hidden />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="i-scrim" />
        <Dialog.Content className="az-phone-menu" aria-describedby={undefined}>
          <div className="az-phone-head">
            <Dialog.Title>Pages</Dialog.Title>
            <Dialog.Close className="az-icon-btn" aria-label="Close pages"><X size={18} /></Dialog.Close>
          </div>
          {panes.length > 0 && <div className="az-phone-open">
            <p className="az-sidenav__title">Open now</p>
            {panes.map((pane, index) => {
              const page = pageByKey(pane.key, kind);
              if (!page) return null;
              return <div key={pane.key} className="az-menu__row">
                <button className="az-menu__item" type="button" aria-current={pane.key === stack.activeKey ? 'page' : undefined}
                  onClick={() => { setOpen(false); stack.open(pane.key); }}>
                  <page.icon size={18} />{page.label}
                </button>
                {index > 0 && <button className="az-icon-btn" type="button" aria-label={`Close ${page.label}`}
                  onClick={() => stack.close(pane.key)}><X size={16} /></button>}
              </div>;
            })}
          </div>}
          {nav.map((area) => (
            <details key={area.id} open={area.id === category?.id}>
              <summary>{area.label}</summary>
              {area.groups.map((section) => (
                <SideNav key={section.id} section={section} currentTo={currentTo}
                  refusal={refusal} openKeys={openKeys} inSheet onChosen={() => setOpen(false)} />
              ))}
            </details>
          ))}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
