/**
 * Who may do what on the Invoices page, in the server's own keys.
 *
 *   list, detail            invoices.view or invoices.manage
 *   figures (stats)         invoices.view
 *   create, send, email, customer lookup, repeat on/off, process due
 *                           invoices.manage
 *   void                    invoices.void
 *   tax presets: change     settings.manage (the list is the owner's)
 *   locations               locations.manage, restaurant.tables.manage,
 *                           reservations.view or reservations.manage
 *
 * The owner holds everything. While a person's rights are still being fetched
 * `ready` is false (show loading, not "no access"); when they could not be
 * fetched the rights are unknown, so the page asks and shows the server's own
 * refusal if there is one. In admin view the invoice feed itself is the
 * owner's and is never asked for, but the figures are open to an admin.
 */
import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { READ_RIGHTS } from './invoiceModel';

export const LOCATION_RIGHTS = ['locations.manage', 'restaurant.tables.manage', 'reservations.view', 'reservations.manage'];

export function useInvoiceRights() {
  const { isAdminView } = useAuth() || {};
  const { hasPermission, isOwner, status } = usePermission();
  const admin = Boolean(isAdminView);
  const ready = isOwner || status !== 'unresolved';
  const may = (keys) => isOwner || status === 'unavailable' || hasPermission(keys);
  return {
    ready,
    isAdminView: admin,
    read: !admin && may(READ_RIGHTS),
    stats: admin || may('invoices.view'),
    manage: !admin && may('invoices.manage'),
    void: !admin && may('invoices.void'),
    presets: !admin && may('settings.manage'),
    locations: !admin && may(LOCATION_RIGHTS),
  };
}
