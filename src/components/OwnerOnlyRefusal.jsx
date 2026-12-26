// src/components/OwnerOnlyRefusal.jsx
// =============================================================================
// Honest inline state for an owner-only data feed rendered in admin view.
//
// The server resolves these feeds from the business owner's identity and
// refuses them for a scoped admin (403). Rendering "No orders yet" / an
// empty list would be fake empty success — this card states what actually
// happened: a refusal, not an empty business.
//
// The server remains the authorization authority; this is presentation
// honesty only.
// =============================================================================

import { ShieldAlert } from '@/components/icons';

export default function OwnerOnlyRefusal({ label = 'This feed', testId }) {
  return (
    <div data-testid={testId || 'owner-only-refusal'} className="i-banner">
      <ShieldAlert size={18} strokeWidth={1.75} color="var(--hold)" aria-hidden />
      <div className="i-banner__body">
        <div className="i-banner__title">{label}: only the owner sees this</div>
        <div>
          Azaman does not show it to an administrator. That does not mean it is empty.
        </div>
      </div>
    </div>
  );
}
