// src/pages/AdminMarketplace.jsx
// =============================================================================
// Marketplace Overview — the admin's landing surface after login.
//
// A fresh admin login NEVER auto-selects a business (AuthContext guarantees
// this); this page presents every registered business grouped by its actual
// backend category, with identifying details and an explicit selection
// action. Selection is a controlled context transition (see AuthContext):
// the page disables its actions while a transition is running and reports
// failed loads honestly instead of falling back to stale data.
// =============================================================================

import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { getTypeConfig } from '@/lib/businessTypes';
import { isTestingBusiness } from '@/lib/testingBusiness';
import { Card, Button, Tag, Input, PageHead, StatCard, Empty } from '@/components/instrument';
import { Search, MapPin, ShieldAlert, RefreshCw } from '@/components/icons';
import { PAGE_STYLE } from '@/lib/growthShared';
import TestingPlaces from '@/components/desk/TestingPlaces';

const CATEGORY_ORDER = [
  'FOOD_BEVERAGE', 'REAL_ESTATE', 'LOGISTICS', 'RETAIL',
  'FREELANCE_SERVICES', 'HOSPITALITY', 'TECHNOLOGY', 'EDUCATION',
  'HEALTH_WELLNESS', 'ENTERTAINMENT', 'FINANCIAL_SERVICES', 'OTHER',
];
// Verification, as a status in words.
const KYB_TONE = { VERIFIED: 'go', PENDING: 'hold', REJECTED: 'stop', UNVERIFIED: 'neutral' };
const KYB_LABEL = { VERIFIED: 'Verified', PENDING: 'Under review', REJECTED: 'Rejected', UNVERIFIED: 'Not started' };
const sentence = (s) => { const t = String(s || '').replace(/_/g, ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
// A code (an AZ ID, a server category) in the code face, never under 13px.
const CODE = { color: 'var(--text-2)', fontSize: 13 };
// The kind of business, in sentence case ("Transit & transport").
const typeLabel = (category) => sentence(getTypeConfig(category).label);

export default function AdminMarketplace() {
  const { adminBusinesses, adminContactsHidden, selectedBusinessId, selectBusiness, switching, switchError, clearSwitchError, reloadAdminBusinesses } = useAuth();
  // An admin role without users.view gets the list without owner contact
  // details (the server says contactsHidden): nothing here needs them, and
  // the page does not offer to search by them.
  const contactsHidden = adminContactsHidden === true;
  // The admin portal links here with one business already asked for.
  const [params] = useSearchParams();
  const [search, setSearch] = useState(() => params.get('find') || '');
  const navigate = useNavigate();

  const businesses = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return adminBusinesses || [];
    return (adminBusinesses || []).filter(b =>
      b.businessName?.toLowerCase().includes(q) ||
      b.bizId?.toLowerCase().includes(q) ||
      b.category?.toLowerCase().includes(q) ||
      b.azamanId?.toLowerCase().includes(q) ||
      b.user?.email?.toLowerCase().includes(q)
    );
  }, [adminBusinesses, search]);

  // Group by the ACTUAL backend category — every category the API returns
  // gets a group, including ones outside the four "headline" verticals.
  const grouped = useMemo(() => {
    const groups = new Map();
    for (const b of businesses) {
      const cat = b.category || 'OTHER';
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(b);
    }
    return [...groups.entries()].sort((a, b) => {
      const ia = CATEGORY_ORDER.indexOf(a[0]), ib = CATEGORY_ORDER.indexOf(b[0]);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) || a[0].localeCompare(b[0]);
    });
  }, [businesses]);

  const stats = useMemo(() => {
    const byCat = {};
    for (const b of adminBusinesses || []) {
      const cat = b.category || 'OTHER';
      byCat[cat] = (byCat[cat] || 0) + 1;
    }
    return byCat;
  }, [adminBusinesses]);

  const handleSelect = (b) => {
    if (switching) return; // a controlled transition is already in progress
    clearSwitchError();
    // enterAfterSwitch records the dashboard-entry intent in the AUTH
    // contract (AuthContext.pendingEntry). This page does not hold the
    // intent itself: the switching gate unmounts this component while a
    // switch is in flight (including one deferred behind running
    // mutations), and AppRoutes honours the intent only after the switch
    // commits — so the entry survives the unmount and can never fire on a
    // failed, superseded or merely-started switch.
    selectBusiness(b.id, { targetName: b.businessName, enterAfterSwitch: true });
  };

  return (
    <div data-testid="admin-marketplace" style={PAGE_STYLE}>
      <div data-testid="marketplace-header">
        <PageHead title="Marketplace overview" lede="Select a business to look in on its portal. In one of Azaman's testing businesses you can work as its owner would." />
      </div>

      {/* Honest error states — never silent fallbacks to stale data */}
      {switchError && (
        <div data-testid="marketplace-switch-error" className="i-banner i-banner--stop" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <ShieldAlert size={16} strokeWidth={1.75} style={{ marginTop: 0 }} />
          <div className="i-banner__body" style={{ flex: '1 1 260px' }}>
            <div className="i-banner__title">
              {switchError.kind === 'restore'
                ? 'Previous selection unavailable'
                : `Could not switch to ${switchError.targetName}`}
            </div>
            <div>
              {switchError.message}
              {switchError.fromName
                ? ` — you are still viewing ${switchError.fromName}. No context was changed.`
                : ' — no business is currently selected.'}
            </div>
          </div>
          {switchError.fromName && (
            <Button size="sm" onClick={() => navigate('/')}>
              Back to {switchError.fromName}
            </Button>
          )}
        </div>
      )}

      {switching && (
        <div data-testid="marketplace-switching" className="i-banner">
          <RefreshCw size={16} strokeWidth={1.75} className="animate-spin" color="var(--text-2)" />
          <div className="i-banner__body">
            <div>
              {switching.waitingForMutations
                ? `Waiting for in-progress business operations to finish before switching to ${switching.targetName}…`
                : `Switching to ${switching.targetName}…`}
            </div>
            {switching.waitingForMutations && (
              <div className="i-small" style={{ marginTop: 2 }}>
                {switching.targetName}'s dashboard will open automatically once the switch completes.
              </div>
            )}
          </div>
        </div>
      )}

      <TestingPlaces onOpen={handleSelect} onMade={reloadAdminBusinesses} busy={!!switching} />

      {/* Search */}
      <div style={{ maxWidth: 420, display: 'grid', gap: 6 }}>
        <Input
          icon={Search}
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={contactsHidden ? 'Search by name, category or AZ ID…' : 'Search by name, category, AZ ID or owner email…'}
          aria-label="Search businesses"
        />
        {contactsHidden && (
          <p data-testid="marketplace-contacts-hidden" className="i-small" style={{ margin: 0 }}>
            Owners' contact details are not shown to your admin role.
          </p>
        )}
      </div>

      {/* Headline metrics — every category, not just the four big verticals */}
      <div className="i-stat-row">
        <StatCard label="Total registered" value={adminBusinesses ? adminBusinesses.length : '—'} />
        {Object.entries(stats).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([cat, n]) => (
          <StatCard key={cat} label={typeLabel(cat)} value={n} hint={<span className="i-code" style={CODE}>{cat}</span>} />
        ))}
      </div>

      {/* Business groups by actual category */}
      {grouped.length === 0 && (
        <Card><Empty icon={Search} title="No businesses match this search." /></Card>
      )}
      {grouped.map(([category, list]) => (
        <section key={category} className="i-section" data-testid={`marketplace-group-${category}`}>
          <div className="i-section__head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 className="i-h2">{typeLabel(category)}</h2>
              <span className="i-count">{list.length}</span>
              <span className="i-code" style={CODE}>{category}</span>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))', gap: 12 }}>
            {list.map(b => {
              const kyb = b.kybStatus || 'UNVERIFIED';
              const isSelected = selectedBusinessId === b.id;
              return (
                <Card key={b.id} style={isSelected ? { borderColor: 'var(--accent-ink)' } : undefined}>
                  <div style={{ padding: 20, display: 'grid', gap: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                      <div style={{ minWidth: 0, display: 'grid', gap: 2 }}>
                        <div className="i-h3" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {b.businessName}
                        </div>
                        <div className="i-small">
                          {b.azamanId ? <><span className="i-code" style={CODE}>{b.azamanId}</span> · </> : null}{typeLabel(category)}
                        </div>
                      </div>
                      {isTestingBusiness(b)
                        ? <Tag tone="hold">Testing</Tag>
                        : <Tag tone={KYB_TONE[kyb] || 'neutral'}>{KYB_LABEL[kyb] || sentence(kyb)}</Tag>}
                    </div>

                    <div className="i-small" style={{ display: 'grid', gap: 4 }}>
                      <span>Owner: {b.user?.username || (!contactsHidden && b.user?.email) || '—'}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <MapPin size={16} strokeWidth={1.75} style={{ flex: 'none' }} />
                        {b.locations?.length
                          ? b.locations.slice(0, 2).map(l => l.city || l.label).filter(Boolean).join(', ') + (b.locations.length > 2 ? ` +${b.locations.length - 2}` : '')
                          : 'No locations'}
                      </span>
                      <span>
                        {[
                          b._count?.reservations ? `${b._count.reservations} reservations` : null,
                          b._count?.transitTrips ? `${b._count.transitTrips} trips` : null,
                          b._count?.dineInTabs ? `${b._count.dineInTabs} dine-in tabs` : null,
                          b._count?.followers ? `${b._count.followers} followers` : null,
                        ].filter(Boolean).join(' · ') || 'No activity yet'}
                      </span>
                    </div>

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <Button
                        size="sm"
                        variant={isSelected ? 'ghost' : 'default'}
                        disabled={!!switching}
                        onClick={() => handleSelect(b)}
                        data-testid={`select-business-${b.id}`}
                      >
                        {isSelected ? 'Currently viewing' : `Select ${b.businessName}`}
                      </Button>
                      {isSelected && !switching && (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => navigate('/')}
                          data-testid={`open-dashboard-${b.id}`}
                        >
                          Open dashboard
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
