// src/components/AdminContextBanner.jsx
// =============================================================================
// Unmistakable admin context indicator, rendered across authenticated pages
// while an admin is scoped to a business:
//
//        Admin view
//        Test Restaurant · Restaurant · Food beverage
//
// In one of Azaman's own testing businesses it says "Testing" instead, for
// everyone who works in it: no money can move there, and an admin may change
// it as its owner would.
//
// Shows the active business name and its actual backend category, carries the
// switch error state (a failed switch leaves the OLD context visible — this
// banner keeps saying so), and provides the return-to-marketplace action.
// =============================================================================

import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { getTypeConfig } from '@/lib/businessTypes';
import { isTestingBusiness } from '@/lib/testingBusiness';
import { Button, Tag } from '@/components/instrument';
import { ShieldCheck, ArrowLeft, RefreshCw, FlaskConical } from '@/components/icons';

// The server's category (FOOD_BEVERAGE) as words (Food beverage).
const asWords = (value) => {
  const words = String(value).replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export default function AdminContextBanner() {
  const { isAdminView, actsAsOwner, bizProfile, switching, switchError, clearSwitchError, selectBusiness } = useAuth();
  const navigate = useNavigate();
  const testing = isTestingBusiness(bizProfile);
  if (!isAdminView && !actsAsOwner && !testing) return null;
  const scoped = isAdminView || actsAsOwner; // an admin who came from the marketplace
  const Icon = testing ? FlaskConical : ShieldCheck;

  const cfg = getTypeConfig(bizProfile);
  const category = asWords(bizProfile?.category || 'OTHER');
  // The portal's name for the kind, and the server's category when it says something more.
  const kind = cfg.label.toLowerCase() === category.toLowerCase() ? cfg.label : `${cfg.label} · ${category}`;

  return (
    <div
      data-testid="admin-context-banner"
      className={testing ? 'i-banner i-banner--hold' : 'i-banner i-banner--cool'}
      style={{ marginBottom: 16, alignItems: 'center', flexWrap: 'wrap' }}
    >
      <Icon size={18} strokeWidth={1.75} aria-hidden style={{ marginTop: 0 }} />
      <div className="i-banner__body" style={{ minWidth: 200 }}>
        <div className="i-banner__title">{!testing ? 'Admin view' : isAdminView ? 'Testing · Admin view' : 'Testing'}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span>{bizProfile?.businessName || '—'}</span>
          <Tag tone="neutral">{kind}</Tag>
        </div>
        {testing && (
          <div data-testid="testing-business-note" className="i-small" style={{ marginTop: 4 }}>
            {isAdminView
              ? 'This is one of Azaman’s own testing businesses. Your admin role can look but not change it.'
              : `This is one of Azaman’s own testing businesses. Everything works except payments: no money can move here.${actsAsOwner ? ' Changes show in the app and are recorded under your name.' : ''}`}
          </div>
        )}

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

      {scoped && (
        <Button
          size="sm"
          icon={ArrowLeft}
          data-testid="return-to-marketplace"
          onClick={() => { clearSwitchError(); selectBusiness(null); navigate('/admin-marketplace'); }}
        >
          Return to marketplace
        </Button>
      )}
    </div>
  );
}
