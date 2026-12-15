// =============================================================================
// AZAMAN Business Portal — Business-Type Route Guard
//
// Wraps a Route element and redirects to the dashboard if the current
// business type doesn't match any of the allowed types. This prevents
// users from manually navigating to /transit when their business is a
// restaurant, etc.
//
// Usage:
//   <Route path="/transit" element={
//     <TypeGuardedRoute types={['TRANSIT']}>
//       <TransitTrips />
//     </TypeGuardedRoute>
//   } />
// =============================================================================

import { Link, Navigate } from 'react-router-dom';
import { Store } from '@/components/icons';
import { Empty } from '@/components/instrument';
import { useAuth } from '@/lib/AuthContext';
import { BUSINESS_TYPES, getTypeConfig } from '@/lib/businessTypes';
import { businessTypeOf, pageAvailable } from '@/lib/capabilities';

export function TypeGuardedRoute({ types, children }) {
  const { bizProfile } = useAuth();
  const bizType = bizProfile ? getTypeConfig(bizProfile).type : null;

  // If no type restriction or business type matches, render the page
  if (!types || types.length === 0 || types.includes(bizType)) {
    return children;
  }

  // Otherwise redirect to dashboard
  return <Navigate to="/" replace />;
}

/**
 * The guard every page of the portal sits behind (App.jsx): a page that
 * src/lib/capabilities.js does not give this kind of business says so, in
 * words, instead of drawing another kind's tools. It judges the address the
 * page is shown at, so a direct address, a saved sheet and a link all meet it.
 * While the business is not known yet it draws the page; the server still
 * answers for itself.
 */
export function BusinessPageGuard({ route, children }) {
  const { bizProfile } = useAuth() || {};
  if (!bizProfile) return children;
  const kind = businessTypeOf(bizProfile);
  if (pageAvailable(kind, route)) return children;
  const label = (BUSINESS_TYPES[kind]?.label || 'business').toLowerCase();
  return (
    <div data-testid="page-not-for-business">
      <Empty
        icon={Store}
        title="Not available for your business"
        body={`This page belongs to another kind of business. Yours is a ${label}, so it has its own tools in the menu.`}
        action={<Link to="/" className="i-btn i-btn--sm">Back to Today</Link>}
      />
    </div>
  );
}
