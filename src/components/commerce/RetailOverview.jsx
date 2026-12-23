/**
 * The Overview tab of the Products page: what is running low, and every
 * product's barcode, SKU, cost and stock.
 *
 * Low stock is the server's own list (GET /retail/low-stock): every active
 * product whose stock is tracked and at or below its alert level, 5 when none
 * is set. A product that has never had a stock figure entered is tracked at 0
 * (that is the column's default), so it appears here until its stock is set.
 */
import { CheckCircle2 } from '@/components/icons';

import { Card, Empty, Skel } from '@/components/instrument';
import { fmtCount } from '@/lib/commerceMoney';
import QueryFailed from './QueryFailed';
import RetailProductTable from './RetailProductTable';
import { asList } from './retailModel';

export default function RetailOverview({ lowStock, catalogue, reserved, adminView, canEdit }) {
  const items = asList(lowStock.data?.items);

  // Pending covers "not asked yet" (the rights are still being found out) as
  // well as "asked, not answered": neither is "healthy".
  let body;
  if (lowStock.isPending) {
    body = <Card><div style={{ display: 'grid', gap: 10, padding: 20 }}><Skel h={14} /><Skel h={30} /><Skel h={30} /></div></Card>;
  } else if (lowStock.isError) {
    body = <Card><QueryFailed query={lowStock} what="the low-stock list" right="retail.view" /></Card>;
  } else if (items.length === 0) {
    body = (
      <Card>
        <Empty icon={CheckCircle2} title="All stock levels healthy" body="No tracked product is at or below its alert level." />
      </Card>
    );
  } else {
    body = (
      <Card style={{ minWidth: 0 }}>
        <div className="i-table-wrap">
          <table className="i-table" data-testid="retail-low-stock">
            <thead>
              <tr><th>Product</th><th>SKU</th><th data-numeric>On hand</th><th data-numeric>Alert at</th><th data-numeric>Set aside</th></tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td style={{ color: 'var(--text)', fontWeight: 500 }}>{item.name}</td>
                  <td>{item.sku ? <span className="i-code" style={{ color: 'var(--text-2)' }}>{item.sku}</span> : '—'}</td>
                  <td data-numeric>{fmtCount(item.stockQty)}</td>
                  <td data-numeric>{fmtCount(item.lowStockThreshold || 5)}</td>
                  <td data-numeric>{fmtCount(item.reservedQty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    );
  }

  return (
    <>
      <section className="i-section" aria-label="Low stock">
        <div className="i-section__head">
          <div>
            <h2 className="i-h2">Low stock</h2>
            <p className="i-section__lede">Products at or below their alert level. A product with no stock figure entered counts as 0 on hand until you set it. Set aside is held for orders not yet handed over, and is already taken off the figure on hand.</p>
          </div>
        </div>
        {body}
      </section>
      <RetailProductTable query={catalogue} reserved={reserved} adminView={adminView} canEdit={canEdit} />
    </>
  );
}
