/**
 * The menu's sections, in the order guests see them. Choosing one shows its
 * items; someone who may change the menu can add, rename, move and remove
 * them. Item counts come from the loaded product list (the server's own
 * section list carries only the items that are on sale), and are left out
 * when that list did not load.
 */
import { ChevronDown, ChevronUp, Clock, Pencil, Plus, Trash2 } from 'lucide-react';

import { Button, Card, CardBody, CardHead, Skel } from '@/components/instrument';
import { NO_SECTION } from '@/lib/productsModel';

function Row({ on, name, count, hours, onSelect, children, testId }) {
  return (
    <div data-testid={testId} style={{ display: 'flex', alignItems: 'center', gap: 2, borderRadius: 'var(--r3)', background: on ? 'var(--accent-soft)' : 'transparent' }}>
      <button
        type="button" aria-pressed={on} onClick={onSelect}
        style={{
          flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 10px',
          border: 0, background: 'transparent', cursor: 'pointer', textAlign: 'left', color: on ? 'var(--accent-ink)' : 'var(--text)',
        }}
      >
        <span style={{ minWidth: 0 }}>
          <span style={{ display: 'block', font: '600 13px/1.3 var(--font)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
          {hours && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-3)' }}>
              <Clock size={11} /> {hours}
            </span>
          )}
        </span>
        {count != null && <span className="i-num" style={{ fontSize: 12, color: 'var(--text-3)', flex: 'none' }}>{count}</span>}
      </button>
      {children}
    </div>
  );
}

export default function ProductSectionsPanel({
  state, failure, sections, totalSections = sections.length, counts, allCount, looseCount, selected, onSelect, canEdit, busy, onAdd, onEdit, onRemove, onMove,
}) {
  return (
    <Card data-testid="sections-panel">
      <CardHead style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span>Sections</span>
        {canEdit && state === 'ready' && <Button size="xs" variant="ghost" icon={Plus} onClick={onAdd}>Add</Button>}
      </CardHead>
      <CardBody style={{ padding: 8, display: 'grid', gap: 2 }}>
        {state === 'loading' ? (
          [0, 1, 2, 3].map((i) => <Skel key={i} h={34} style={{ margin: '3px 4px' }} />)
        ) : state === 'failed' ? (
          failure
        ) : (
          <>
            <Row on={!selected} name="All items" count={allCount} onSelect={() => onSelect('')} />
            {sections.map((s, i) => (
              <Row
                key={s.id} testId={`section-${s.id}`} on={selected === s.id} name={s.name} count={counts ? (counts[s.id] || 0) : null}
                hours={s.availableFrom && s.availableTo ? `${s.availableFrom} to ${s.availableTo}` : null}
                onSelect={() => onSelect(s.id)}
              >
                {canEdit && (
                  <span style={{ display: 'flex', flex: 'none' }}>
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
              <div data-testid="sections-empty" style={{ padding: '10px 10px 6px', fontSize: 12.5, color: 'var(--text-3)', lineHeight: 1.5 }}>
                {totalSections > 0
                  ? 'No sections for this branch.'
                  : 'No sections yet. Sections group the menu, such as Starters, Mains and Drinks.'}
                {canEdit && totalSections === 0 && <div style={{ marginTop: 8 }}><Button size="xs" icon={Plus} onClick={onAdd}>Add a section</Button></div>}
              </div>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
