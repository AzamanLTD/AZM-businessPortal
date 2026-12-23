import { useEffect, useCallback, useMemo, useRef } from 'react';
import { MAX_ROW_SPAN, inReadingOrder, moveSection, sectionName } from '@/lib/storefrontLayout';

export default function KeyboardTileManager({
  tiles, selectedTileId, onSelectTile, onUpdateTile, onRemoveTile, onReorderTiles, onOpenConfig, children,
}) {
  const containerRef = useRef(null);
  // Up and Down go through the sections as they are read on the page.
  const order = useMemo(() => inReadingOrder(tiles), [tiles]);
  const place = order.findIndex((t) => t.id === selectedTileId);

  const moveTile = useCallback((direction) => {
    const moved = selectedTileId && moveSection(tiles, selectedTileId, direction === 'up' ? -1 : 1);
    if (moved) onReorderTiles(moved);
  }, [tiles, selectedTileId, onReorderTiles]);

  const resizeTile = useCallback((axis, delta) => {
    if (!selectedTileId) return;
    const tile = tiles.find(t => t.id === selectedTileId);
    if (!tile) return;
    const pos = tile.position;
    if (axis === 'height') {
      const newRowSpan = Math.max(1, Math.min(MAX_ROW_SPAN, pos.rowSpan + delta));
      if (newRowSpan === pos.rowSpan) return;
      onUpdateTile(selectedTileId, { position: { ...pos, rowSpan: newRowSpan } });
    } else {
      const newColSpan = Math.max(1, Math.min(4, pos.colSpan + delta));
      if (newColSpan === pos.colSpan) return;
      onUpdateTile(selectedTileId, { position: { ...pos, colSpan: newColSpan } });
    }
  }, [tiles, selectedTileId, onUpdateTile]);

  const navigateTile = useCallback((direction) => {
    const next = place < 0 ? order[0] : order[place + (direction === 'next' ? 1 : -1)];
    if (next) onSelectTile(next.id);
  }, [order, place, onSelectTile]);

  const handleKeyDown = useCallback((e) => {
    // The nested canvas has its own nudge keys. Leave its events and
    // native controls alone, including Tab and Shift+Tab.
    if (e.target !== containerRef.current || e.defaultPrevented) return;

    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) moveTile('up');
        else if (e.shiftKey) resizeTile('height', -1);
        else navigateTile('prev');
        break;
      case 'ArrowDown':
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) moveTile('down');
        else if (e.shiftKey) resizeTile('height', 1);
        else navigateTile('next');
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (e.shiftKey) resizeTile('width', -1);
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (e.shiftKey) resizeTile('width', 1);
        break;
      case 'Delete':
      case 'Backspace':
        if (selectedTileId) {
          e.preventDefault();
          onRemoveTile(selectedTileId);
        }
        break;
      case 'Enter':
        if (selectedTileId) {
          e.preventDefault();
          onOpenConfig();
        }
        break;
      case 'Escape':
        onSelectTile(null);
        break;
    }
  }, [selectedTileId, navigateTile, moveTile, resizeTile, onRemoveTile, onOpenConfig, onSelectTile]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.addEventListener('keydown', handleKeyDown);
    container.setAttribute('tabindex', '0');
    return () => container.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  return (
    <div role="group" aria-label="Select a section with Up or Down. Tab moves to the canvas." ref={containerRef} className="outline-none focus:ring-2 focus:ring-[color:var(--accent-ink)] rounded-[var(--r4)]">
      <p className="sr-only" aria-live="polite">
        {place >= 0 ? `${sectionName(order[place].widgetType)} selected, section ${place + 1} of ${order.length}` : ''}
      </p>
      {selectedTileId && (
        <div className="i-small mb-3 flex items-center gap-x-2 gap-y-1.5 flex-wrap">
          <kbd className="i-kbd">Up / Down</kbd>
          <span>navigate</span>
          <kbd className="i-kbd">Ctrl + Up / Down</kbd>
          <span>move</span>
          <kbd className="i-kbd">Shift+←→</kbd>
          <span>resize</span>
          <kbd className="i-kbd">Del</kbd>
          <span>remove</span>
          <kbd className="i-kbd">Esc</kbd>
          <span>deselect</span>
        </div>
      )}
      {children}
    </div>
  );
}
