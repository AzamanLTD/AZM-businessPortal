// src/components/BusinessMovedNotice.jsx
// =============================================================================
// Said on every page when the server began answering for another of the
// person's businesses than the one they were looking at (AuthContext
// loadProfile). The pages now show the new business; this says which, and
// why, until the person has read it.
// =============================================================================

import { useAuth } from '@/lib/AuthContext';
import { Button } from '@/components/instrument';
import { ArrowLeftRight } from '@/components/icons';

export default function BusinessMovedNotice() {
  const { businessMoved, clearBusinessMoved } = useAuth() || {};
  if (!businessMoved) return null;
  return (
    <div
      role="status"
      data-testid="business-moved-notice"
      className="i-banner i-banner--cool"
      style={{ marginBottom: 16, flexWrap: 'wrap' }}
    >
      <ArrowLeftRight size={18} strokeWidth={1.75} aria-hidden />
      <div className="i-banner__body" style={{ minWidth: 220 }}>
        <div className="i-banner__title">You are now working in {businessMoved.toName}, not {businessMoved.fromName}</div>
        <p style={{ margin: 0 }}>
          Azaman's server chose it: when you own more than one business it opens one of them, and
          choosing which is not possible yet. Everything on screen now belongs to {businessMoved.toName}.
        </p>
      </div>
      <Button size="sm" onClick={() => clearBusinessMoved?.()}>Understood</Button>
    </div>
  );
}
