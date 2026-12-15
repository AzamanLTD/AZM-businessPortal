/**
 * The menu's sections, in the order guests see them (in a shop, the store
 * page's shelves). Choosing one shows its items; someone who may change the
 * menu can add, rename, move (buttons, or dragging a row onto another) and
 * remove them, and pick one featured shelf, shown first on the store page. Item counts come from the loaded product list (the server's own
 * section list carries only the items that are on sale), and are left out
 * when that list did not load.
 */
import { useState } from 'react';
import { ChevronDown, ChevronUp, Clock, GripVertical, Pencil, Plus, Star, Trash2 } from '@/components/icons';

import { Button, Card, CardBody, CardHead, Skel, Tag } from '@/components/instrument';
import { NO_SECTION } from '@/lib/productsModel';

function Row({ on, name, count, hours, featured, onSelect, children, testId, drag, over }) {
  return (
    <div
      data-testid={testId} data-drop-target={over || undefined} {...drag}
      style={{
        display: 'flex', alignItems: 'center', gap: 2, borderRadius: 'var(--r2)', background: on ? 'var(--accent-soft)' : 'transparent',
        outline: over ? '2px solid var(--accent)' : undefined, outlineOffset: -2,
      }}
    >
      {drag && <span aria-hidden title="Drag to reorder" style={{ display: 'grid', placeItems: 'center', width: 20, flex: 'none', cursor: 'grab', color: 'var(--text-3)' }}><GripVertical size={14} strokeWidth={1.75} /></span>}
      <button
        type="button" aria-pressed={on} onClick={onSelect}
        style={{
          flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 40, padding: '8px 10px',
          border: 0, borderRadius: 'var(--r2)', background: 'transparent', cursor: 'pointer', textAlign: 'left', color: on ? 'var(--accent-ink)' : 'var(--text)',
        }}
      >
        <span style={{ minWidth: 0, display: 'grid', gap: 2 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <span style={{ display: 'block', font: '500 14px/1.35 var(--font)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
            {featured && <Tag tone="go">Featured</Tag>}
          </span>
          {hours && (
            <span className="i-small" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Clock size={13} strokeWidth={1.75} aria-hidden /> {hours}
            </span>
          )}
        </span>
        {count != null && <span className="i-count" style={{ flex: 'none' }}>{count}</span>}
      </button>
      {children}
    </div>
  );
}

export default function ProductSectionsPanel({
  state, failure, sections, totalSections = sections.length, counts, allCount, looseCount, selected, onSelect, canEdit, busy, onAdd, onEdit, onRemove, onMove, onDropOn, onFeature,
}) {
  // Dragging is for the pointer; the arrows on each row do the same with the keyboard.
  const [dragging, setDragging] = useState(null);
  const [over, setOver] = useState(null);
  const dragFor = (section) => (canEdit && onDropOn && !busy ? {
    draggable: true,
    onDragStart: (e) => { setDragging(section.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', section.id); },
    onDragOver: (e) => { if (dragging && dragging !== section.id) { e.preventDefault(); setOver(section.id); } },
    onDragLeave: () => setOver((o) => (o === section.id ? null : o)),
    onDrop: (e) => { e.preventDefault(); const from = dragging; setDragging(null); setOver(null); if (from && from !== section.id) onDropOn(from, section.id); },
    onDragEnd: () => { setDragging(null); setOver(null); },
  } : undefined);
  return (
    <Card data-testid="sections-panel">
      <CardHead>
        <span>Sections</span>
        {canEdit && state === 'ready' && <Button size="sm" variant="ghost" icon={Plus} onClick={onAdd}>Add a section</Button>}
      </CardHead>
      <CardBody style={{ padding: 8, display: 'grid', gap: 2 }}>
        {state === 'loading' ? (
          [0, 1, 2, 3].map((i) => <Skel key={i} h={36} style={{ margin: '3px 4px' }} />)
        ) : state === 'failed' ? (
          failure
        ) : (
          <>
            <Row on={!selected} name="All items" count={allCount} onSelect={() => onSelect('')} />
            {sections.map((s, i) => (
              <Row
                key={s.id} testId={`section-${s.id}`} on={selected === s.id} name={s.name} count={counts ? (counts[s.id] || 0) : null}
                hours={s.availableFrom && s.availableTo ? `${s.availableFrom} to ${s.availableTo}` : null}
                featured={s.isFeatured === true}
                onSelect={() => onSelect(s.id)} drag={dragFor(s)} over={over === s.id}
              >
                {canEdit && (
                  <span style={{ display: 'flex', flex: 'none' }}>
                    {onFeature && (
                      <Button
                        size="xs" variant="ghost" iconOnly icon={Star} aria-pressed={s.isFeatured === true}
                        aria-label={s.isFeatured ? `Stop featuring ${s.name}` : `Feature ${s.name} first on the store page`}
                        disabled={busy} onClick={() => onFeature(s, !s.isFeatured)}
                      />
                    )}
                    <Button size="xs" variant="ghost" iconOnly icon={ChevronUp} aria-label={`Move ${s.name} up`} disabled={busy || i === 0} onClick={() => onMove(s, 'up')} />
                    <Button size="xs" variant="ghost" iconOnly icon={ChevronDown} aria-label={`Move ${s.name} down`} disabled={busy || i === sections.length - 1} onClick={() => onMove(s, 'down')} />
                    <Button size="xs" variant="ghost" iconOnly icon={Pencil} aria-label={`Edit ${s.name}`} onClick={() => onEdit(s)} />
                    <Button size="xs" variant="ghost" iconOnly icon={Trash2} aria-label={`Remove ${s.name}`} onClick={() => onRemove(s)} />
                  </span>
                )}
              </Row>
            ))}
            {looseCount > 0 && (
              <Row on={selected === NO_SECTION} name="Not in a section" count={looseCount} onSelect={() => onSelect(NO_SECTION)} />
            )}
            {sections.length === 0 && (
              <div data-testid="sections-empty" className="i-small" style={{ padding: '10px 10px 6px' }}>
                {totalSections > 0
                  ? 'No sections for this branch.'
                  : 'No sections yet. Sections group the menu, such as Starters, Mains and Drinks.'}
                {canEdit && totalSections === 0 && <div style={{ marginTop: 10 }}><Button size="sm" icon={Plus} onClick={onAdd}>Add a section</Button></div>}
              </div>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
