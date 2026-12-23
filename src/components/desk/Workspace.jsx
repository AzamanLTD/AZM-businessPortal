import { businessTypeOf } from '@/lib/capabilities';
import { useAuth } from '@/lib/AuthContext';
/**
 * The stack of sheets on the desk.
 *
 * Every page a person opens stays open. The one in use is the full sheet, with
 * a tab standing up from its corner; the others fold to spines beside it and
 * keep what was on them. A spine answers the mouse, shows a card about its
 * page when the mouse rests on it, and opens when it is pressed.
 *
 * The address bar is the truth about which sheet is in use (so Back and
 * Forward walk between sheets, and a link can be shared). See ./paneStack.js
 * for the rules and ./PaneScope.jsx for what a page is given inside a sheet.
 */
import {
  memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState,
} from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { X } from '@/components/icons';

import { AnimatePresence, m } from './motion';
import { crumbFor, pageByKey, pageFor } from './pages';
import {
  MOST_PANES, hrefOf, initStack, neighbourOf, remember, slim, stackReducer,
} from './paneStack';
import { PaneScope } from './PaneScope';
import { useSpineFigures } from './spineFeeds';

/** Must match --spine-w and --stack-gap, which are set from these. */
export const SPINE = 52;
export const GAP = 8;
/** A sheet is never squeezed below this to make room for one more spine. */
const NARROWEST_SHEET = 600;
/** Below this the desk shows one sheet and no spines (a phone). */
const COMPACT_BELOW = 700;

const rememberKey = (scope) => `az-desk:${scope}`;
function readRemembered(scope) {
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(rememberKey(scope)) || '[]');
    // Only pages this portal still has; an old address must not open a blank sheet.
    return Array.isArray(raw) ? raw.filter((r) => r && pageByKey(r.key) && pageFor(String(r.href || '').split(/[?#]/)[0])?.key === r.key) : [];
  } catch {
    return [];
  }
}
function writeRemembered(scope, stack) {
  try { window.sessionStorage.setItem(rememberKey(scope), JSON.stringify(remember(stack))); } catch { /* private window */ }
}

const pathOf = (to) => {
  if (typeof to !== 'string') return to || {};
  const [rest, hash = ''] = to.split('#');
  const [pathname, search = ''] = rest.split('?');
  return { pathname, search: search ? `?${search}` : '', hash: hash ? `#${hash}` : '' };
};

function Spine({ page, pane, figure, isHome, onOpen, onClose, onPeek }) {
  const Icon = page.icon;
  const said = figure ? `. ${figure.line}` : '';
  return (
    <div
      className="az-spine"
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') onPeek(pane.key, e.currentTarget); }}
      onPointerLeave={() => onPeek(null)}
    >
      <button
        type="button"
        className="az-spine__open"
        data-testid={`spine-${pane.key}`}
        aria-label={`Open ${page.label}${said}`}
        onClick={() => onOpen(pane.key)}
      >
        <span className="az-spine__icon"><Icon size={16} strokeWidth={1.75} /></span>
        <span className="az-spine__title">{page.label}</span>
        {figure && (
          <span
            className="az-spine__figure i-num"
            data-state={figure.state}
            data-tone={figure.tone || undefined}
            data-testid={`spine-figure-${pane.key}`}
          >
            {figure.state === 'ready' ? figure.figure : figure.state === 'loading' ? '' : '–'}
          </span>
        )}
      </button>
      {!isHome && (
        <button
          type="button"
          className="az-spine__close"
          aria-label={`Close ${page.label}`}
          onClick={() => onClose(pane.key)}
        >
          <X size={14} strokeWidth={1.75} />
        </button>
      )}
    </div>
  );
}

const sameFigure = (a, b) => a === b || (!!a && !!b && a.state === b.state && a.figure === b.figure && a.tone === b.tone && a.line === b.line);

/** One sheet: its tab, its spine, and the page on it. @param {any} props */
function PaneView({
  pane, active, isHome, arrive, figure, overflow, renderPage, onOpen, onClose, onNavigate, onPeek,
}) {
  const page = pageByKey(pane.key, businessTypeOf(useAuth()?.bizProfile));
  // A sheet laid down now starts as a spine and opens on the next frame, so
  // it is seen to slide open. Sheets there from the start are simply there.
  const [settled, setSettled] = useState(!arrive);
  useEffect(() => {
    if (settled) return undefined;
    const id = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(id);
  }, [settled]);

  // The sheet that opens takes the focus the spine had (the spine is gone,
  // and the sheet that folded can no longer be reached).
  const body = useRef(null);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current && body.current && !body.current.contains(document.activeElement)) {
      body.current.focus({ preventScroll: true });
    }
    wasActive.current = active;
  }, [active]);

  const content = useMemo(
    () => (pane.asleep ? null : renderPage(pane.location)),
    [pane.asleep, pane.location, renderPage],
  );
  if (!page) return null;
  const Icon = page.icon;
  const crumb = crumbFor(page, pane.location.pathname);

  return (
    <section
      className="az-pane"
      data-active={active && settled ? 'true' : 'false'}
      data-overflow={overflow || undefined}
      data-key={pane.key}
      data-testid={`pane-${pane.key}`}
      aria-label={page.label}
    >
      <div className="az-pane__tab" aria-hidden={!active}>
        <span className="az-pane__tab-icon"><Icon size={16} strokeWidth={1.75} /></span>
        <span className="az-pane__tab-title">{page.label}</span>
        {crumb && <span className="az-pane__tab-crumb">{crumb}</span>}
        {!isHome && (
          <button
            type="button"
            className="az-pane__tab-close"
            aria-label={`Close ${page.label}`}
            tabIndex={active ? 0 : -1}
            onClick={() => onClose(pane.key)}
          >
            <X size={15} strokeWidth={1.75} />
          </button>
        )}
      </div>
      <div className="az-pane__sheet">
        <Spine page={page} pane={pane} figure={figure} isHome={isHome} onOpen={onOpen} onClose={onClose} onPeek={onPeek} />
        {/* `inert`: a folded sheet is on the page but cannot be reached, by a
            pointer, the Tab key or a screen reader. */}
        <div ref={body} tabIndex={-1} className="az-pane__body" {.../** @type {any} */ (active ? {} : { inert: '' })}>
          <div className="az-pane__scroll">
            {content && (
              <PaneScope paneKey={pane.key} location={pane.location} active={active} onNavigate={onNavigate}>
                {content}
              </PaneScope>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * A sheet is redrawn only when something of its own changed, so bringing one
 * page forward does not redraw the pages on the others.
 * @param {any} a
 * @param {any} b
 */
const samePane = (a, b) => a.pane === b.pane && a.active === b.active && a.isHome === b.isHome && a.overflow === b.overflow && a.renderPage === b.renderPage
  && a.onOpen === b.onOpen && a.onClose === b.onClose && a.onNavigate === b.onNavigate && a.onPeek === b.onPeek
  && sameFigure(a.figure, b.figure);

const Pane = memo(PaneView, samePane);

function Peek({ peek, figure }) {
  const kind = businessTypeOf(useAuth()?.bizProfile);
  const page = peek ? pageByKey(peek.key, kind) : null;
  return (
    <AnimatePresence>
      {page && (
        <m.div
          key={peek.key}
          className="az-peek"
          role="tooltip"
          style={{ top: peek.top, ...(peek.side === 'right' ? { left: peek.x } : { right: peek.x }) }}
          initial={{ opacity: 0, x: peek.side === 'right' ? -6 : 6, scale: 0.98 }}
          animate={{ opacity: 1, x: 0, scale: 1 }}
          exit={{ opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
        >
          <div className="az-peek__head">
            <span className="az-peek__icon"><page.icon size={16} strokeWidth={1.75} /></span>
            <div style={{ minWidth: 0 }}>
              <div className="az-peek__title">{page.label}</div>
              <div className="az-peek__area">{page.areaLabel}</div>
            </div>
          </div>
          {figure && <div className="az-peek__line" data-state={figure.state}>{figure.line}</div>}
          <div className="az-peek__hint">Press to open</div>
        </m.div>
      )}
    </AnimatePresence>
  );
}

/**
 * @param {object} props
 * @param {string} [props.home]       the page that is always first and never closes
 * @param {string[]} [props.only]     when given, the only pages that may be opened
 * @param {string} props.scope        whose desk this is (a business); a new scope is a new, empty desk
 * @param {(location: object) => import('react').ReactNode} props.renderPage  the page for an address
 * @param {(perm: string|string[]) => boolean} props.may   whether this person may read a spine's figure
 * @param {import('react').ReactNode} [props.tools]        what sits at the top right of the desk
 * @param {(api: {panes: object[], activeKey: string, open: Function, close: Function}) => void} [props.onStack]
 */
export function Workspace({ home = '/', only, scope = 'none', renderPage, may, tools, onStack }) {
  const location = useLocation();
  const navigate = useNavigate();
  const found = pageFor(location.pathname);
  const page = found && (!only || only.includes(found.key)) ? found : null;
  const homePage = pageFor(home);

  const [stack, dispatch] = /** @type {[any, (action: any) => void]} */ (useReducer(stackReducer, null, () => initStack({
    home: homePage.key,
    key: (page || homePage).key,
    location: page ? location : { pathname: home },
    remembered: readRemembered(scope),
  })));
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const started = useRef(false);
  useEffect(() => { started.current = true; }, []);

  // The address moved: bring that page's sheet forward, or lay one down.
  const here = `${location.pathname}${location.search}${location.hash}#${location.key}`;
  useLayoutEffect(() => {
    if (page) dispatch({ type: 'visit', key: page.key, location: slim(location), most: MOST_PANES });
    // `location` is read through `here`, which changes exactly when it does.
  }, [here, page?.key]);

  useEffect(() => { writeRemembered(scope, stack); }, [scope, stack]);

  // How much room there is decides how many sheets may lie side by side.
  const stackEl = useRef(null);
  const [room, setRoom] = useState(null);
  useLayoutEffect(() => {
    const el = stackEl.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(([entry]) => setRoom(Math.round(entry.contentRect.width)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const compact = room != null && room < COMPACT_BELOW;
  const fits = room == null || compact
    ? MOST_PANES
    : Math.max(1, Math.min(MOST_PANES, Math.floor((room - NARROWEST_SHEET) / (SPINE + GAP)) + 1));
  // When the desk narrows, the sheets used longest ago step off it (they stay
  // open, with what is on them, and are listed under the open-pages button);
  // when it widens they come back. Home, the sheet in use and the one used
  // just before it always stay.
  const overflow = useMemo(() => {
    if (compact || stack.panes.length <= fits) return new Set();
    const keep = new Set([stack.home, stack.activeKey]);
    [...stack.panes].filter((p) => !keep.has(p.key)).sort((a, b) => b.used - a.used)
      .forEach((p) => { if (keep.size < fits) keep.add(p.key); });
    return new Set(stack.panes.filter((p) => !keep.has(p.key)).map((p) => p.key));
  }, [compact, fits, stack.panes, stack.home, stack.activeKey]);
  const shown = stack.panes.length - overflow.size;
  const sheetWidth = room == null || compact ? null : room - (shown - 1) * (SPINE + GAP);

  const open = useCallback((key) => {
    const pane = stackRef.current.panes.find((p) => p.key === key);
    if (pane) navigate(hrefOf(pane.location), { state: pane.location.state });
  }, [navigate]);

  const shut = useCallback((key) => {
    const now = stackRef.current;
    if (key === now.home) return;
    const next = now.activeKey === key ? neighbourOf(now, key) : null;
    window.clearTimeout(peekTimer.current);
    setPeek(null);
    dispatch({ type: 'close', key });
    if (next) navigate(hrefOf(next.location), { replace: true, state: next.location.state });
  }, [navigate]);

  // A page inside a sheet asked to go somewhere (a link, a redirect).
  const onPaneNavigate = useCallback((paneKey, to, state, replace) => {
    const path = pathOf(to);
    const target = pageFor(path.pathname || '/');
    const now = stackRef.current;
    if (now.activeKey === paneKey) {
      // A page that sends its visitor straight on (one this kind of business
      // does not have) leaves no sheet behind it.
      if (replace && target && target.key !== paneKey) dispatch({ type: 'close', key: paneKey });
      navigate(to, { replace, state });
      return;
    }
    // A folded sheet may move within itself; it never takes the screen.
    if (target && target.key === paneKey) {
      dispatch({ type: 'relocate', key: paneKey, location: { ...path, state, key: `rest-${Date.now()}` } });
    } else if (replace) {
      dispatch({ type: 'close', key: paneKey });
    }
  }, [navigate]);

  // Alt+1..8 a sheet by its place, Alt+[ and Alt+] the one beside, Alt+W closes.
  useEffect(() => {
    const onKey = (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
      // On a Mac, Option with a digit or a bracket types a character: a person
      // typing in a field keeps their keys.
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const now = stackRef.current;
      const at = now.panes.findIndex((p) => p.key === now.activeKey);
      let key = null;
      if (/^Digit[1-8]$/.test(e.code)) key = now.panes[Number(e.code.slice(5)) - 1]?.key;
      else if (e.code === 'BracketLeft') key = now.panes[at - 1]?.key;
      else if (e.code === 'BracketRight') key = now.panes[at + 1]?.key;
      else if (e.code === 'KeyW') { e.preventDefault(); shut(now.activeKey); return; }
      if (key) { e.preventDefault(); open(key); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, shut]);

  // The card that appears beside a spine the mouse rests on.
  const mainEl = useRef(null);
  const [peek, setPeek] = useState(null);
  const peekTimer = useRef(0);
  const onPeek = useCallback((key, el) => {
    window.clearTimeout(peekTimer.current);
    if (!key || !el || !mainEl.current) { setPeek(null); return; }
    peekTimer.current = window.setTimeout(() => {
      const box = el.getBoundingClientRect();
      const frame = mainEl.current.getBoundingClientRect();
      const onRight = box.left - frame.left < frame.width / 2;
      setPeek({
        key,
        side: onRight ? 'right' : 'left',
        x: Math.round(onRight ? box.right - frame.left + 10 : frame.right - box.left + 10),
        top: Math.round(box.top - frame.top + 10),
      });
    }, 260);
  }, []);
  useEffect(() => () => window.clearTimeout(peekTimer.current), []);
  useEffect(() => { setPeek(null); }, [stack.activeKey]);

  const folded = useMemo(
    () => stack.panes.filter((p) => p.key !== stack.activeKey).map((p) => p.key),
    [stack.panes, stack.activeKey],
  );
  const figures = useSpineFigures(compact ? [] : folded, may);

  useEffect(() => {
    onStack?.({ panes: stack.panes, activeKey: stack.activeKey, open, close: shut, overflow: overflow.size });
  }, [onStack, stack.panes, stack.activeKey, open, shut, overflow.size]);

  return (
    <div className="az-main" ref={mainEl} data-compact={compact || undefined} data-overflow={overflow.size > 0 || undefined}>
      {/* An address with no page goes home. The stack stays drawn meanwhile, so
          it is measured from the first render and no sheet loses its state. */}
      {!page && <Navigate to={home} replace />}
      {tools && <div className="az-strip">{tools}</div>}
      <div
        ref={stackEl}
        className="az-stack"
        data-compact={compact || undefined}
        style={/** @type {any} */ ({
          '--spine-w': `${SPINE}px`,
          '--stack-gap': `${GAP}px`,
          '--sheet-w': sheetWidth ? `${sheetWidth}px` : '100%',
        })}
      >
        {stack.panes.map((pane) => (
          <Pane
            key={pane.key}
            pane={pane}
            active={pane.key === stack.activeKey}
            isHome={pane.key === stack.home}
            arrive={started.current}
            figure={figures[pane.key]}
            overflow={overflow.has(pane.key)}
            renderPage={renderPage}
            onOpen={open}
            onClose={shut}
            onNavigate={onPaneNavigate}
            onPeek={onPeek}
          />
        ))}
      </div>
      <Peek peek={peek} figure={peek ? figures[peek.key] : null} />
    </div>
  );
}
