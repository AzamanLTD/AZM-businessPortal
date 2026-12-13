/**
 * Developer: API keys and webhooks (a preview of what is planned).
 *
 * MOCK-ONLY BY DESIGN. The server's developer API (GET/POST/DELETE
 * /api/developer/api-keys and /webhooks) enforces only authentication, with no
 * business scoping (routes/developerRoutes.js), and is waiting on a security
 * fix. Until then this page is not wired to it and nothing on it may look like
 * a live credential operation (locked by src/test/developer-mock-only.test.jsx):
 *   - every action control is disabled and says why
 *   - no secret strings are generated or shown
 *   - no success feedback exists for something that did not happen
 *   - the preview status is stated at the top
 * `embedded` is Settings drawing it as a tab, under Settings' own head.
 */
import { Clock, Key, Lock, Shield, TriangleAlert, Webhook } from '@/components/icons';
import { Card, CardHead, CardBody, PageHead, Button, Tag } from '@/components/instrument';
import { PAGE_STYLE } from '@/lib/growthShared';

const PREVIEW_NOTE = 'Preview only. The developer API is not connected yet. Nothing on this page creates, changes or revokes real API keys, secrets or webhooks.';
const KEY_SCOPES = ['read:orders', 'write:orders', 'read:products', 'read:finance'];
const WEBHOOK_EVENTS = ['order.created', 'order.completed', 'reservation.confirmed', 'invoice.paid'];

function Unavailable({ label }) {
  return <Button size="sm" icon={Lock} disabled title={PREVIEW_NOTE} aria-label={`${label}, unavailable (preview only)`}>{label}</Button>;
}

function Section({ icon: Icon, title, blurb, items, control, note, noteIcon: NoteIcon }) {
  return (
    <Card>
      <CardHead>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Icon size={16} strokeWidth={1.75} color="var(--text-3)" /><h2 className="i-h3">{title}</h2><Tag>Preview</Tag></div>
      </CardHead>
      <CardBody>
        <div style={{ display: 'grid', gap: 14 }}>
          <p className="i-muted" style={{ margin: 0 }}>{blurb}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {items.map((id) => <span key={id} className="i-code" style={{ padding: '4px 8px', borderRadius: 'var(--r2)', background: 'var(--surface-sunk)', color: 'var(--text-2)', fontSize: 13 }}>{id}</span>)}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            {control}
            <span className="i-small" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><NoteIcon size={16} strokeWidth={1.75} /> {note}</span>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}

export default function Developer({ embedded = false }) {
  return (
    <div className={embedded ? 'i-stack' : undefined} style={embedded ? undefined : PAGE_STYLE}>
      {embedded ? (
        <div className="i-section__head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2 className="i-h2">Developer</h2>
            <span data-testid="preview-badge"><Tag tone="hold">Preview, not live</Tag></span>
          </div>
        </div>
      ) : (
        <PageHead title="Developer" lede="API keys and webhooks for your own integrations, once they are connected." actions={<span data-testid="preview-badge"><Tag tone="hold">Preview, not live</Tag></span>} />
      )}

      <div data-testid="preview-banner" className="i-banner i-banner--hold" role="status">
        <TriangleAlert size={16} strokeWidth={1.75} />
        <div className="i-banner__body">
          <div className="i-banner__title">This page is a preview. Nothing here is live.</div>
          <div style={{ marginTop: 2 }}>{PREVIEW_NOTE} A server security fix is needed before the developer API can be connected; until then this page performs no operations and stores no credentials.</div>
        </div>
      </div>

      <Section
        icon={Key} title="API keys"
        blurb="Once connected, scoped keys will let your integrations call the Azaman API with exactly the rights you give them. Scopes will look like this:"
        items={KEY_SCOPES} control={<Unavailable label="Create API key" />} noteIcon={Clock} note="Available after the developer API security fix"
      />
      <Section
        icon={Webhook} title="Webhooks"
        blurb="Once connected, Azaman will send signed event notifications to your HTTPS addresses. The first events will look like this:"
        items={WEBHOOK_EVENTS} control={<Unavailable label="Add webhook" />} noteIcon={Shield} note="Signing secrets will be issued by the server, never on this page"
      />

      <p className="i-small" style={{ margin: 0 }}>No real API keys, secrets, or webhooks have been created, changed or revoked by this page.</p>
    </div>
  );
}
