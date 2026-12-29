/**
 * The restaurant counter: the order line across the top, the menu on the
 * left, the picked tab's order on the right.
 *
 * It is built only on what the server really does today:
 *   - a tab is opened for a guest with an Azaman account, in cedis, and is
 *     closed here with cash (an older in-app tab, priced in dollars, is still
 *     served: its bill is sent to the guest's app, and every figure on it is
 *     shown in cedis at the server rate, marked ≈);
 *   - items go on the tab one request each; the server prices them;
 *   - each dish goes on with its size, its extras and the note, and the
 *     server gives it its kitchen ticket in the same step: nothing else is
 *     sent to the kitchen from here;
 *   - a guest without the app gets a walk-in tab: named, or by its table,
 *     in cedis, and closed here with cash.
 * A sale with no tab is the till's (Point of sale), not the counter's.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Plus } from '@/components/icons';

import { marketplaceApi, bookingOpsApi, restaurantOpsApi } from '../lib/marketplaceApi';
import { products as productsApi, locations as locationsApi } from '../lib/api';
import { usePermission } from '../hooks/usePermission';
import { useAuth } from '../lib/AuthContext';
import DutyHandovers from '@/components/DutyHandovers';
import { Empty, PageHead } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { refusalMessage } from '@/lib/refusal';
import {
  byBillRequest, estimateTax, guestsFrom, openTabsFrom, priceFor, tabCurrency, tabFrom, tabSubtotal,
} from '@/lib/counterModel';
import ChooseOptions from '@/components/counter/ChooseOptions';
import { choiceWords, choicesOf, lineKey, priceWith } from '@/lib/itemChoices';
import OrderLine from '@/components/counter/OrderLine';
import MenuGrid from '@/components/counter/MenuGrid';
import { loadCatalog } from '@/lib/posCatalog';
import { TablePayments } from '@/components/payments/PaymentLink';
import TabPanel from '@/components/counter/TabPanel';
import { CashCloseDialog, OpenTabDialog } from '@/components/counter/CounterDialogs';
import { useRoom } from '@/components/counter/useRoom';
import '@/styles/counter.css';

// Kept as this page's exports: other code and tests import them from here.
export { openTabsFrom, byBillRequest };

const MENU_RIGHTS = ['restaurant.menu.view', 'restaurant.menu.manage', 'retail.view', 'retail.manage'];

export default function DineInV2() {
  const queryClient = useQueryClient();
  const { bizProfile, isAdminView, isAdmin } = useAuth();
  const { hasPermission, isOwner, status } = usePermission();
  const can = {
    manage: hasPermission('restaurant.dinein.manage'),
    cash: hasPermission('orders.manage'),
  };
  const canSeeMenu = hasPermission(MENU_RIGHTS);
  // GET /api/business-os/tax-presets answers the owner, staff with an invoice
  // or settings right, and an admin looking in (businessTaxPresetCanonicalRoutes.js).
  const canSeeTax = isOwner || isAdminView || hasPermission(['invoices.view', 'invoices.manage', 'settings.manage']);

  const [selectedTabId, setSelectedTabId] = useState(null);
  const [round, setRound] = useState([]);          // [{ key, productId, name, selection?, choices?, unit: BigInt, quantity }]
  const [choosing, setChoosing] = useState(null);  // the dish whose size or extras are being asked for
  const [note, setNote] = useState('');
  const [isNewTabOpen, setIsNewTabOpen] = useState(false);
  const [newTabLocationId, setNewTabLocationId] = useState('');
  const [openTabError, setOpenTabError] = useState(null);
  const [isCashOpen, setIsCashOpen] = useState(false);
  const [cashClosed, setCashClosed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // How much room the counter has on its sheet decides how it is laid out.
  const [frame, room] = useRoom();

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
    placeholderData: () => undefined,
    queryFn: async () => tabFrom(await marketplaceApi.getDineInTab(selectedTabId)),
    enabled: can.manage && !!selectedTabId,
  });
  const tab = tabQuery.data || null;
  const currency = tabCurrency(tab || selectedTabSummary || { currency: 'GHS' });

  // The menu is the picked tab's branch's menu; with no tab picked, the whole one.
  const menuLocationId = selectedTabId ? (tab?.locationId || selectedTabSummary?.locationId || '') : '';
  const menuKey = ['dineInProducts', bizProfile?.id, menuLocationId];
  const menuQuery = useQuery({
    queryKey: menuKey,
    placeholderData: () => undefined,
    retry: false,
    queryFn: async ({ signal }) => {
      const held = () => queryClient.getQueryData(menuKey);
      const menu = await loadCatalog(params => productsApi.list({
        ...params, ...(menuLocationId ? { locationId: menuLocationId } : {}),
      }), {
        signal,
        onProgress: page => {
          if (!held()?.complete && page.products.length > (held()?.products.length ?? 0)) {
            queryClient.setQueryData(menuKey, page);
          }
        },
      });
      if (!menu.complete && held()?.complete) throw new Error('Incomplete menu refresh');
      return menu;
    },
    // The product catalog finds the business by who asks: an admin looking in
    // is refused it, so it is not asked for (src/lib/adminContract.js).
    enabled: can.manage && canSeeMenu && !isAdminView,
    staleTime: 60_000,
  });
  const products = menuQuery.data?.products || [];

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
    setSelectedTabId(tabId); setRound([]); setNote(''); setChoosing(null);
  };

  // ── This round ───────────────────────────────────────────────────────────
  const quantities = useMemo(() => round.reduce((all, l) => ({ ...all, [l.productId]: (all[l.productId] || 0) + l.quantity }), {}), [round]);
  const setLine = (key, quantity) => setRound((lines) => {
    const q = Math.max(0, Math.min(50, quantity));
    return q === 0 ? lines.filter((l) => l.key !== key) : lines.map((l) => (l.key === key ? { ...l, quantity: q } : l));
  });
  /** One more of a dish, with its choices. Two sizes of one dish are two lines. */
  const addOne = (product, selection = null) => {
    const key = lineKey(product.id, selection);
    const base = priceFor(product, currency);
    const priced = base == null ? null : selection ? priceWith(product, selection, Number(base)) : base;
    if (priced == null) return;
    setRound((lines) => (lines.some((l) => l.key === key)
      ? lines.map((l) => (l.key === key ? { ...l, quantity: Math.min(50, l.quantity + 1) } : l))
      : [...lines, {
        key, productId: product.id, name: product.name, unit: BigInt(priced), quantity: 1,
        ...(selection ? { selection, choices: choiceWords(selection) } : {}),
      }]));
  };
  // The menu's own plus and minus.
  const setQuantity = (product, quantity) => {
    const now = quantities[product.id] || 0;
    if (quantity > now) {
      // An older tab priced in dollars has no cedi price for a choice: the dish goes on as it is.
      if (currency === 'GHS' && choicesOf(product).length > 0) setChoosing(product);
      else addOne(product);
      return;
    }
    if (quantity === 0) {   // off altogether, in every size it was put on in
      setRound((lines) => lines.filter((l) => l.productId !== product.id));
      return;
    }
    const line = [...round].reverse().find((l) => l.productId === product.id);
    if (line) setLine(line.key, line.quantity - 1);
  };

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['dineInTab', selectedTabId] });
    queryClient.invalidateQueries({ queryKey: ['openTabs'] });
  };

  // ── Changes ──────────────────────────────────────────────────────────────
  const openTabMutation = useMutation({
    mutationFn: ({ customerAzamanId, locationId, tableId, currency: tabCcy, walkIn, guestLabel }) =>
      marketplaceApi.openDineInTab(bizProfile?.id, walkIn ? undefined : customerAzamanId, {
        locationId: locationId || undefined, tableId: tableId || undefined,
        // A walk-in tab is a cedi tab: the server refuses any other.
        currency: walkIn || tabCcy === 'GHS' ? 'GHS' : undefined,
        walkIn: !!walkIn, guestLabel: walkIn ? guestLabel || undefined : undefined,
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
  // person is told which. The kitchen gets each dish with it.
  const addRoundMutation = useMutation({
    mutationFn: async () => {
      const said = note.trim().slice(0, 300);
      const added = [];
      let refusal = null;
      for (const line of round) {
        try {
          await marketplaceApi.addDineInItem(selectedTabId, {
            productId: line.productId, name: line.name, quantity: line.quantity, send: true,
            ...(line.selection ? { selection: line.selection } : {}), ...(said ? { note: said } : {}),
          });
          added.push(line);
        } catch (error) { refusal = { line, error }; break; }
      }
      return { added, refusal };
    },
    onSuccess: ({ added, refusal }) => {
      const done = new Set(added.map((l) => l.key));
      setRound((lines) => lines.filter((l) => !done.has(l.key)));
      refresh();
      if (added.length > 0 && !refusal) setNote('');
      if (refusal) {
        const unknown = refusal.error?.statusCode == null;
        toast.stop(unknown ? `We did not hear back about ${refusal.line.name}` : `${refusal.line.name} was not added`, {
          description: unknown
            ? 'It may or may not be on the tab. Check the tab before adding it again.'
            : `${refusalMessage(refusal.error, 'Azaman refused it.')} ${added.length} item${added.length === 1 ? ' was' : 's were'} added before it.`,
        });
      }
      if (added.length > 0 && !refusal) toast.go(`On the tab, and with the kitchen: ${added.length} ${added.length === 1 ? 'item' : 'items'}`);
    },
  });

  // What a guest ordered from their own phone waits for somebody's yes.
  const confirmMutation = useMutation({
    mutationFn: (tabId) => restaurantOpsApi.confirmTabKitchen(tabId),
    onSuccess: (answer) => {
      refresh();
      const n = answer?.confirmed?.length || 0;
      toast.go(n ? `With the kitchen: ${n} ${n === 1 ? 'dish' : 'dishes'}` : 'Nothing was waiting any more');
    },
    onError: (error) => toast.stop(`Not sent to the kitchen: ${refusalMessage(error, 'try again.')}`),
  });

  const sendBillMutation = useMutation({
    mutationFn: () => marketplaceApi.finalizeDineInTab(selectedTabId),
    onSuccess: () => { refresh(); toast.go("Bill sent to the guest's app"); },
    onError: (error) => toast.stop(`The bill was not sent: ${refusalMessage(error, 'Azaman did not take it.')}`),
  });

  if (!can.manage) {
    return (
      <div data-testid="counter-refused">
        <PageHead title="Counter" lede="Table tabs: take the order, send it to the kitchen, take payment." />
        <Empty icon={Ban} title="The counter is not open to you"
          body="Running table tabs needs the dine-in right. Ask the owner to add it in Settings, under Team Access." />
      </div>
    );
  }

  const menuRefused = !canSeeMenu || isAdminView || [401, 403].includes(menuQuery.error?.statusCode);
  const locked = !selectedTabId
    ? 'Pick a tab, or open one, to start adding items.'
    : tab && tab.status !== 'OPEN'
      ? 'This tab has its bill and takes no more items.'
      : null;

  return (
    <div ref={frame} data-testid="counter" className="pos" data-size={room} data-parts="off">
      <h1 className="sr-only">Counter</h1>
      {/* The line: opening a tab, then every open tab. The ticket's own action
          is the one main action of the view, so opening a tab is a plain tile. */}
      <section aria-label="Order line" className="pos-row">
        <button type="button" className="pos-new" data-testid="open-tab" onClick={() => { setOpenTabError(null); setIsNewTabOpen(true); }}>
          <span className="pos-new__icon" aria-hidden><Plus size={18} strokeWidth={2} /></span>
          <span className="pos-new__words">Open a tab</span>
          <span className="pos-new__count">
            {tabsQuery.isLoading ? 'Loading tabs…' : tabsQuery.isError ? 'Tabs not known' : `${tabs.length} open`}
          </span>
        </button>
        <OrderLine tabs={tabs} selectedId={selectedTabId} onSelect={pick} loading={tabsQuery.isLoading} failed={tabsQuery.isError} error={tabsQuery.error} now={now} tableLabels={tableLabels} />
      </section>

      <div className="pos-body">
        <MenuGrid key={JSON.stringify(menuKey)} businessId={bizProfile?.id} products={menuRefused ? [] : products}
          loading={menuQuery.isLoading && canSeeMenu} failed={menuQuery.isError && !menuQuery.data} refused={menuRefused}
          partial={menuQuery.data?.complete === false} refreshing={menuQuery.isFetching}
          stale={menuQuery.isError && !!menuQuery.data} retry={() => menuQuery.refetch()}
          // GET /api/business/products finds the business by who is asking
          // (the owner or their staff): an admin looking in is refused it.
          refusedWhy={isAdminView ? (
            <><strong className="i-strong">The menu is not shown to an administrator.</strong> Only the owner and their team can add dishes to a table.</>
          ) : null}
          currency={currency} quantities={quantities} onQuantity={setQuantity} locked={locked} />
        <TabPanel
          room={room}
          tab={selectedTabId ? tab : null}
          loading={!!selectedTabId && tabQuery.isLoading}
          failed={!!selectedTabId && tabQuery.isError}
          round={round} note={note} onNote={setNote}
          onQuantity={setLine} onClearRound={() => { setRound([]); setNote(''); }}
          taxPreset={taxPreset} can={can}
          payments={tab?.status && tab.status !== 'OPEN' ? <TablePayments tab={tab} /> : null}
          busy={{ adding: addRoundMutation.isPending, billing: sendBillMutation.isPending, confirming: confirmMutation.isPending }}
          onConfirm={() => confirmMutation.mutate(selectedTabId)}
          onAdd={() => addRoundMutation.mutate()}
          onCash={() => { setCashClosed(false); setIsCashOpen(true); }}
          onSendBill={() => sendBillMutation.mutate()}
          onNew={() => { setOpenTabError(null); setIsNewTabOpen(true); }}
          tableLabels={tableLabels}
        />
      </div>

      {/* On-duty waiters have their own controls under Home's floor alerts.
          The counter also carries unresolved cover for whoever assigns tables. */}
      {status === 'resolved' && !isAdmin && !isAdminView && tabsQuery.isSuccess
        && (isOwner || hasPermission('restaurant.floor.assign')) && (
          <DutyHandovers kind="TABLE" businessId={bizProfile?.id} onChanged={refresh} />
        )}

      {choosing && (
        <ChooseOptions product={choosing} base={Number(priceFor(choosing, 'GHS'))} into="round"
          onClose={() => setChoosing(null)} onDone={(selection) => { addOne(choosing, selection); setChoosing(null); }} />
      )}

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
