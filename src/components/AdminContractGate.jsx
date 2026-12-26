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

function RefusalCard({ route, contract }) {
  return (
    <div data-testid={`admin-refusal-${route.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`} style={{ maxWidth: 640, margin: '48px auto' }}>
      <Card>
        <div style={{ padding: '32px 28px', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 10 }}>
          <span aria-hidden style={{ width: 48, height: 48, borderRadius: 'var(--r4)', background: 'var(--surface-sunk)', color: 'var(--text-2)', display: 'grid', placeItems: 'center', marginBottom: 6 }}>
            <ShieldAlert size={20} strokeWidth={1.75} />
          </span>
          <h2 className="i-h2">
            {contract.level === 'unverified' && 'Not open to administrators yet'}
            {contract.level === 'mock-only' && 'This page is not ready yet'}
            {(contract.level === 'owner-only') && 'Only the owner sees this page'}
          </h2>
          <p className="i-text" style={{ margin: 0, maxWidth: 520 }}>
            {contract.reason ? contract.reason
              : contract.level === 'unverified' ? 'Nobody has checked yet that this page shows the right business to an administrator, so it stays closed.'
                : contract.level === 'mock-only' ? 'It does not keep anything yet, so there is nothing to show.'
                  : 'What is on this page belongs to the business owner, and Azaman does not show it to an administrator. That does not mean it is empty.'}
          </p>
          {contract.ownerOnly?.length > 0 && (
            <p className="i-small" style={{ margin: 0 }}>
              Only for the owner: {contract.ownerOnly.join(', ')}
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
        <div className="i-banner__title">You see part of this page</div>
        <div>
          Only the owner sees <span className="i-strong">{(contract.ownerOnly || []).join(', ')}</span>. Those
          parts are not empty, they are not shown to an administrator. Everything else works.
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
