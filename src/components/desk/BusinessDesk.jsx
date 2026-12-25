/**
 * The desk, as the business portal fills it in: this portal's map, who may
 * open what, the business's card behind its mark, and the notice shown while
 * the business is not yet verified.
 */
import { useCallback, useMemo } from 'react';
import { NavLink } from 'react-router-dom';
import { LayoutGrid } from '@/components/icons';

import { adminContractFor, adminRouteRenderable } from '@/lib/adminContract';
import { resolveNav } from '@/lib/nav';
import { needsVerification } from '@/lib/testingBusiness';
import { KYB_STATUS_META } from '@/lib/utils';
import { BusinessCard } from './BusinessCard';
import { Desk } from './Desk';
import { Jump } from './Jump';

/** Why a page is shown but cannot be opened by an admin looking in. */
export function adminRefusal(to) {
  const { level, reason } = adminContractFor(to);
  if (reason) return reason;
  if (level === 'unverified') return 'Not yet certified for cross-business viewing (admin view fails closed for unverified routes).';
  if (level === 'mock-only') return 'Preview only — this surface has no live backend yet.';
  return 'Not available in admin view — the server only authorizes the business owner for this surface.';
}

/**
 * @param {object} props
 * @param {object} props.navProps   who is looking and what they may open (see src/lib/nav.js)
 * @param {string} props.scope      whose desk (a business and a person); a new scope is a new desk
 * @param {(location: object) => import('react').ReactNode} props.renderPage
 */
export function BusinessDesk({
  navProps, brandName = 'Azaman', brandShort = 'AZ', user, onLogout, scope, home, only, renderPage,
}) {
  // With only some pages open to this desk (an admin before choosing a
  // business), the map lists exactly those.
  const nav = useMemo(() => {
    if (!only) return resolveNav(navProps);
    return [{
      id: 'home', label: 'Marketplace', icon: LayoutGrid,
      groups: [{ id: 'marketplace', label: 'Marketplace', icon: LayoutGrid, items: only.map((to) => ({ to, label: 'Marketplace overview', icon: LayoutGrid })) }],
    }];
  }, [navProps, only]);

  // An admin looking in sees every page the business has; the ones the server
  // would refuse stay in the bars, switched off, with the reason.
  const refusal = useMemo(() => (navProps.isAdminView
    ? (to) => (adminRouteRenderable(adminContractFor(to)) ? null : adminRefusal(to))
    : undefined), [navProps.isAdminView]);

  // A spine's figure is fetched only for someone the server would answer.
  const { isAdminView, isOwner, hasPermission } = navProps;
  const may = useCallback(
    (perm) => !isAdminView && (!!isOwner || !!hasPermission?.(perm)),
    [isAdminView, isOwner, hasPermission],
  );

  const profile = navProps.bizProfile;
  const kyb = profile && needsVerification(profile) ? KYB_STATUS_META[profile.kybStatus || 'UNVERIFIED'] : null;
  const role = navProps.isAdminView || navProps.isAdmin ? 'Admin' : isOwner ? 'Owner' : 'Staff';

  return (
    <>
      <Desk
        nav={nav}
        refusal={refusal}
        may={may}
        brandName={brandName}
        brandShort={brandShort}
        logo={profile?.logoUrl}
        card={<BusinessCard navProps={navProps} brandName={brandName} brandShort={brandShort} />}
        chip={kyb ? (
          <NavLink to="/kyb" className="az-chip">
            <span className="az-chip__dot" style={{ background: kyb.color }} aria-hidden />
            {kyb.label}
          </NavLink>
        ) : null}
        user={user}
        role={role}
        onLogout={onLogout}
        alerts={navProps.counts?.notifications}
        scope={scope}
        home={home}
        only={only}
        renderPage={renderPage}
      />
      <Jump nav={nav} businessType={navProps.businessType} refusal={refusal} />
    </>
  );
}
