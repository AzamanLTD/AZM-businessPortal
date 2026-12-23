// src/components/AdminContractGate.jsx
// =============================================================================
// Route-level honesty for admin business view.
//
// In admin view (a genuine ADMIN scoped to a business via
// x-admin-business-id), the server only authorizes a SUBSET of the portal's
// data surfaces (see src/lib/adminContract.js). This gate renders each route
// according to its verified contract:
//
//   supported  → render the page as-is.
//   mixed      → render the page with a prominent limitation banner naming
//                exactly which surfaces on it are owner-only. The admin-capable
//                parts still work; the owner-only parts surface honest server
//                refusals, never fabricated empty success.
//   owner-only → refuse the route with a full-page explanation. Rendering the
//                page would produce 403s dressed up as empty lists.
//   mock-only  → refuse with an explanation that the page has no live backend
//                and stays a preview until the separate backend security task.
//
// The server remains the authority: this gate is UX honesty, not an
// authorization boundary. Every request still carries the JWT and the
// x-admin-business-id header the server independently validates.
// =============================================================================

import { useAuth } from '@/lib/AuthContext';
import { adminContractFor, adminRouteRenderable } from '@/lib/adminContract';
import { Card } from '@/components/instrument';
import { Link, useLocation } from 'react-router-dom';
import { ShieldAlert, ArrowLeft, Info } from '@/components/icons';

// Codes (a file, a header) in the code face, quiet.
const code = { color: 'var(--text-2)' };

function RefusalCard({ route, contract }) {
  return (
    <div data-testid={`admin-refusal-${route.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`} style={{ maxWidth: 640, margin: '48px auto' }}>
      <Card>
        <div style={{ padding: '32px 28px', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 10 }}>
          <span aria-hidden style={{ width: 48, height: 48, borderRadius: 'var(--r4)', background: 'var(--surface-sunk)', color: 'var(--text-2)', display: 'grid', placeItems: 'center', marginBottom: 6 }}>
            <ShieldAlert size={20} strokeWidth={1.75} />
          </span>
          <h2 className="i-h2">
            {contract.level === 'unverified' && 'Not yet certified for cross-business viewing'}
            {contract.level === 'mock-only' && 'Developer tools are a preview only'}
            {(contract.level === 'owner-only') && 'Not available in admin view'}
          </h2>
          <p className="i-text" style={{ margin: 0, maxWidth: 520 }}>
            {contract.reason ? contract.reason : contract.level === 'unverified' ? (
              <>
                This route has not been verified against the backend admin contract yet. Until a
                route is certified (in <code className="i-code" style={code}>src/lib/adminContract.js</code>), admin view fails
                closed: it is never rendered as if it were supported. Certify the route against
                the actual server behavior, then add it to the contract map.
              </>
            ) : contract.level === 'mock-only' ? (
              <>
                The Developer page has no live backend in the current server contract — API keys and
                webhooks are client-side previews only. Wiring it to the developer endpoints is a
                separate backend security task (tenant isolation) and is deliberately out of scope here.
              </>
            ) : (
              <>
                Every data feed on this page is resolved from the business owner's own identity by the
                server. An admin business scope (<code className="i-code" style={code}>x-admin-business-id</code>) is not honored for
                these endpoints, and the server refuses them — showing the page would only dress those
                refusals up as empty data.
              </>
            )}
          </p>
          {contract.ownerOnly?.length > 0 && (
            <p className="i-small" style={{ margin: 0 }}>
              Owner-only surfaces: {contract.ownerOnly.join(', ')}
            </p>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 10 }}>
            <Link to="/admin-marketplace" className="i-btn i-btn--sm">
              <ArrowLeft size={14} strokeWidth={2} aria-hidden />Back to marketplace overview
            </Link>
            <Link to="/" className="i-btn i-btn--ghost i-btn--sm">Back to dashboard</Link>
          </div>
        </div>
      </Card>
    </div>
  );
}

function LimitationBanner({ route, contract }) {
  return (
    <div data-testid={`admin-limitation-${route.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`}
      className="i-banner i-banner--hold" style={{ marginBottom: 16 }}>
      <Info size={18} strokeWidth={1.75} aria-hidden />
      <div className="i-banner__body">
        <div className="i-banner__title">Admin view limitation</div>
        <div>
          Parts of this page resolve data from the business owner's identity and are refused by the
          server in admin scope: <span className="i-strong">{(contract.ownerOnly || []).join(', ')}</span>.
          Those parts surface the server's refusals below — the server stays the authority — and they
          are never presented as this business being empty. No admin-capable section is affected.
        </div>
      </div>
    </div>
  );
}

export default function AdminContractGate({ route, children }) {
  const { isAdminView } = useAuth();
  const location = useLocation();
  if (!isAdminView) return children;

  const contract = adminContractFor(route || location.pathname);
  const path = route || location.pathname;
  // Fail closed: only the two EXPLICIT renderable levels render the page.
  // owner-only, mock-only and the default 'unverified' all refuse — an
  // unclassified route can never render as if it were supported.
  if (adminRouteRenderable(contract)) {
    if (contract.level === 'mixed') {
      return (
        <>
          <LimitationBanner route={path} contract={contract} />
          {children}
        </>
      );
    }
    return children; // level === 'supported'
  }
  return <RefusalCard route={path} contract={contract} />;
}
