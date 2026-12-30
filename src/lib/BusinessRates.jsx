import { useAuth } from './AuthContext';
import { CediRateProvider } from './CediRate';

export function BusinessRates({ children }) {
  // Historical conversions are only needed inside an open business. Keep
  // the provider mounted so that a switch cannot remount the router.
  const { authed, loading, switching, bizProfile, isAdmin, selectedBusinessId } = useAuth();
  const enabled = Boolean(authed && !loading && !switching && bizProfile &&
    (!isAdmin || selectedBusinessId));
  return <CediRateProvider enabled={enabled}>{children}</CediRateProvider>;
}
