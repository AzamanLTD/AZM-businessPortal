/**
 * The home route: the new "today" page, or the classic dashboard when it was
 * asked for (src/lib/homeLayout.js). Each is its own chunk; only the one in
 * use is downloaded.
 */
import PaymentReview from '@/components/shop/PaymentReview';
import { lazy, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { readHomeLayout } from '@/lib/homeLayout';

const TodayHome = lazy(() => import('@/pages/TodayHome'));
const Dashboard = lazy(() => import('@/pages/Dashboard'));

export default function Home() {
  const { search } = useLocation();
  const layout = useMemo(() => readHomeLayout(search), [search]);
  return <><PaymentReview />{layout === 'classic' ? <Dashboard /> : <TodayHome />}</>;
}
