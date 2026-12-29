import { useAuth } from '@/lib/AuthContext';
import { invalidatePermissionCache, usePermission } from '@/hooks/usePermission';
import { Card, Failed, PageHead } from '@/components/instrument';
import StayEvents from '@/components/growth/StayEvents';

// Door staff need neither the hotel guest register nor the campaigns page.
// Wait for confirmed workplace rights even when the general route guard
// allows a server read during a permission outage.
export default function HotelEventEntry() {
  const { bizProfile, user, isAdmin, isAdminView, actsAsOwner } = useAuth() || {};
  const { status, hasPermission } = usePermission();
  if (status === 'unresolved') return <p role="status">Checking event access…</p>;
  if (status !== 'resolved') {
    return <Failed title="Could not verify event access." onRetry={() => invalidatePermissionCache()} />;
  }
  if (!user?.id || !bizProfile?.id || bizProfile.category !== 'HOSPITALITY' ||
      isAdmin || isAdminView || actsAsOwner || !hasPermission('hotel.events.admit')) {
    return <Failed title="Event entry is unavailable for this account."
      body="Ask the venue owner for the Admit event guests right." />;
  }
  return <>
    <PageHead title="Event entry" lede="Choose an event and scan the guest’s RSVP pass." />
    <Card>
      <StayEvents businessId={bizProfile.id} userId={user.id} canAdmit />
    </Card>
  </>;
}
