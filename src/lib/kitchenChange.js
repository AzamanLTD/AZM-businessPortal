import { onlineManager } from '@tanstack/react-query';
import { restaurantOpsApi as restaurantApi } from './marketplaceApi';

const offline = 'You are offline. Reconnect and review the ticket before trying again.';
const uncertain = 'Ticket change not confirmed. Check the refreshed board before trying again.';

export function kitchenChangeMessage(error) {
  if (error?.message === offline) return offline;
  if (error?.statusCode === 403) return 'You do not have permission to change this ticket.';
  if (error?.statusCode === 409) return 'This ticket changed. Review it before trying again.';
  return uncertain;
}

// Never replay an action when the kitchen comes back online. Another worker
// may have taken over a station, prepared the food or served the table.
export async function changeKitchenTicket({ at, orderId, how, itemId, status, employeeId, locationId, updatedAt }) {
  if (!onlineManager.isOnline() || navigator.onLine === false) throw new Error(offline);
  if (!at || !orderId) throw new Error(uncertain);
  let result;
  let matches;
  switch (how) {
    case 'move':
      // A relative bump would advance the latest server state instead of the
      // step the cook actually selected. The status endpoint checks the step.
      if (!['PREPARING', 'READY', 'SERVED'].includes(status)) throw new Error(uncertain);
      result = await restaurantApi.updateOrderStatus(orderId, status, at);
      matches = (order) => order.status === status;
      break;
    case 'item':
      if (!itemId || !status) throw new Error(uncertain);
      result = await restaurantApi.updateItemStatus(orderId, itemId, status, at);
      matches = (order) => Array.isArray(order.items) && order.items.some((item) => item?.id === itemId && item.status === status);
      break;
    case 'assign':
      if (!employeeId) throw new Error(uncertain);
      result = await restaurantApi.assignChef(orderId, employeeId, at);
      matches = (order) => order.employeeId === employeeId;
      break;
    case 'confirm':
      result = await restaurantApi.confirmKitchenOrder(orderId, at);
      matches = (order) => ['NEW', 'HELD'].includes(order.status);
      break;
    case 'decline':
      result = await restaurantApi.declineKitchenOrder(orderId, at);
      matches = (order) => order.status === 'CANCELLED';
      break;
    case 'release':
      if (!(locationId === null || (typeof locationId === 'string' && locationId.trim()))
        || typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt))
        || new Date(updatedAt).toISOString() !== updatedAt) throw new Error(uncertain);
      result = await restaurantApi.releaseKitchenOrders([orderId], at, locationId, updatedAt);
      matches = (order) => result.skipped === 0 && result.released.length === 1
        && order.locationId === locationId && order.status === 'NEW';
      break;
    default:
      throw new Error(uncertain);
  }
  const order = how === 'release' ? (Array.isArray(result?.released) && result.released[0]) : result?.order;
  if (result?.success !== true || order?.id !== orderId || order.businessProfileId !== at || !matches(order)) {
    throw new Error(uncertain);
  }
  return order;
}
