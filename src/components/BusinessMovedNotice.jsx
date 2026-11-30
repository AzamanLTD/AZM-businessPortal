// src/components/BusinessMovedNotice.jsx
// =============================================================================
// Said on every page when the server began answering for another of the
// person's businesses than the one they were looking at (AuthContext
// loadProfile). The pages now show the new business; this says which, and
// why, until the person has read it.
// =============================================================================

import { useAuth } from '@/lib/AuthContext';
import { Button } from '@/components/instrument';
import { ArrowLeftRight } from 'lucide-react';

export default function BusinessMovedNotice() {
  const { businessMoved, clearBusinessMoved } = useAuth() || {};
  if (!businessMoved) return null;
  return (
    <div
      role="status"
      data-testid="business-moved-notice"
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap',
        padding: '10px 14px', marginBottom: 16,
        borderRadius: 'var(--r3)',
        background: 'color-mix(in oklch, var(--warn, var(--accent)) 10%, transparent)',
        border: '1px solid color-mix(in oklch, var(--warn, var(--accent)) 30%, transparent)',
      }}
    >
      <ArrowLeftRight size={14} color="var(--text-2)" style={{ flex: 'none', marginTop: 2 }} />
      <p style={{ flex: 1, minWidth: 220, margin: 0, fontSize: 12.5, lineHeight: 1.55, color: 'var(--text)' }}>
        <strong>You are now working in {businessMoved.toName}</strong>, not {businessMoved.fromName}.
        {' '}Azaman's server chose it: when you own more than one business it opens one of them, and
        choosing which is not possible yet. Everything on screen now belongs to {businessMoved.toName}.
      </p>
      <Button variant="ghost" size="sm" onClick={() => clearBusinessMoved?.()}>Understood</Button>
    </div>
  );
}
