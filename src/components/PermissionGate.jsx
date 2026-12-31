// src/components/PermissionGate.jsx
// =============================================================================
// AZM Business Portal — Route-level honest refusal.
//
// Hiding a nav item is not authorization; the backend's requirePermission()
// is. This gate mirrors the server contract for a page whose backend surface
// enforces a known permission key (or is owner-only by design), so that a
// direct URL visit by an operator without the capability gets a CLEAR
// refusal instead of a page that half-renders against 403-ing queries.
//
// Honesty rules (this is UX mirroring, never enforcement):
//   • No confirmed rights yet (first request failed or still
//     loading) → render the page. The server refuses what it must; we never
//     invent a lockout the server did not express.
//   • ownerOnly → the backend surface resolves the business by ownership
//     (_ownedProfile); mirror exactly that, using the authenticated
//     ownership fact, not a role label.
//   • A resolved set without the key → honest refusal screen naming the
//     required capability. No fake "success", no partial UI.
// =============================================================================

import { Lock } from '@/components/icons';
import { usePermission } from '@/hooks/usePermission';

export function AccessRefused({ area, required }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '72px 24px', textAlign: 'center' }}>
      <span aria-hidden style={{ width: 48, height: 48, borderRadius: 'var(--r4)', display: 'grid', placeItems: 'center', marginBottom: 6, background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
        <Lock size={20} strokeWidth={1.75} />
      </span>
      <h2 className="i-h2">
        No access to {area}
      </h2>
      <p className="i-muted" style={{ margin: 0, maxWidth: 448 }}>
        Your account does not have the <strong className="i-strong">{Array.isArray(required) ? required.join(' or ') : required}</strong> right, which
        this page needs. Ask the business owner to give it to you.
      </p>
      <p className="i-small" style={{ margin: '8px 0 0', maxWidth: 448 }}>
        The owner does this under Settings, Team access.
      </p>
    </div>
  );
}

export function PermissionGate({ permission, ownerOnly = false, area, children }) {
  const { hasPermission, status, isOwner, hasConfirmedRights } = usePermission();

  // Unknown permission state: render the page and let the server refuse.
  // A failed permissions fetch must never masquerade as a server refusal.
  // A transient refresh failure must not reopen a page that the last
  // authoritative answer for this person and workplace already refused.
  if (status !== 'resolved' && !hasConfirmedRights) return children;

  if (ownerOnly) {
    return isOwner ? children : <AccessRefused area={area || 'this area'} required="business ownership" />;
  }
  if (permission && !hasPermission(permission, area)) {
    return <AccessRefused area={area || 'this area'} required={permission} />;
  }
  return children;
}

export default PermissionGate;
