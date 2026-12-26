/**
 * What a page is given when it lies on the desk as one sheet among several.
 *
 * Three things change for a page in a sheet, and none needs the page to know:
 *
 * 0. Where it is. A sheet has its own address, and everything in it that asks
 *    "where am I" is told the sheet's, not the address bar's. A page out of sight is
 *    still at its own address while the bar shows another's.
 *
 * 1. Where its links go. A link is the sheet's own business first: the stack
 *    decides whether it moves this sheet, brings another forward, or (for a
 *    page out of sight) changes nothing on screen. The router's own navigator is
 *    replaced, for this sheet only, by one that asks the stack.
 *
 * 3. Whether it hears the keyboard. A page out of sight cannot be clicked or
 *    tabbed into, but a page that listens for keys on the whole window would
 *    still hear them. Such pages ask `usePaneActive()` (src/lib/paneActive.js)
 *    and stay deaf while out of sight.
 *
 * 2. Whether it keeps asking the server. A page out of sight keeps everything on it
 *    (what was typed, where it was scrolled) but stops fetching: no polling,
 *    no refetch when the window comes back. What it already has stays put, and
 *    anything that went stale while it was out of sight is fetched when it opens.
 */
import { useContext, useMemo, useRef } from 'react';
import {
  UNSAFE_LocationContext as LocationContext,
  UNSAFE_NavigationContext as NavigationContext,
} from 'react-router-dom';
import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { PaneActiveContext, TabWordsContext } from '@/lib/paneActive';

const AT_REST = {
  enabled: false,
  refetchInterval: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  refetchOnMount: false,
};

/**
 * The same query client, except that every query read through it is at rest.
 * A proxy and not a subclass: the client keeps private fields, so its methods
 * must run against the real client.
 *
 * Options that are already defaulted pass through untouched. A query observer
 * keeps the client it was made with and re-defaults every options object it is
 * given through that client: an observer made while its page was out of sight (a
 * page whose code arrived after the person moved on) would otherwise be put
 * back to rest on every render after the sheet opened, and never fetch.
 */
export function restingClient(client) {
  return new Proxy(client, {
    get(target, prop) {
      if (prop === 'defaultQueryOptions') {
        return (options) => (options?._defaulted ? options : { ...target.defaultQueryOptions(options), ...AT_REST });
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/**
 * @param {object} props
 * @param {string} props.paneKey
 * @param {object} props.location  the sheet's own address
 * @param {boolean} props.active   the page in use: it hears the keyboard
 * @param {boolean} [props.live]   the page is on screen (in use, or beside the one in use): it asks the server
 * @param {(paneKey: string, to: object|string, state: unknown, replace: boolean) => void} props.onNavigate
 * @param {(paneKey: string, words: string|null) => void} [props.onWords]  what its tab is to say instead of its name
 * @param {import('react').ReactNode} props.children
 */
export function PaneScope({ paneKey, location, active, live = active, onNavigate, onWords, children }) {
  const outer = useContext(NavigationContext);
  const client = useQueryClient();
  const resting = useMemo(() => restingClient(client), [client]);

  const latest = useRef(onNavigate);
  latest.current = onNavigate;
  const inUse = useRef(active);
  inUse.current = active;

  const scoped = useMemo(() => ({
    ...outer,
    navigator: {
      createHref: (to) => outer.navigator.createHref(to),
      encodeLocation: outer.navigator.encodeLocation ? (to) => outer.navigator.encodeLocation(to) : undefined,
      // Back and Forward belong to the page in use; one out of sight cannot move them.
      go: (delta) => { if (inUse.current) outer.navigator.go(delta); },
      push: (to, state) => latest.current(paneKey, to, state, false),
      replace: (to, state) => latest.current(paneKey, to, state, true),
    },
  }), [outer, paneKey]);

  const words = useMemo(() => (onWords ? (/** @type {string|null} */ said) => onWords(paneKey, said) : null), [onWords, paneKey]);
  const place = useMemo(() => /** @type {any} */ ({ location, navigationType: 'POP' }), [location]);

  return (
    <NavigationContext.Provider value={scoped}>
      <LocationContext.Provider value={place}>
        <PaneActiveContext.Provider value={active}>
          <QueryClientProvider client={live ? client : resting}>
            <TabWordsContext.Provider value={words}>{children}</TabWordsContext.Provider>
          </QueryClientProvider>
        </PaneActiveContext.Provider>
      </LocationContext.Provider>
    </NavigationContext.Provider>
  );
}
