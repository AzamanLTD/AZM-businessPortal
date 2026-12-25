/**
 * The card behind the business's mark: who this is, how verified, and (for an
 * Azaman admin) which business is being looked at.
 */
import { useMemo, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { ChevronRight, Palette, Settings } from '@/components/icons';
import { Tag } from '@/components/instrument';
import { useAuth } from '@/lib/AuthContext';
import { KYB_STATUS_META } from '@/lib/utils';
import { safeImageUrl } from '@/lib/safeUrl';
import { isTestingBusiness } from '@/lib/testingBusiness';

/**
 * Which business an admin is looking at. Every change goes through
 * selectBusiness() in the auth context: nothing here writes the saved
 * selection itself, so the selected id and the loaded profile always change
 * together, after the target is confirmed loadable.
 */
function BusinessSwitch() {
  const {
    adminBusinesses, selectedBusinessId, selectBusiness, bizProfile, switching, switchError, clearSwitchError,
  } = useAuth();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const found = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (adminBusinesses || []).filter((b) => !q
      || b.businessName?.toLowerCase().includes(q) || b.category?.toLowerCase().includes(q));
  }, [adminBusinesses, search]);
  const selected = (adminBusinesses || []).find((b) => b.id === selectedBusinessId);

  return (
    <div className="az-switch">
      <p className="az-menu__label">Viewing as</p>
      <button
        type="button"
        className="az-switch__button"
        disabled={!!switching}
        title={switching ? 'Switching business context…' : 'Select a business'}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{switching ? `Switching to ${switching.targetName}…` : (selected ? selected.businessName : '— Select —')}</span>
        <ChevronRight size={13} style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform .12s' }} />
      </button>
      {open && (
        <div className="az-switch__list">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search…"
            aria-label="Search businesses"
            className="i-input"
          />
          {selectedBusinessId && (
            <button type="button" className="az-switch__row" onClick={() => { selectBusiness(null); setOpen(false); }}>
              ← Clear (Admin View-All)
            </button>
          )}
          <div className="az-switch__rows">
            {found.length === 0 && <p className="az-switch__none">No businesses found.</p>}
            {found.map((b) => (
              <button
                key={b.id}
                type="button"
                className="az-switch__row"
                data-on={selectedBusinessId === b.id || undefined}
                onClick={() => { selectBusiness(b.id); setOpen(false); }}
              >
                <span>{b.businessName}</span>
                <small>{isTestingBusiness(b) ? 'TESTING' : b.kybStatus || '—'}</small>
              </button>
            ))}
          </div>
        </div>
      )}
      {selectedBusinessId && bizProfile && !switching && (
        <p className="az-switch__note">Type: {bizProfile.category || 'General'} · {isTestingBusiness(bizProfile) ? 'Testing' : `KYB: ${bizProfile.kybStatus || 'UNVERIFIED'}`}</p>
      )}
      {switching && (
        <p data-testid="selector-switching" className="az-switch__note">
          {switching.waitingForMutations ? 'Waiting for in-progress operations…' : 'Loading business context…'}
        </p>
      )}
      {switchError && !switching && (
        <button type="button" data-testid="selector-switch-error" className="az-switch__error" title="Dismiss" onClick={clearSwitchError}>
          Could not switch to {switchError.targetName} — still viewing {selected?.businessName || 'the current business'}.
        </button>
      )}
    </div>
  );
}

/** RESTAURANT → Restaurant. */
const kindWord = (type) => (type ? type.charAt(0) + type.slice(1).toLowerCase() : 'General');

export function BusinessCard({ navProps, brandName, brandShort }) {
  const profile = navProps.bizProfile;
  const testing = isTestingBusiness(profile);
  const kyb = KYB_STATUS_META[profile?.kybStatus || 'UNVERIFIED'];
  return (
    <div className="az-biz">
      {profile && (
        <div className="az-biz__who">
          <span className="az-biz__mark">{safeImageUrl(profile.logoUrl) ? <img src={safeImageUrl(profile.logoUrl)} alt="" /> : brandShort}</span>
          <div style={{ minWidth: 0 }}>
            <div className="az-biz__name">{profile.businessName || brandName}</div>
            <div className="az-biz__meta">
              <span>{kindWord(navProps.businessType)}</span>
              {profile.bizId && <span className="i-code">{profile.bizId}</span>}
            </div>
          </div>
        </div>
      )}
      {testing && <Tag tone="hold">Testing</Tag>}
      {profile && !testing && kyb && (
        <NavLink to="/kyb" className="az-biz__kyb" style={{ color: kyb.color, background: kyb.bg }}>
          {kyb.label}
        </NavLink>
      )}
      {navProps.isAdmin && <BusinessSwitch />}
      {profile && (
        <div className="az-biz__links">
          <NavLink to="/settings" className="az-biz__link"><Settings size={14} /> Profile and brand</NavLink>
          <NavLink to="/settings/appearance" className="az-biz__link"><Palette size={14} /> Appearance</NavLink>
        </div>
      )}
    </div>
  );
}
