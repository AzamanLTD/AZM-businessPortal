import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { PaneActiveContext } from '@/lib/paneActive';
import { KeyScope, useKey, useSequence } from '@/lib/keys';

// Pages stay open on the desk when another is brought forward. A folded page
// cannot be clicked or tabbed into, but a listener on the whole window still
// hears every key. These hold the rule that a folded page is deaf.

function Listener({ onKey, onSeq }) {
  useKey('list', 'x', onKey);
  useSequence(['g', 'd'], onSeq);
  return null;
}

const mount = (active, handlers) => render(
  <PaneActiveContext.Provider value={active}>
    <KeyScope id="list"><Listener {...handlers} /></KeyScope>
  </PaneActiveContext.Provider>,
);

describe('shortcuts', () => {
  it('reach the page in use', () => {
    const onKey = vi.fn(); const onSeq = vi.fn();
    mount(true, { onKey, onSeq });
    fireEvent.keyDown(document, { key: 'x' });
    fireEvent.keyDown(document, { key: 'g' });
    fireEvent.keyDown(document, { key: 'd' });
    expect(onKey).toHaveBeenCalledTimes(1);
    expect(onSeq).toHaveBeenCalledTimes(1);
  });

  it('do not reach a folded page', () => {
    const onKey = vi.fn(); const onSeq = vi.fn();
    mount(false, { onKey, onSeq });
    fireEvent.keyDown(document, { key: 'x' });
    fireEvent.keyDown(document, { key: 'g' });
    fireEvent.keyDown(document, { key: 'd' });
    expect(onKey).not.toHaveBeenCalled();
    expect(onSeq).not.toHaveBeenCalled();
  });

  it('come back when the page is opened again', () => {
    const onKey = vi.fn();
    const view = mount(false, { onKey, onSeq: vi.fn() });
    view.rerender(
      <PaneActiveContext.Provider value>
        <KeyScope id="list"><Listener onKey={onKey} onSeq={vi.fn()} /></KeyScope>
      </PaneActiveContext.Provider>,
    );
    fireEvent.keyDown(document, { key: 'x' });
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it('a sequence with nothing to do is not listened for at all', () => {
    // The old shell asked for g-d with no handler; pressing it threw.
    function Bare() { useSequence(['g', 'd']); return null; }
    render(<Bare />);
    expect(() => {
      fireEvent.keyDown(document, { key: 'g' });
      fireEvent.keyDown(document, { key: 'd' });
    }).not.toThrow();
  });
});

describe('every page that listens for keys beyond itself asks whether it is in use', () => {
  // The frame's own listeners (the desk, the jump palette) are meant to hear
  // everything; so is the shortcut library, which does the asking for its callers.
  const FRAME = ['components/desk/', 'lib/command.jsx', 'lib/keys.jsx', 'components/CommandPalette.jsx'];
  const GLOBAL_KEYS = /\b(?:window|document)\.addEventListener\(\s*['"]key(?:down|up|press)['"]/;

  const files = [];
  const walk = (dir) => readdirSync(dir).forEach((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(jsx?|tsx?)$/.test(name) && !/\.test\./.test(name)) files.push(path);
  });
  walk(join(process.cwd(), 'src'));

  const listeners = files
    .map((path) => ({ rel: relative(join(process.cwd(), 'src'), path).replace(/\\/g, '/'), text: readFileSync(path, 'utf8') }))
    .filter(({ rel, text }) => GLOBAL_KEYS.test(text) && !FRAME.some((f) => rel.startsWith(f) || rel === f));

  it('finds the pages that do', () => {
    expect(listeners.map((l) => l.rel).sort()).toEqual([
      'components/PhonePreview.jsx',
      'components/storefront/StorefrontStudioV2.jsx',
      'pages/StorefrontEditor.jsx',
    ]);
  });

  it.each(listeners.map((l) => [l.rel, l.text]))('%s', (_rel, text) => {
    expect(text).toMatch(/usePaneActive\(\)/);
    expect(text).toMatch(/if \(!inUse\) return undefined;/);
  });
});
