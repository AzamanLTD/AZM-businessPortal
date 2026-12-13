// src/components/AdminContextBanner.jsx
// =============================================================================
// Unmistakable admin context indicator, rendered across authenticated pages
// while an admin is scoped to a business:
//
//        Admin view
//        Test Restaurant · Restaurant · Food beverage
//
// Shows the active business name and its actual backend category, carries the
// switch error state (a failed switch leaves the OLD context visible — this
// banner keeps saying so), and provides the return-to-marketplace action.
// =============================================================================

import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { getTypeConfig } from '@/lib/businessTypes';
import { Button, Tag } from '@/components/instrument';
import { ShieldCheck, ArrowLeft, RefreshCw } from '@/components/icons';

// The server's category (FOOD_BEVERAGE) as words (Food beverage).
const asWords = (value) => {
  const words = String(value).replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export default function AdminContextBanner() {
  const { isAdminView, bizProfile, switching, switchError, clearSwitchError, selectBusiness } = useAuth();
  const navigate = useNavigate();
  if (!isAdminView) return null;

  const cfg = getTypeConfig(bizProfile?.category);
  const category = asWords(bizProfile?.category || 'OTHER');
  // The portal's name for the kind, and the server's category when it says something more.
  const kind = cfg.label.toLowerCase() === category.toLowerCase() ? cfg.label : `${cfg.label} · ${category}`;

  return (
    <div
      data-testid="admin-context-banner"
      className="i-banner i-banner--cool"
      style={{ marginBottom: 16, alignItems: 'center', flexWrap: 'wrap' }}
    >
      <ShieldCheck size={18} strokeWidth={1.75} aria-hidden style={{ marginTop: 0 }} />
      <div className="i-banner__body" style={{ minWidth: 200 }}>
        <div className="i-banner__title">Admin view</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span>{bizProfile?.businessName || '—'}</span>
          <Tag tone="neutral">{kind}</Tag>
        </div>

        {switching && (
          <div data-testid="admin-banner-switching" className="i-small" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
            <RefreshCw size={14} strokeWidth={1.75} className="animate-spin" aria-hidden />
            {switching.waitingForMutations
              ? 'Waiting for in-progress business operations…'
              : `Switching to ${switching.targetName}…`}
          </div>
        )}

        {switchError && !switching && (
          <div data-testid="admin-banner-switch-error" style={{ marginTop: 4, color: 'var(--stop)' }}>
            Could not switch to {switchError.targetName} — still viewing {bizProfile?.businessName}
          </div>
        )}
      </div>

      <Button
        size="sm"
        icon={ArrowLeft}
        data-testid="return-to-marketplace"
        onClick={() => { clearSwitchError(); selectBusiness(null); navigate('/admin-marketplace'); }}
      >
        Return to marketplace
      </Button>
    </div>
  );
}
