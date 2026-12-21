import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { request } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';

const FRONT_DESK = ['hotel.front_desk.manage', 'hotel.guests.view'];
const TRIPS_READ = ['transit.trips.view', 'transit.trips.manage'];

export function useDailyTools(type) {
  const { isAdminView, bizProfile } = useAuth();
  const { hasPermission, isOwner } = usePermission();
  const isTheOwner = isOwner && !isAdminView;
  const canUse = (permission) => isOwner || hasPermission(permission);
  const canSell = !isAdminView && (type === 'RETAIL' || type === 'RESTAURANT')
    && canUse('orders.manage') && canUse(['retail.view', 'retail.manage', 'restaurant.menu.view', 'restaurant.menu.manage']);
  const settlement = useQuery({
    queryKey: ['pos-settlement', bizProfile?.id], queryFn: () => request('/api/business-os/pos/settlement'),
    enabled: canSell, staleTime: 60_000, retry: false,
  });
  const cash = canSell && !settlement.isError && settlement.data?.success === true && settlement.data.available === true && settlement.data?.currency === 'GHS'
    && Array.isArray(settlement.data.methods) && settlement.data.methods.includes('CASH');
  return isAdminView ? [] : [
    cash && { to: '/pos', label: type === 'RESTAURANT' ? 'Takeaway till' : 'Open point of sale' },
    type === 'RESTAURANT' && canUse('restaurant.kitchen.view') && { to: '/restaurant-kitchen', label: 'Kitchen tickets' },
    type === 'RETAIL' && canUse(['retail.view', 'retail.manage']) && { to: '/products', label: 'Products and stock' },
    type === 'HOTEL' && canUse(FRONT_DESK) && { to: '/hotel-front-desk', label: 'Open front desk' },
    type === 'HOTEL' && canUse('hotel.housekeeping.manage') && { to: '/hotel-housekeeping', label: 'Housekeeping' },
    type === 'TRANSIT' && canUse('transit.counter.sell') && { to: '/transit-counter', label: 'Ticket counter' },
    type === 'TRANSIT' && canUse(TRIPS_READ) && { to: '/transit', label: 'Open trips' },
    type === 'TRANSIT' && canUse(TRIPS_READ) && canUse('transit.manifests.view') && { to: '/transit-manifests', label: 'Passenger lists' },
    type === 'FUEL' && canUse('locations.manage') && { to: '/locations', label: 'Station details and hours' },
    isTheOwner && { to: '/onboarding', label: 'Business setup' },
  ].filter(Boolean);

}

export function DailyTools({ shortcuts }) {
  if (!shortcuts.length) return null;
  return (
    <nav aria-label="Daily tools" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {shortcuts.map(({ to, label }, i) => (
        <Link key={to} to={to} className={i === 0 ? 'i-btn i-btn--primary' : 'i-btn i-btn--outline'}
          style={{ minHeight: 48 }}>{label}</Link>
      ))}
    </nav>
  );
}
