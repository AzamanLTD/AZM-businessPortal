/**
 * Whether the page asking is the one in use.
 *
 * Pages stay open on the desk when another page is brought forward
 * (components/desk). A page out of sight cannot be clicked or tabbed into, but
 * anything it listens for on the whole window still reaches it: a key pressed
 * while typing on another page would be heard by every open page that
 * listens for keys. So a page that listens beyond itself (keys on `window` or
 * `document`) asks this first and stays deaf while it is out of sight.
 *
 * Outside the desk (a test, a harness, the sign-in page) the answer is yes.
 */
import { createContext, useContext, useEffect } from 'react';

export const PaneActiveContext = createContext(true);

export const usePaneActive = () => useContext(PaneActiveContext);

/** Takes the words for a page's tab; null outside the desk. */
export const TabWordsContext = createContext(/** @type {null | ((words: string|null) => void)} */ (null));

/**
 * What the page's tab says while something of its own is open in it: the
 * person, the business, the conversation. Nothing, and the tab has the page's
 * own name.
 * @param {string|null|undefined} words
 */
export function useTabWords(words) {
  const say = useContext(TabWordsContext);
  useEffect(() => {
    if (!say || !words) return undefined;
    say(words);
    return () => say(null);
  }, [say, words]);
}
