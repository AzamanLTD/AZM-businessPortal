/**
 * The restaurant counter: the order line across the top, the menu on the
 * left, the picked tab's order on the right.
 *
 * It is built only on what the server really does today:
 *   - a tab is opened for a guest with an Azaman account, in cedis (cash) or
 *     in USDC (paid in the app), and that choice is fixed for the tab;
 *   - items go on the tab one request each; the server prices them;
 *   - a round can be sent to the kitchen as a ticket;
 *   - a cedi tab is closed here with cash; a USDC tab's bill is sent to the
 *     guest's app and closes when they pay it.
 * A guest without the app, and a sale with no tab, are not possible yet and
 * the screen says so rather than pretend.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';

import { marketplaceApi, restaurantOpsApi, bookingOpsApi } from '../lib/marketplaceApi';
import { products as productsApi, locations as locationsApi } from '../lib/api';
import { usePermission } from '../hooks/usePermission';
import { useAuth } from '../lib/AuthContext';
import { Button, PageHead } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { refusalMessage } from '@/lib/refusal';
import {
  byBillRequest, estimateTax, guestsFrom, kitchenTicket, openTabsFrom, priceFor, tabCurrency, tabFrom, tabSubtotal,
} from '@/lib/counterModel';
import OrderLine from '@/components/counter/OrderLine';
import MenuGrid from '@/components/counter/MenuGrid';
import TabPanel from '@/components/counter/TabPanel';
import { CashCloseDialog, OpenTabDialog } from '@/components/counter/CounterDialogs';

// Kept as this page's exports: other code and tests import them from here.
export { openTabsFrom, byBillRequest };

const MENU_RIGHTS = ['restaurant.menu.view', 'restaurant.menu.manage', 'retail.view', 'retail.manage'];

/** Every page of the menu (the server gives 50 at a time), up to a sane bound. */
async function wholeMenu(locationId) {
  const all = [];
  let cursor;
  for (let page = 0; page < 12; page += 1) {
    const answer = await productsApi.list({ limit: 50, isActive: 'true', ...(locationId ? { locationId } : {}), ...(cursor ? { cursor } : {}) });
    all.push(...(answer?.products || []));
    if (!answer?.hasMore || !answer?.nextCursor) break;
    cursor = answer.nextCursor;
  }
  return all;
}

export default function DineInV2() {
  const queryClient = useQueryClient();
  const { bizProfile, user, isAdminView } = useAuth();
  const { hasPermission, isOwner } = usePermission();
  const can = {
    manage: hasPermission('restaurant.dinein.manage'),
    cash: hasPermission('orders.manage'),
    kitchen: hasPermission('restaurant.kitchen.manage'),
  };
  const canSeeMenu = hasPermission(MENU_RIGHTS);
  // GET /api/business-os/tax-presets answers the owner, staff with an invoice
  // or settings right, and an admin looking in (businessTaxPresetCanonicalRoutes.js).
  const canSeeTax = isOwner || isAdminView || hasPermission(['invoices.view', 'invoices.manage', 'settings.manage']);

  const [selectedTabId, setSelectedTabId] = useState(null);
  const [round, setRound] = useState([]);          // [{ productId, name, unit: BigInt, quantity }]
  const [note, setNote] = useState('');
  const [isNewTabOpen, setIsNewTabOpen] = useState(false);
  const [newTabLocationId, setNewTabLocationId] = useState('');
  const [openTabError, setOpenTabError] = useState(null);
  const [isCashOpen, setIsCashOpen] = useState(false);
  const [cashClosed, setCashClosed] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // ── What the server holds ────────────────────────────────────────────────
  const tabsQuery = useQuery({
    queryKey: ['openTabs'],
    queryFn: async () => openTabsFrom(await marketplaceApi.getOpenTabs()),
    enabled: can.manage,
    // A table asking for the bill shows within seconds on the floor screen.
    refetchInterval: 20_000,
  });
  const tabs = useMemo(() => byBillRequest(tabsQuery.data || []), [tabsQuery.data]);
  const selectedTabSummary = useMemo(() => tabs.find((t) => t.id === selectedTabId) || null, [tabs, selectedTabId]);

  // The tab list names a table only by its id. The labels ('Table 4', 'VIP
  // Room') come from each branch's tables, asked once per branch on the line.
  const tabLocationIds = useMemo(() => [...new Set(tabs.map((t) => t.locationId).filter(Boolean))].sort(), [tabs]);
  const tableLabelsQuery = useQuery({
    queryKey: ['dineInTableLabels', tabLocationIds],
    queryFn: async () => {
      const lists = await Promise.all(tabLocationIds.map((id) => locationsApi.listTables(id).catch(() => null)));
      return Object.fromEntries(lists.flatMap((l) => (l?.tables || []).map((t) => [t.id, t.label])));
    },
    enabled: can.manage && tabLocationIds.length > 0, staleTime: 5 * 60_000,
  });
  const tableLabels = tableLabelsQuery.data || {};

  const tabQuery = useQuery({
    queryKey: ['dineInTab', selectedTabId],
    queryFn: async () => tabFrom(await marketplaceApi.getDineInTab(selectedTabId)),
    enabled: can.manage && !!selectedTabId,
  });
  const tab = tabQuery.data || null;
  const currency = tabCurrency(tab || selectedTabSummary || { currency: 'GHS' });

  // The menu is the picked tab's branch's menu; with no tab picked, the whole one.
  const menuLocationId = selectedTabId ? (tab?.locationId || selectedTabSummary?.locationId || '') : '';
  const menuQuery = useQuery({
    queryKey: ['dineInProducts', menuLocationId],
    queryFn: () => wholeMenu(menuLocationId),
    // The product catalog finds the business by who asks: an admin looking in
    // is refused it, so it is not asked for (src/lib/adminContract.js).
    enabled: can.manage && canSeeMenu && !isAdminView,
    staleTime: 60_000,
  });
  const products = menuQuery.data || [];

  // The business's default tax, for telling the guest what is due. Only
  // people who may read it ask; for the rest it is "added when closed".
  const taxQuery = useQuery({
    queryKey: ['tax-presets'],
    queryFn: () => bookingOpsApi.taxPresets(),
    enabled: canSeeTax, staleTime: 5 * 60_000, retry: 1,
  });
  const taxPreset = !canSeeTax || taxQuery.isError || !taxQuery.data
    ? undefined
    : (taxQuery.data.presets || []).find((p) => p.isDefault) || null;

  const guestsQuery = useQuery({
    queryKey: ['dineInGuests'],
    queryFn: async () => guestsFrom(await marketplaceApi.getGuests()),
    enabled: can.manage && isNewTabOpen, staleTime: 60_000,
  });
  const locationsQuery = useQuery({
    queryKey: ['dineInLocations'],
    queryFn: async () => (await locationsApi.list())?.locations || [],
    enabled: can.manage && isNewTabOpen, retry: false,
  });
  const tablesQuery = useQuery({
    queryKey: ['dineInTables', newTabLocationId],
    queryFn: async () => (await locationsApi.listTables(newTabLocationId))?.tables || [],
    enabled: can.manage && isNewTabOpen && !!newTabLocationId,
  });

  // A round belongs to one tab: picking another tab starts a new one.
  const pick = (tabId) => {
    if (tabId === selectedTabId) return;
    setSelectedTabId(tabId); setRound([]); setNote('');
  };

  // ── This round ───────────────────────────────────────────────────────────
  const quantities = useMemo(() => Object.fromEntries(round.map((l) => [l.productId, l.quantity])), [round]);
  const setQuantity = (productOrId, quantity) => {
    const productId = typeof productOrId === 'string' ? productOrId : productOrId.id;
    setRound((lines) => {
      const q = Math.max(0, Math.min(50, quantity));
      const existing = lines.find((l) => l.productId === productId);
      if (q === 0) return lines.filter((l) => l.productId !== productId);
      if (existing) return lines.map((l) => (l.productId === productId ? { ...l, quantity: q } : l));
      const product = typeof productOrId === 'string' ? products.find((p) => p.id === productId) : productOrId;
      const unit = product ? priceFor(product, currency) : null;
      if (!product || unit == null) return lines;
      return [...lines, { productId, name: product.name, unit, quantity: q }];
    });
  };

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['dineInTab', selectedTabId] });
    queryClient.invalidateQueries({ queryKey: ['openTabs'] });
  };

  // ── Changes ──────────────────────────────────────────────────────────────
  const openTabMutation = useMutation({
    mutationFn: ({ customerAzamanId, locationId, tableId, currency: tabCcy }) =>
      marketplaceApi.openDineInTab(bizProfile?.id, customerAzamanId, {
        locationId: locationId || undefined, tableId: tableId || undefined, currency: tabCcy === 'GHS' ? 'GHS' : undefined,
      }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['openTabs'] });
      setIsNewTabOpen(false); setOpenTabError(null); setNewTabLocationId('');
      if (created?.id) { setSelectedTabId(created.id); setRound([]); setNote(''); }
      toast.go('Tab opened');
    },
    onError: (error) => setOpenTabError(refusalMessage(error, 'The tab could not be opened.')),
  });

  // Items go on one request each, in order. If one is refused the ones before
  // it are on the tab and stay there; the rest stay on the round, and the
  // person is told which. The kitchen gets a ticket for what went on.
  const addRoundMutation = useMutation({
    mutationFn: async ({ kitchen }) => {
      const added = [];
      let refusal = null;
      for (const line of round) {
        try {
          await marketplaceApi.addDineInItem(selectedTabId, { productId: line.productId, name: line.name, quantity: line.quantity });
          added.push(line);
        } catch (error) { refusal = { line, error }; break; }
      }
      let ticket = null; let kitchenError = null;
      if (kitchen && added.length > 0) {
        const payload = kitchenTicket(tab || selectedTabSummary, added, { serverName: user?.username || user?.name, note, tableLabels });
        if (payload) {
          try { ticket = (await restaurantOpsApi.createKitchenOrder(payload))?.order || null; }
          catch (error) { kitchenError = error; }
        }
      }
      return { added, refusal, ticket, kitchenError, kitchen };
    },
    onSuccess: ({ added, refusal, ticket, kitchenError, kitchen }) => {
      const done = new Set(added.map((l) => l.productId));
      setRound((lines) => lines.filter((l) => !done.has(l.productId)));
      refresh();
      if (added.length > 0 && !refusal) setNote('');
      if (refusal) {
        const unknown = refusal.error?.statusCode == null;
        toast.stop(unknown ? `We did not hear back about ${refusal.line.name}` : `${refusal.line.name} was not added`, {
          description: unknown
            ? 'It may or may not be on the tab. Check the tab before adding it again.'
            : `${refusalMessage(refusal.error, 'The server refused it.')} ${added.length} item${added.length === 1 ? ' was' : 's were'} added before it.`,
        });
      }
      if (kitchen && added.length > 0) {
        if (ticket) toast.go(`On the tab, and sent to the kitchen as ticket ${ticket.ticketNumber}`);
        else toast.stop('On the tab, but the kitchen did not get it', { description: `${kitchenError?.message || 'The ticket was refused.'} Tell the kitchen by hand.` });
      } else if (added.length > 0 && !refusal) {
        toast.go(`${added.length} item${added.length === 1 ? '' : 's'} added to the tab`);
      }
    },
  });

  const sendBillMutation = useMutation({
    mutationFn: () => marketplaceApi.finalizeDineInTab(selectedTabId),
    onSuccess: () => { refresh(); toast.go("Bill sent to the guest's app"); },
    onError: (error) => toast.stop(`The bill was not sent: ${refusalMessage(error, 'the server did not take it.')}`),
  });

  if (!can.manage) {
    return (
      <div data-testid="counter-refused" style={{ maxWidth: 520, margin: '60px auto', textAlign: 'center', padding: 24 }}>
        <h1 style={{ fontSize: 18, fontWeight: 700, color: 'var(--text)', margin: 0 }}>The counter is not open to you</h1>
        <p style={{ fontSize: 13.5, color: 'var(--text-3)', marginTop: 8, lineHeight: 1.5 }}>
          Running table tabs needs the dine-in right. Ask the owner to add it in Settings, under Team Access.
        </p>
      </div>
    );
  }

  const menuRefused = !canSeeMenu || isAdminView || menuQuery.error?.statusCode === 403;
  const locked = !selectedTabId
    ? 'Pick a tab, or open one, to start adding items.'
    : tab && tab.status !== 'OPEN'
      ? 'This tab has its bill and takes no more items.'
      : null;

  return (
    <div data-testid="counter" style={{ maxWidth: 1320, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHead
        title="Counter"
        lede="Table tabs: take the order, send it to the kitchen, take payment."
        actions={<Button variant="primary" size="sm" icon={Plus} onClick={() => { setOpenTabError(null); setIsNewTabOpen(true); }} data-testid="open-tab">Open a tab</Button>}
      />

      <section aria-label="Order line">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 10 }}>
          <h2 style={{ fontSize: 15, fontWeight: 650, color: 'var(--text)', margin: 0 }}>Order line</h2>
          {!tabsQuery.isLoading && !tabsQuery.isError && <span className="i-num" style={{ fontSize: 12.5, color: 'var(--text-3)' }}>{tabs.length} open</span>}
        </div>
        <OrderLine tabs={tabs} selectedId={selectedTabId} onSelect={pick} loading={tabsQuery.isLoading} failed={tabsQuery.isError} error={tabsQuery.error} now={now} tableLabels={tableLabels} />
      </section>

      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: '3 1 480px', minWidth: 0 }}>
          <MenuGrid products={products} loading={menuQuery.isLoading && canSeeMenu} failed={menuQuery.isError && !menuRefused} refused={menuRefused}
            // GET /api/business/products finds the business by who is asking
            // (the owner or their staff): an admin looking in is refused it.
            refusedWhy={isAdminView ? (
              <><strong style={{ color: 'var(--text)' }}>The menu is not shown in admin view.</strong> Azaman's server answers the product catalog only to the business's owner and staff, so items cannot be added to a tab from here.</>
            ) : null}
            currency={currency} quantities={quantities} onQuantity={setQuantity} locked={locked} />
        </div>
        <div style={{ flex: '1 1 340px', minWidth: 0, position: 'sticky', top: 16 }}>
          <TabPanel
            tab={selectedTabId ? tab : null}
            loading={!!selectedTabId && tabQuery.isLoading}
            failed={!!selectedTabId && tabQuery.isError}
            round={round} note={note} onNote={setNote}
            onQuantity={setQuantity} onClearRound={() => { setRound([]); setNote(''); }}
            taxPreset={taxPreset} can={can}
            busy={{ adding: addRoundMutation.isPending, billing: sendBillMutation.isPending }}
            onAdd={(how) => addRoundMutation.mutate(how)}
            onCash={() => { setCashClosed(false); setIsCashOpen(true); }}
            onSendBill={() => sendBillMutation.mutate()}
            onNew={() => { setOpenTabError(null); setIsNewTabOpen(true); }}
            tableLabels={tableLabels}
          />
        </div>
      </div>

      <OpenTabDialog
        open={isNewTabOpen} onClose={() => setIsNewTabOpen(false)}
        onOpen={(form) => { setOpenTabError(null); openTabMutation.mutate(form); }}
        busy={openTabMutation.isPending} error={openTabError}
        pastGuests={guestsQuery.data || []}
        locations={locationsQuery.data || []} locationsRefused={locationsQuery.isError}
        tables={tablesQuery.data || []} tablesLoading={tablesQuery.isLoading}
        onLocation={setNewTabLocationId}
      />

      <CashCloseDialog
        open={isCashOpen}
        onClose={() => {
          setIsCashOpen(false); refresh();
          // A tab that was just paid leaves the line; so does the panel.
          if (cashClosed) { setCashClosed(false); setSelectedTabId(null); setRound([]); setNote(''); }
        }}
        tab={tab} onTab={tab ? tabSubtotal(tab) : 0n}
        tax={tab ? estimateTax(tabSubtotal(tab), taxPreset) : null}
        close={marketplaceApi.cashCloseDineInTab}
        onDone={() => { setCashClosed(true); queryClient.invalidateQueries({ queryKey: ['openTabs'] }); }}
      />
    </div>
  );
}
