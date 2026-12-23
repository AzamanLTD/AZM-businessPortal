// src/components/storefront/StorefrontCanvas.jsx
// ─────────────────────────────────────────────────────────────────────────────
// AZAMAN Business Portal — True 2D Visual Storefront Builder
//
// Layout mutation is intentionally limited to the tile.position patch domain.
// Content/configuration stays in tile.props. The visual interaction layer uses
// the shared Studio drag engine so pointer input, snapping, and connected groups
// remain deterministic and do not create a second layout authority.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useRef, useState, useEffect } from 'react';
import { Trash2, Plus, Image, Info, ShoppingBag, Star, Phone, MapPin, MousePointerClick, Video, BadgePercent, Instagram, BarChart, Hash, Code, Sparkles, Layers, Move } from '@/components/icons';
import { cn } from '@/lib/utils';
import { Button } from '@/components/instrument';
import { STOREFRONT_STUDIO_TOKENS } from '@/lib/storefrontStudioTokens';
import { clampGridPosition, commitGridPosition, connectedGroupIds, gridGeometry, magneticSnap } from '@/lib/storefrontStudioDrag';
import { sectionName } from '@/lib/storefrontLayout';
import { isTilePositionAvailable } from '@/lib/storefrontLayoutCollision';

const WIDGET_ICONS = {
  hero_header: Image,
  quick_info_bar: Info,
  product_grid: ShoppingBag,
  showcase_gallery: Layers,
  review_carousel: Star,
  contact_card: Phone,
  location_map: MapPin,
  action_buttons: MousePointerClick,
  video_player: Video,
  promo_banner: BadgePercent,
  social_feed: Instagram,
  live_stats: BarChart,
  animated_counter: Hash,
  custom_html: Code,
  gradient_hero: Sparkles,
  retail_collection_box: ShoppingBag,
};

const GRID_COLS = STOREFRONT_STUDIO_TOKENS.studio.canvas.gridCols;
const ROW_HEIGHT = STOREFRONT_STUDIO_TOKENS.studio.canvas.rowHeightDp * STOREFRONT_STUDIO_TOKENS.PREVIEW_SCALE;
const GAP = STOREFRONT_STUDIO_TOKENS.studio.canvas.gapDp * STOREFRONT_STUDIO_TOKENS.PREVIEW_SCALE;
const SETTLE_MS = STOREFRONT_STUDIO_TOKENS.snap.settleDurationMs;

const samePosition = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export default function StorefrontCanvas({
  draft, theme, selectedTileId, onSelectTile, onUpdateTile, onRemoveTile, onReorderTiles,
}) {
  const tiles = draft?.layoutJson?.tiles ?? [];
  const canvasRef = useRef(null);
  const dragPreviewRef = useRef({});
  const [dragState, setDragState] = useState(null);
  const [dragPreview, setDragPreview] = useState({});
  const [canvasWidth, setCanvasWidth] = useState(600);

  useEffect(() => {
    const updateWidth = () => {
      if (canvasRef.current) setCanvasWidth(canvasRef.current.offsetWidth);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    if (canvasRef.current) observer.observe(canvasRef.current);
    return () => observer.disconnect();
  }, []);

  const colWidth = (canvasWidth - GAP * (GRID_COLS - 1)) / GRID_COLS;

  const gridToPx = (position = {}) => {
    const box = gridGeometry(canvasWidth, clampGridPosition(position));
    return {
      left: box.left,
      top: box.top,
      width: box.right - box.left,
      height: box.bottom - box.top,
    };
  };

  const clearDrag = useCallback(() => {
    dragPreviewRef.current = {};
    setDragPreview({});
    setDragState(null);
  }, []);

  const startDrag = useCallback((e, tile, mode) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const originalPosition = clampGridPosition({
      ...(tile.position || {}),
      col: tile.position?.col ?? 0,
      row: tile.position?.row ?? 0,
      colSpan: tile.position?.colSpan ?? 4,
      rowSpan: tile.position?.rowSpan ?? 2,
    });
    const groupIds = mode === 'move'
      ? connectedGroupIds(tiles, tile.id, canvasWidth)
      : [tile.id];
    const originalPositions = Object.fromEntries(groupIds.map((id) => {
      const member = tiles.find((candidate) => candidate.id === id);
      return [id, clampGridPosition(member?.position || originalPosition)];
    }));

    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragState({
      tileId: tile.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origCol: originalPosition.col,
      origRow: originalPosition.row,
      origColSpan: originalPosition.colSpan,
      origRowSpan: originalPosition.rowSpan,
      origPosition: originalPosition,
      originalPositions,
      groupIds,
      mode,
    });
    dragPreviewRef.current = originalPositions;
    setDragPreview(originalPositions);
    onSelectTile(tile.id);
  }, [canvasWidth, onSelectTile, tiles]);

  const handlePointerMove = useCallback((e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const deltaX = e.clientX - dragState.startX;
    const deltaY = e.clientY - dragState.startY;

    let nextPreview;
    if (dragState.mode === 'move') {
      const previewCol = dragState.origCol + deltaX / colWidth;
      const previewRow = dragState.origRow + deltaY / (ROW_HEIGHT + GAP);
      const rootPosition = clampGridPosition({
        ...dragState.origPosition,
        col: previewCol,
        row: previewRow,
      });
      const snappedRoot = magneticSnap({
        position: rootPosition,
        tiles,
        tileId: dragState.tileId,
        canvasWidth,
      });
      // Sections that touch move as one: the first to reach an edge stops all.
      const members = Object.values(dragState.originalPositions);
      const colDelta = Math.max(-Math.min(...members.map((m) => m.col)), Math.min(
        snappedRoot.col - dragState.origCol,
        ...members.map((m) => GRID_COLS - m.col - m.colSpan),
      ));
      const rowDelta = Math.max(-Math.min(...members.map((m) => m.row)), snappedRoot.row - dragState.origRow);
      nextPreview = Object.fromEntries(dragState.groupIds.map((id) => {
        const original = dragState.originalPositions[id];
        return [id, clampGridPosition({
          ...original,
          col: original.col + colDelta,
          row: original.row + rowDelta,
        })];
      }));
    } else {
      const newColSpan = Math.max(1, Math.min(
        dragState.origColSpan + Math.round(deltaX / colWidth),
        GRID_COLS - dragState.origCol,
      ));
      const newRowSpan = Math.max(1, dragState.origRowSpan + Math.round(deltaY / (ROW_HEIGHT + GAP)));
      nextPreview = {
        ...dragState.originalPositions,
        [dragState.tileId]: clampGridPosition({
          ...dragState.origPosition,
          colSpan: newColSpan,
          rowSpan: newRowSpan,
        }),
      };
    }

    dragPreviewRef.current = nextPreview;
    setDragPreview(nextPreview);
  }, [canvasWidth, colWidth, dragState, tiles]);

  const finishDrag = useCallback((e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const preview = dragPreviewRef.current;
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // Browser may have released capture already.
    }
    const next = Object.fromEntries(dragState.groupIds.filter((id) => preview[id]).map((id) => [id, commitGridPosition(preview[id])]));
    const changed = Object.keys(next).filter((id) => !samePosition(next[id], commitGridPosition(dragState.originalPositions[id])));
    if (dragState.groupIds.length > 1) {
      // One edit for the whole group. Sent one by one, each was fitted around
      // the others' old places, which pulled the group apart. Where it would
      // lie over another section, it goes back.
      const others = tiles.filter((tile) => !next[tile.id]);
      const fits = Object.values(next).every((position) => isTilePositionAvailable(others, null, position));
      if (changed.length && fits) {
        onReorderTiles(tiles.map((tile) => (next[tile.id] ? { ...tile, position: next[tile.id] } : tile)));
      }
    } else if (changed.length) {
      onUpdateTile(dragState.tileId, { position: next[dragState.tileId] });
    }
    clearDrag();
  }, [clearDrag, dragState, onReorderTiles, onUpdateTile, tiles]);

  const handlePointerCancel = useCallback((e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // Browser may have released capture already.
    }
    clearDrag();
  }, [clearDrag, dragState]);

  const handleCanvasKeyDown = useCallback((e) => {
    const tile = tiles.find((candidate) => candidate.id === selectedTileId);
    if (!tile || dragState) return;

    const directionByKey = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const direction = directionByKey[e.key];
    if (!direction) return;

    e.preventDefault();
    const step = e.shiftKey ? 2 : 1;
    const current = clampGridPosition(tile.position || {});
    const col = Math.max(0, Math.min(
      current.col + direction[0] * step,
      GRID_COLS - current.colSpan,
    ));
    const row = Math.max(0, current.row + direction[1] * step);

    if (col === current.col && row === current.row) return;
    onUpdateTile(tile.id, {
      position: {
        ...current,
        col,
        row,
      },
    });
  }, [tiles, selectedTileId, dragState, onUpdateTile]);

  const maxRow = tiles.reduce((max, t) => {
    const rowEnd = (t.position?.row ?? 0) + (t.position?.rowSpan ?? 2);
    return Math.max(max, rowEnd);
  }, 0);
  const canvasHeight = Math.max(400, maxRow * (ROW_HEIGHT + GAP) + ROW_HEIGHT);

  if (!tiles.length) {
    return (
      <div className="flex flex-col items-center justify-center text-center gap-2 px-6 py-12"
        style={{ border: '1px dashed var(--line-firm)', borderRadius: 'var(--r4)', background: 'var(--surface)' }}>
        <div className="w-11 h-11 mx-auto flex items-center justify-center mb-1"
          style={{ background: 'var(--surface-sunk)', color: 'var(--text-2)', borderRadius: 'var(--r4)' }}>
          <Plus size={20} strokeWidth={1.75} />
        </div>
        <h3 className="i-h3">Start building</h3>
        <p className="i-muted" style={{ margin: 0, maxWidth: 380 }}>
          Add widgets from the left panel to build your storefront layout.
        </p>
        <p className="i-small" style={{ margin: 0 }}>
          Drag tiles to reposition · Drag corners to resize
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <p className="i-small" style={{ margin: 0 }}>
          {tiles.length} tile{tiles.length !== 1 ? 's' : ''} — drag to move, drag corner to resize
        </p>
        <div className="flex items-center gap-2">
          {dragState && <span className="i-small" style={{ color: 'var(--text-2)' }}>Editing locally — release to save</span>}
          <span className="i-small i-num">{GRID_COLS} columns</span>
        </div>
      </div>

      <div
        ref={canvasRef}
        className="relative overflow-hidden"
        style={{
          background: 'var(--surface-sunk)',
          border: '1px solid var(--line)',
          borderRadius: 'var(--r4)',
          height: canvasHeight,
          // The grid the tiles snap to (functional, not decoration).
          backgroundImage: `
            linear-gradient(to right, var(--line) 1px, transparent 1px),
            linear-gradient(to bottom, var(--line) 1px, transparent 1px)
          `,
          backgroundSize: `${colWidth + GAP}px ${ROW_HEIGHT + GAP}px`,
          backgroundPosition: '0 0',
        }}
        tabIndex={0}
        role="application"
        aria-label="Storefront layout canvas. Use arrow keys to nudge the selected tile. Hold Shift for larger steps."
        onKeyDown={handleCanvasKeyDown}
      >
        {tiles.map((tile) => {
          const position = dragPreview[tile.id] || clampGridPosition(tile.position || {});
          const pos = gridToPx(position);
          const isSelected = selectedTileId === tile.id;
          const Icon = WIDGET_ICONS[tile.widgetType] || Layers;
          const isDragging = dragState?.groupIds?.includes(tile.id);
          const compact = Math.round(position.rowSpan) < 2;

          return (
            <div
              key={tile.id}
              data-studio-drag-pointer={dragState?.pointerId ?? ''}
              onPointerDown={(e) => startDrag(e, tile, 'move')}
              onPointerMove={handlePointerMove}
              onPointerUp={finishDrag}
              onPointerCancel={handlePointerCancel}
              onClick={(e) => { e.stopPropagation(); onSelectTile(tile.id); }}
              className={cn(
                'absolute border cursor-move select-none overflow-hidden',
                isDragging && 'opacity-80 z-50',
              )}
              style={{
                left: pos.left,
                top: pos.top,
                width: pos.width,
                height: pos.height,
                background: 'var(--surface)',
                borderRadius: 'var(--r2)',
                borderColor: isSelected ? 'var(--accent-ink)' : 'var(--line)',
                // A selected tile is ringed in the selection colour (a mark, not decoration).
                boxShadow: isSelected ? '0 0 0 1px var(--accent-ink)' : 'none',
                cursor: isDragging ? 'grabbing' : 'grab',
                transition: isDragging ? 'none' : `left ${SETTLE_MS}ms ease-out, top ${SETTLE_MS}ms ease-out, width ${SETTLE_MS}ms ease-out, height ${SETTLE_MS}ms ease-out, box-shadow 150ms ease-out`,
                touchAction: 'none',
              }}
            >
              <div className={cn('flex flex-col h-full', compact ? 'px-3 py-1.5' : 'p-3')}>
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <div className={cn('flex items-center justify-center flex-shrink-0', compact ? 'w-7 h-7' : 'w-8 h-8')}
                    style={{ background: 'var(--surface-sunk)', borderRadius: 'var(--r2)', color: isSelected ? 'var(--accent-ink)' : 'var(--text-2)' }}>
                    <Icon size={16} strokeWidth={1.75} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="truncate" style={{ margin: 0, font: '600 14px/1.35 var(--font)', color: 'var(--text)' }}>
                      {sectionName(tile.widgetType)}
                    </p>
                    {/* A one-row tile has room for its name only. */}
                    {!compact && tile.props?.title && (
                      <p className="i-small truncate" style={{ margin: 0 }}>
                        {tile.props.title}
                      </p>
                    )}
                    {!compact && (
                      <p className="i-small i-num truncate" style={{ margin: 0 }}>
                        {Math.round(position.colSpan)}×{Math.round(position.rowSpan)} · col {Number(position.col).toFixed(2)} row {Number(position.row).toFixed(2)}
                      </p>
                    )}
                  </div>
                  {isSelected && (
                    <Button
                      variant="danger"
                      size="xs"
                      iconOnly
                      icon={Trash2}
                      onClick={(e) => { e.stopPropagation(); onRemoveTile(tile.id); }}
                      className="flex-shrink-0"
                      title="Remove tile"
                      aria-label="Remove tile"
                    />
                  )}
                </div>
              </div>

              {isSelected && (
                <div className="absolute left-0 top-0 bottom-0 w-1" style={{ background: 'var(--accent-ink)' }} />
              )}

              {isSelected && (
                <div
                  onPointerDown={(e) => startDrag(e, tile, 'resize')}
                  className="absolute bottom-0 right-0 w-6 h-6 cursor-se-resize flex items-end justify-end"
                  style={{ touchAction: 'none' }}
                  aria-label="Resize tile"
                >
                  <div className="w-3 h-3 border-r-2 border-b-2 rounded-br-md" style={{ borderColor: 'var(--accent-ink)' }} />
                </div>
              )}

              {isSelected && (
                <div className="absolute -top-2 -left-2 px-1.5 py-0.5 rounded-md flex items-center gap-1"
                  style={{ background: 'var(--accent-ink)', color: 'var(--surface)' }}>
                  <Move size={12} strokeWidth={1.75} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
