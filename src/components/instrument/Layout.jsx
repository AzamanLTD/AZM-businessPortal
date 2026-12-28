import { WorkGuide, supportsWorkGuide } from './WorkGuide';
import { useLocation } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ProductTour, shouldShowTour } from './ProductTour';
import { TooltipProvider } from './TooltipProvider';
import { BusinessDesk } from '@/components/desk/BusinessDesk';
import { CommandProvider } from '@/lib/command';
import { useAuth } from '@/lib/AuthContext';
import { businessTypeOf } from '@/lib/capabilities';
import { usePermission } from '@/hooks/usePermission';
import { useBizNotifications } from '@/hooks/useBizNotifications';
import { useTeamUnread } from '@/hooks/useTeamUnread';
import { toDo, usePaymentCounts } from '@/lib/directPayments';
import { useMoneyActions } from '@/lib/moneyActions';
import AdminContractGate from '@/components/AdminContractGate';
import AdminContextBanner from '@/components/AdminContextBanner';
import BusinessMovedNotice from '@/components/BusinessMovedNotice';
import { SectionBoundary } from '@/components/ErrorBoundary';

/**
 * The signed-in portal: the desk, and on it the pages.
 *
 * @param {object} props
 * @param {(location: object) => import('react').ReactNode} props.renderPage  the page for an address
 * @param {string} [props.home]     the page that is always on the desk
 * @param {string[]} [props.only]   when given, the only pages that may be opened
 */
export function Layout({ renderPage, home = '/', only }) {
  const {
    bizProfile, isOwner, user, logout, isAdmin, isAdminView, actsAsOwner, selectedBusinessId,
  } = useAuth();
  const { hasPermission, status } = usePermission();
  // The unread count is each person's own. An admin looking in has none, so it
  // is not asked for them.
  const { data: notifData } = useBizNotifications({ count: !isAdminView && !only && (!!isOwner || (!isAdmin && hasPermission('notifications.view'))) });
  // Team messages waiting here, for the owner and for staff who are clocked in.
  const teamUnread = useTeamUnread({
    businessId: bizProfile?.id, userId: actsAsOwner ? bizProfile?.userId : user?.id, enabled: (!isAdmin || actsAsOwner) && !isAdminView && !only,
  });
  // Payments that wait for this person's answer. Only the server knows who may see them.
  const paymentsToCheck = toDo(usePaymentCounts(bizProfile?.id, { enabled: !isAdminView && !only }).data);
  const location = useLocation();

  // ── Guided product tour ──────────────────────────────────────────
  // One auto-run tour per surface, keyed off the current route. The
  // start is delayed so the page (and its data-tour anchors) render
  // first; ProductTour then keeps only the steps whose anchors exist.
  const guideEnabled = Boolean(!only && !isAdmin && !isAdminView && bizProfile?.id && user?.id && (isOwner || status === 'resolved'));
  const tourName = location.pathname === '/' && (isAdmin || isAdminView || !supportsWorkGuide(businessTypeOf(bizProfile)))
    ? 'dashboard'
    : location.pathname.startsWith('/orders')
      ? 'orders'
      : location.pathname.startsWith('/employees')
        ? 'employees'
        : null;
  const scope = `${selectedBusinessId || bizProfile?.id || bizProfile?.bizId || 'none'}:${user?.id ?? 'me'}`;
  const [tourRun, setTourRun] = useState(false);
  useEffect(() => {
    if (!tourName || !shouldShowTour(tourName, scope)) return undefined;
    const t = setTimeout(() => setTourRun(true), 1200);
    return () => { clearTimeout(t); setTourRun(false); };
  }, [tourName, scope]);

  const moneyActions = useMoneyActions();
  const navProps = useMemo(() => ({
    businessType: businessTypeOf(bizProfile),
    hasPermission,
    isOwner,
    isAdmin,
    isAdminView,
    bizProfile,
    // The menu shows three counts: unread alerts (GET /api/business/notifications/
    // unread-count), payments to check and, on duty only, unread team messages. The figures for right now
    // (tickets cooking, arrivals, rooms to clean, trips) are on the pages'
    // tabs, from the pages' own feeds.
    counts: {
      notifications: notifData?.count,
      teamChat: teamUnread,
      paymentsToCheck,
    },
    moneyActions,
  }), [bizProfile, hasPermission, isOwner, isAdmin, isAdminView, notifData, teamUnread, paymentsToCheck, moneyActions]);

  // A page as it lies in a sheet: admin view's honesty about what the server
  // will answer, and a crash in one page that stays in that page.
  const renderSheet = useCallback((sheetLocation) => (
    <SectionBoundary label="This page" resetKey={`${sheetLocation.pathname}${sheetLocation.search}`}>
      <AdminContextBanner />
      <AdminContractGate route={sheetLocation.pathname}>
        <BusinessMovedNotice />
        {renderPage(sheetLocation)}
      </AdminContractGate>
    </SectionBoundary>
  ), [renderPage]);


  return (
    <CommandProvider>
      <TooltipProvider>
        <WorkGuide navProps={navProps} scope={scope} enabled={guideEnabled}>
          <BusinessDesk
            key={scope}
            scope={scope}
            home={home}
            only={only}
            navProps={navProps}
            brandName={bizProfile?.businessName || 'Azaman'}
            brandShort={(bizProfile?.businessName || 'AZ').slice(0, 2).toUpperCase()}
            user={user}
            onLogout={logout}
            renderPage={renderSheet}
          />
        </WorkGuide>
        <ProductTour
          key={`tour:${scope}`}
          scope={scope}
          tourName={tourName}
          run={tourRun}
          onClose={() => setTourRun(false)}
        />
      </TooltipProvider>
    </CommandProvider>
  );
}
