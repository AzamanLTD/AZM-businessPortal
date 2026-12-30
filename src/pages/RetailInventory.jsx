/**
 * Products (route /retail-inventory): what is in stock and what is running low,
 * barcodes and SKUs, suppliers, purchase orders and stock counts.
 *
 * Who may do what, as the server decides:
 *   - the stock feeds (low stock, suppliers, purchase orders, stock counts) are
 *     read with retail.view and changed with retail.manage
 *     (routes/businessOSRoutes.js, "PHASE 3 RETAIL");
 *   - the product list under "Barcodes and SKUs" (GET /api/business/products)
 *     is read with any of restaurant.menu.view, restaurant.menu.manage,
 *     retail.view or retail.manage, and is the owner's: a scoped admin is told
 *     it is owner-only and it is never asked for.
 * The page asks only for what the person may read, shows an action only to
 * someone who holds its right, and never draws a request that has not answered,
 * or that failed, as an empty list, a zero or "healthy".
 *
 * The Shelves tab is the shop as an aisle and shelf map (RetailShelves). The tabs live in src/components/commerce/Retail*.jsx.
 */
import { useMemo, useState } from 'react';
import { AlertTriangle, Building2, ClipboardCheck, History, Layers, Package, ShoppingCart, Truck } from '@/components/icons';

import { Card, PageHead, StatCard, Tabs } from '@/components/instrument';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/lib/AuthContext';
import { fmtCount } from '@/lib/commerceMoney';
import QueryFailed from '@/components/commerce/QueryFailed';
import RetailOverview from '@/components/commerce/RetailOverview';
import RetailShelves from '@/components/commerce/RetailShelves';
import RetailProductTable from '@/components/commerce/RetailProductTable';
import RetailSuppliers from '@/components/commerce/RetailSuppliers';
import RetailPurchaseOrders from '@/components/commerce/RetailPurchaseOrders';
import RetailStockCounts from '@/components/commerce/RetailStockCounts';
import RetailTransfers from '@/components/commerce/RetailTransfers';
import PresentNowPanel from '@/components/presence/PresentNowPanel';
import RetailStockMovements from '@/components/commerce/RetailStockMovements';
import { asList, nameLookup } from '@/components/commerce/retailModel';
import {
  useCatalogue, useLowStock, usePurchaseOrders, useReservedStock, useStockCounts, useSuppliers,
} from '@/components/commerce/retailQueries';

const LEDE = 'Stock levels, barcodes, suppliers and purchase orders for what you sell.';
// GET /api/business/products (businessProductController.js PRODUCT_READ).
const PRODUCT_READ = ['restaurant.menu.view', 'restaurant.menu.manage', 'retail.view', 'retail.manage'];

export default function RetailInventory() {
  const auth = useAuth();
  const businessId = auth?.bizProfile?.id;
  const scope = JSON.stringify([businessId, auth?.user?.id]);
  return <RetailInventoryBoard key={scope} />;
}

function RetailInventoryBoard() {
  const { hasPermission, status } = usePermission();
  const { isAdminView, isAdmin, actsAsOwner, bizProfile, user } = useAuth() || {};
  const adminView = Boolean(isAdminView);
  const [selected, setTab] = useState('overview');

  // 'unresolved' is still finding out; 'unavailable' is not knowing, and then
  // the server is asked and its refusal shown as it comes.
  const resolving = status === 'unresolved';
  const allow = (keys) => status === 'unavailable' || hasPermission(keys);
  const canRead = allow('retail.view');
  const canProducts = allow(PRODUCT_READ);
  const canManage = allow('retail.manage');
  const transfers = status === 'resolved' && canRead && canManage && !adminView && !isAdmin &&
    !actsAsOwner && !!user?.id && !!bizProfile?.id && bizProfile.category === 'RETAIL';
  const tab = selected === 'transfers' && !transfers ? 'overview' : selected;
  const live = !resolving;

  const lowStock = useLowStock(live && canRead);
  const reserved = useReservedStock(live && canRead);
  const suppliers = useSuppliers(live && canRead);
  const orders = usePurchaseOrders(live && canRead);
  const counts = useStockCounts(live && canRead);
  const catalogue = useCatalogue(live && canProducts && !adminView);

  const names = useMemo(() => nameLookup({
    products: catalogue.data?.products, lowStock: lowStock.data?.items, purchaseOrders: orders.data?.purchaseOrders,
  }), [catalogue.data, lowStock.data, orders.data]);

  // Neither the stock nor the products: nothing is asked, and the right is named.
  if (live && !canRead && !canProducts) {
    return (
      <div data-testid="retail-page" style={{ display: 'grid', gap: 20, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <PageHead title="Stock" lede={LEDE} />
        <Card><QueryFailed error={{ statusCode: 403 }} what="the stock" right="retail.view" testId="retail-refused" /></Card>
      </div>
    );
  }

  // A menu right without retail.view: the products may be read, the stock may not.
  if (live && !canRead) {
    return (
      <div data-testid="retail-page" style={{ display: 'grid', gap: 20, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <PageHead title="Stock" lede={LEDE} />
        <Card>
          <QueryFailed
            error={{ statusCode: 403 }} testId="retail-refused"
            what="stock levels, suppliers, purchase orders or stock counts" right="retail.view"
          />
        </Card>
        <RetailProductTable query={catalogue} adminView={adminView} canEdit={canManage} />
      </div>
    );
  }

  const ready = (q) => q.isSuccess;
  const lowItems = asList(lowStock.data?.items);
  const supplierRows = asList(suppliers.data?.suppliers);
  const orderRows = asList(orders.data?.purchaseOrders);
  const countRows = asList(counts.data?.stockCounts);
  const waiting = orders.hasNextPage || (orderRows.length >= 100 && orders.data?.olderOpenCursor === undefined)
    ? undefined : orderRows.filter((o) => o.status === 'SUBMITTED').length;
  const openCounts = countRows.filter((c) => c.status === 'OPEN').length;
  // A figure is loading until its request has answered (or while the rights
  // are still being found out), and failed when it did not.
  const state = (q) => ({ loading: q.isPending, failed: q.isError });

  const tabs = [
    { value: 'overview', label: 'Overview', icon: Package, count: ready(lowStock) ? lowItems.length : undefined },
    { value: 'shelves', label: 'Shelves', icon: Layers },
    { value: 'suppliers', label: 'Suppliers', icon: Building2 },
    { value: 'orders', label: 'Purchase orders', icon: ShoppingCart, count: ready(orders) ? waiting : undefined },
    { value: 'counts', label: 'Stock counts', icon: ClipboardCheck, count: ready(counts) ? openCounts : undefined },
    ...(transfers ? [{ value: 'transfers', label: 'Transfers', icon: Truck }] : []),
    { value: 'history', label: 'History', icon: History },
  ];

  return (
    <div data-testid="retail-page" style={{ display: 'grid', gap: 20, gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <PageHead title="Stock" lede={LEDE}>
        <Tabs value={tab} onValueChange={setTab} options={tabs} label="Stock sections" />
      </PageHead>

      <div className="i-stat-row" data-testid="retail-stats">
        <StatCard
          testId="retail-stat-low" label="Low stock" icon={AlertTriangle} value={fmtCount(lowItems.length)}
          tone={lowItems.length > 0 ? 'hold' : 'neutral'} hint="products at or below their alert level" {...state(lowStock)}
        />
        <StatCard
          testId="retail-stat-suppliers" label="Suppliers" icon={Building2} value={fmtCount(supplierRows.length)}
          hint={`${fmtCount(supplierRows.filter((s) => s.isActive !== false).length)} active`} {...state(suppliers)}
        />
        <StatCard
          testId="retail-stat-waiting" label="Waiting for delivery" icon={ShoppingCart} value={waiting == null ? '—' : fmtCount(waiting)}
          hint={`${fmtCount(orderRows.length)} purchase order${orderRows.length === 1 ? '' : 's'} shown`} {...state(orders)}
        />
        <StatCard
          testId="retail-stat-counts" label="Open stock counts" icon={ClipboardCheck} value={fmtCount(openCounts)}
          hint={`${fmtCount(countRows.length)} count${countRows.length === 1 ? '' : 's'} in all`} {...state(counts)}
        />
      </div>

      <div style={{ display: 'grid', gap: 20, minWidth: 0 }}>
        {tab === 'overview' && <RetailOverview allowLookup={status === 'resolved' && canRead && !adminView && !isAdmin &&
          !actsAsOwner && !!user?.id && !!bizProfile?.id && bizProfile.category === 'RETAIL'} orders={orders} lowStock={lowStock} catalogue={catalogue} reserved={reserved} adminView={adminView} canEdit={canManage} />}
        {/* Who is in the shop (Azaman Presence, presence.view): draws nothing for anyone else. */}
        {tab === 'overview' && <PresentNowPanel title="In the shop now" testId="retail-present-now" />}
        {tab === 'shelves' && <RetailShelves catalogue={catalogue} reserved={reserved} adminView={adminView} canEdit={canManage} canProducts={canProducts} />}
        {tab === 'suppliers' && <RetailSuppliers query={suppliers} canManage={canManage} />}
        {tab === 'orders' && (
            <RetailPurchaseOrders query={orders} suppliers={suppliers} catalogue={catalogue} adminView={adminView}
              canManage={canManage} canScan={transfers} />
        )}
        {tab === 'counts' && (
          <RetailStockCounts query={counts} names={names} canManage={canManage}
            canTransfer={status === 'resolved' && !adminView && !isAdmin && canManage} />
        )}
        {tab === 'history' && <RetailStockMovements enabled={live && canRead} />}
        {tab === 'transfers' && <RetailTransfers businessId={bizProfile.id} userId={user.id} />}
      </div>
    </div>
  );
}
