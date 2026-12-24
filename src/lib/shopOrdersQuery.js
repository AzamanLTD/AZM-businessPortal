import { shopOrders } from './api';

/** The open pickup and delivery orders, read once for the panel and for the page's new-order sound. */
export const OPEN_SHOP_ORDERS = {
  queryKey: ['shop-orders', 'open'],
  queryFn: () => shopOrders.list('open'),
  refetchInterval: 30_000,
  refetchIntervalInBackground: true, // a new order must ring with another window in front
};
