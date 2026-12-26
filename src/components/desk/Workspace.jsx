/**
 * The open pages.
 *
 * Every page a person opens stays open, as a tab. The page in use has the
 * whole width of the desk, however many others are open; those are out of
 * sight and keep what was on them. Two pages can lie side by side: drag a tab
 * onto the left or right half, or use the button at the end of the strip.
 *
 * The tabs stand along the top (./TabStrip.jsx), or, for whoever chooses it
 * on a wide screen, in one column at the left with the map of the portal
 * under them (./NavTree.jsx).
 *
 * The address bar is the truth about which page is in use (so Back and
 * Forward walk between pages, and a link can be shared). See ./paneStack.js
 * for the rules and ./PaneScope.jsx for what a page is given in its place.
 */
import {
  memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState,
} from 'react';
import {
  Navigate, useLocation, useNavigate, useNavigationType,
} from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, RefreshCw, X } from '@/components/icons';

import { pageByKey, pageFor } from './pages';
import {
  MOST_PANES, hrefOf, initStack, neighbourOf, remember, slim, stackReducer,
} from './paneStack';
import { PartsBar, PartsFront, usePageParts } from './PartsBar';
import { PaneScope } from './PaneScope';
import {
  mayMove, useKeyboardRoom, usePageSlide, usePassedTitle, usePullToRefresh, useSheetPull,
} from './phoneFeel';
import { TabStrip } from './TabStrip';
import { useTabFigures } from './tabFigures';
import { usePageNames } from './usePageNames';

/** Two pages lie side by side only where each has a page's width. */
const ROOM_FOR_TWO = 900;
/** Below this a page gets the narrow margins (a phone). */
const COMPACT_BELOW = 700;
/** The share of the desk the left page may take. */
const SHARE = { least: 0.3, most: 0.7 };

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

/** One open page. @param {any} props */
function PaneView({
  pane, active, place, compact, renderPage, onAttend, onNavigate, onAlone, onWords,
}) {
  const page = usePageNames()(pane.key);
  const shown = active || !!place;

  // The page that comes forward takes the focus, unless what was pressed is
  // still there to hold it (a link in a bar, a tab).
  const body = useRef(null);
  const paper = useRef(null);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current && body.current && !body.current.contains(document.activeElement)
      && (!document.activeElement || document.activeElement === document.body)) {
      body.current.focus({ preventScroll: true });
    }
    wasActive.current = active;
  }, [active]);

  const content = useMemo(
    () => (pane.asleep ? null : renderPage(pane.location)),
    [pane.asleep, pane.location, renderPage],
  );
  const parts = usePageParts({ pageRef: paper, on: compact && shown && !pane.asleep, location: pane.location });
  if (!page) return null;
  const attend = shown && !active ? () => onAttend(pane.key) : undefined;

  return (
    <section
      className="az-pane"
      data-active={active ? 'true' : 'false'}
      data-key={pane.key}
      data-place={place || undefined}
      data-testid={`pane-${pane.key}`}
      aria-label={page.label}
      onPointerDownCapture={attend}
      onFocusCapture={attend}
    >
      {place ? (
        <div className="az-pane__head">
          <page.icon size={15} strokeWidth={1.75} aria-hidden />
          <span className="az-pane__name">{page.label}</span>
          <button type="button" className="az-pane__alone" aria-label={active ? 'Back to one page' : `Take ${page.label} from the side`} onClick={(e) => { e.stopPropagation(); onAlone(pane.key); }}>
            <X size={14} strokeWidth={2} aria-hidden />
          </button>
        </div>
      ) : null}
      {/* `inert`: a page out of sight cannot be reached, by a pointer, the
          Tab key or a screen reader. */}
      <div ref={body} tabIndex={-1} className="az-pane__body" {.../** @type {any} */ (shown ? {} : { inert: '' })}>
        <PartsBar {...parts} />
        <div className="az-pane__scroll" ref={paper} data-in-part={(parts.show && parts.at >= 0) || undefined}>
          {content && (
            <PaneScope paneKey={pane.key} location={pane.location} active={active} live={shown} onNavigate={onNavigate} onWords={onWords}>
              {content}
            </PaneScope>
          )}
          <PartsFront {...parts} />
        </div>
      </div>
    </section>
  );
}

/** Redrawn only when something of its own changed, so bringing one page forward does not redraw the others. */
const Pane = memo(PaneView);

/** The line between two pages: drag it, or move it with the arrow keys. */
function Divider({ share, setShare, deskRef }) {
  const dragging = useRef(false);
  const put = (value) => setShare(Math.min(SHARE.most, Math.max(SHARE.least, value)));
  const follow = (e) => {
    const box = deskRef.current?.getBoundingClientRect();
    if (dragging.current && box?.width) put((e.clientX - box.left) / box.width);
  };
  return (
    <div
      className="az-divider"
      role="separator"
      aria-orientation="vertical"
      aria-label="Width of the left page"
      aria-valuenow={Math.round(share * 100)}
      aria-valuemin={SHARE.least * 100}
      aria-valuemax={SHARE.most * 100}
      tabIndex={0}
      onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); e.preventDefault(); }}
      onPointerMove={follow}
      onPointerUp={() => { dragging.current = false; }}
      onPointerCancel={() => { dragging.current = false; }}
      onDoubleClick={() => put(0.5)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') put(share - 0.05);
        else if (e.key === 'ArrowRight') put(share + 0.05);
        else return;
        e.preventDefault();
      }}
    />
  );
}

/**
 * @param {object} props
 * @param {string} [props.home]       the page that is always first and never closes
 * @param {string[]} [props.only]     when given, the only pages that may be opened
 * @param {string} props.scope        whose desk this is (a business); a new scope is a new, empty desk
 * @param {(location: object) => import('react').ReactNode} props.renderPage  the page for an address
 * @param {(perm: string|string[]) => boolean} props.may   whether this person may read a tab's figure
 * @param {import('react').ReactNode} [props.tools]        what stands at the end of the strip
 * @param {boolean} [props.left]                           the tabs stand in a column at the left
 * @param {import('react').ReactNode} [props.tree]         what stands under them there
 * @param {(api: {panes: object[], activeKey: string, open: Function, close: Function}) => void} [props.onStack]
 * @param {(title: string|null) => void} [props.onPassed]   on a phone: the page's name, once its heading is scrolled away
 */
export function Workspace({
  home = '/', only, scope = 'none', renderPage, may, tools, left = false, tree, onStack, onPassed,
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const how = useNavigationType();
  const client = useQueryClient();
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

  // The address moved: bring that page forward, or open it.
  const here = `${location.pathname}${location.search}${location.hash}#${location.key}`;
  useLayoutEffect(() => {
    if (page) dispatch({ type: 'visit', key: page.key, location: slim(location), most: MOST_PANES });
    // `location` is read through `here`, which changes exactly when it does.
  }, [here, page?.key]);

  useEffect(() => { writeRemembered(scope, stack); }, [scope, stack]);

  const deskEl = useRef(null);
  const [room, setRoom] = useState(null);
  useLayoutEffect(() => {
    const el = deskEl.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(([entry]) => setRoom(Math.round(entry.contentRect.width)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const compact = room != null && room < COMPACT_BELOW;
  const roomForTwo = room != null && room >= ROOM_FOR_TWO;
  const split = roomForTwo ? stack.split : null;
  const [share, setShare] = useState(0.5);
  const [aim, setAim] = useState(null);

  // Under a finger: pages slide, pulling down asks again, sheets pull away.
  const part = /** @type {any} */ (location.state)?.part;
  const path = `${location.pathname}${part ? `//${part}` : ''}`;
  usePageSlide({ desk: deskEl, on: compact, activeKey: stack.activeKey, path, how, panes: stack.panes });
  const ring = useRef(null);
  const ask = useCallback(async () => {
    await client.refetchQueries({ type: 'active' });
    return !client.getQueryCache().getAll().some((q) => q.isActive() && q.state.status === 'error' && !(/** @type {any} */ (q.state.error)?.statusCode < 500));
  }, [client]);
  const asked = usePullToRefresh({ desk: deskEl, ring, on: compact, ask });
  const passed = usePassedTitle({ desk: deskEl, on: compact, activeKey: stack.activeKey, path });
  useEffect(() => { onPassed?.(passed); }, [onPassed, passed]);
  useSheetPull();
  useKeyboardRoom();

  const open = useCallback((key) => {
    const now = stackRef.current;
    const pane = now.panes.find((p) => p.key === key);
    if (!pane) return;
    if (key !== now.activeKey) { navigate(hrefOf(pane.location), { state: pane.location.state }); return; }
    // The tab in use, pressed again: up to the top; from the top, out to the page's own first view.
    const paper = deskEl.current?.querySelector('.az-pane[data-active="true"] .az-pane__scroll');
    if (paper && paper.scrollTop > 4) paper.scrollTo?.({ top: 0, behavior: mayMove() ? 'smooth' : 'auto' });
    else if (pane.location.pathname !== key) navigate(key);
  }, [navigate]);

  // Attention moves to the page beside: the address follows, without a step
  // of its own for Back to walk through.
  const attend = useCallback((key) => {
    const now = stackRef.current;
    const pane = now.split?.key === key ? now.panes.find((p) => p.key === key) : null;
    if (pane) navigate(hrefOf(pane.location), { replace: true, state: pane.location.state });
  }, [navigate]);

  const shut = useCallback((key) => {
    const now = stackRef.current;
    if (key === now.home) return;
    const next = now.activeKey === key ? neighbourOf(now, key) : null;
    dispatch({ type: 'close', key });
    if (next) navigate(hrefOf(next.location), { replace: true, state: next.location.state });
  }, [navigate]);

  const beside = useCallback((key, side) => {
    const now = stackRef.current;
    // Dropped on the half of the page in use, with another page beside it:
    // it takes that half, as any page chosen now would.
    if (now.split && now.split.side !== side && key !== now.split.key && key !== now.activeKey) { open(key); return; }
    dispatch({ type: 'beside', key, side });
  }, [open]);
  const alone = useCallback(() => dispatch({ type: 'alone' }), []);
  // The x over one of two pages takes that one away and leaves the other; its tab stays.
  const aside = useCallback((key) => {
    const now = stackRef.current;
    if (key === now.activeKey) attend(now.split?.key);
    dispatch({ type: 'alone' });
  }, [attend]);
  const [words, setWords] = useState(/** @type {Record<string, string|null>} */ ({}));
  const onWords = useCallback((key, said) => setWords((was) => ((was[key] || null) === said ? was : { ...was, [key]: said })), []);
  const move = useCallback((key, to) => dispatch({ type: 'move', key, to }), []);

  // A page asked to go somewhere (a link, a redirect).
  const onPaneNavigate = useCallback((paneKey, to, state, replace) => {
    const path = pathOf(to);
    const target = pageFor(path.pathname || '/');
    const now = stackRef.current;
    if (now.activeKey === paneKey) {
      // A page that sends its visitor straight on (one this kind of business
      // does not have) leaves no tab behind it.
      if (replace && target && target.key !== paneKey) dispatch({ type: 'close', key: paneKey });
      navigate(to, { replace, state });
      return;
    }
    // A page out of sight may move within itself; it never takes the screen.
    if (target && target.key === paneKey) {
      dispatch({ type: 'relocate', key: paneKey, location: { ...path, state, key: `rest-${Date.now()}` } });
    } else if (replace) {
      dispatch({ type: 'close', key: paneKey });
    }
  }, [navigate]);

  // Alt+1..8 a tab by its place, Alt+[ and Alt+] the one beside, Alt+W closes.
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

  const others = useMemo(
    () => stack.panes.filter((p) => p.key !== stack.activeKey).map((p) => p.key),
    [stack.panes, stack.activeKey],
  );
  const figures = useTabFigures(others, may);

  useEffect(() => {
    onStack?.({ panes: stack.panes, activeKey: stack.activeKey, open, close: shut });
  }, [onStack, stack.panes, stack.activeKey, open, shut]);

  const strip = (
    <TabStrip
      panes={stack.panes}
      activeKey={stack.activeKey}
      homeKey={stack.home}
      split={stack.split}
      roomForTwo={roomForTwo}
      figures={figures}
      words={words}
      deskRef={deskEl}
      upright={left}
      onOpen={open}
      onClose={shut}
      onMove={move}
      onBeside={beside}
      onAlone={alone}
      onAim={setAim}
    >
      {left ? null : tools}
    </TabStrip>
  );
  const placeOf = (key) => {
    if (!split) return null;
    if (key === split.key) return split.side;
    return key === stack.activeKey ? (split.side === 'left' ? 'right' : 'left') : null;
  };

  return (
    <div className="az-main" data-compact={compact || undefined} data-left={left || undefined}>
      {/* An address with no page goes home. The pages stay drawn meanwhile, so
          the desk is measured from the first render and none loses its state. */}
      {!page && <Navigate to={home} replace />}
      {left ? <div className="az-column">{strip}{tree}</div> : strip}
      <div
        ref={deskEl}
        className="az-stack"
        data-compact={compact || undefined}
        data-split={split ? '' : undefined}
        style={/** @type {any} */ (split ? { '--share': share } : undefined)}
      >
        {stack.panes.map((pane) => (
          <Pane
            key={pane.key}
            pane={pane}
            active={pane.key === stack.activeKey}
            place={placeOf(pane.key)}
            compact={compact}
            renderPage={renderPage}
            onAttend={attend}
            onNavigate={onPaneNavigate}
            onAlone={aside}
            onWords={onWords}
          />
        ))}
        {compact ? (
          <div className="az-pull" ref={ring} data-state={asked} data-testid="pull">
            <span className="az-pull__ring" aria-hidden>
              {asked === 'done' ? <Check size={19} strokeWidth={2.2} /> : asked === 'failed' ? <AlertCircle size={19} strokeWidth={2} /> : <RefreshCw size={19} strokeWidth={2} />}
            </span>
            <span className="az-pull__said" role="status">{asked === 'busy' ? 'Asking again' : asked === 'done' ? 'Up to date' : asked === 'failed' ? 'Some of it could not be reached' : ''}</span>
          </div>
        ) : null}
        {split ? <Divider share={share} setShare={setShare} deskRef={deskEl} /> : null}
        {aim ? <div className="az-drop" data-side={aim} aria-hidden><span>Open here</span></div> : null}
      </div>
    </div>
  );
}
