/**
 * Which dishes are sold out, kept true while the kitchen's tickets stay open.
 *
 * A scoped socket signal asks for a fresh list. Polling covers missed events,
 * older servers and disconnected clients while the ticket page is visible.
 * The person's own change always wins over an answer that was already on its
 * way: that answer is dropped, the confirmed row is put in its place, and the
 * list is asked for once more when the last change has settled.
 */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { restaurantOpsApi } from '@/lib/marketplaceApi';
import { readSoldOut } from '@/lib/productsModel';
import { qk } from '@/lib/queryKeys';
import { getSocket } from '@/lib/socket';
import { usePaneActive } from '@/lib/paneActive';
import { toast } from '@/lib/toast';

/** The pace Home asks the same list at. */
export const SOLD_OUT_EVERY = 30_000;

const changeKey = (businessId) => ['kitchen', businessId, 'change-sold-out'];

/** "Jollof is", "Jollof and Waakye are", "5 dishes are". */
function subject(names) {
  if (names.length === 1) return `${names[0]} is`;
  if (names.length > 3) return `${names.length} dishes are`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} are`;
}

/**
 * @param {object} options
 * @param {string|undefined} options.businessId
 * @param {boolean} options.canRead  holds the right the list is answered on
 * @param {boolean} options.showing  the marks are on screen
 * @param {Map<string, string>} options.dishes  product id to name, for the dishes on the tickets shown
 * @param {(err: Error) => void} options.onRefused
 */
export function useKitchenSoldOut({ businessId, canRead, showing, dishes, onRefused }) {
  const client = useQueryClient();
  const readable = Boolean(canRead && businessId);

  const list = useQuery({
    queryKey: qk.kitchen.soldOut(businessId),
    queryFn: async () => readSoldOut(await restaurantOpsApi.get86edItems(businessId)),
    enabled: readable && showing,
    // A refusal is not asked again until the person presses Try again or their rights change.
    refetchInterval: (query) => (query.state.error?.statusCode === 403 ? false : SOLD_OUT_EVERY),
  });
  const active = usePaneActive();
  const subscribe = active && readable && showing && list.error?.statusCode !== 403;
  useEffect(() => {
    if (!subscribe) return undefined;
    const socket = getSocket();
    if (!socket) return undefined;
    const selection = { businessProfileId: businessId };
    const queryKey = qk.kitchen.soldOut(businessId);
    let timer;
    let disposed = false;
    const requestList = (event) => {
      if (disposed || event?.businessProfileId !== businessId || timer) return;
      timer = setTimeout(async () => {
        timer = undefined;
        // A pending local change already rereads the list after settling.
        if (document.hidden || client.isMutating({ mutationKey: changeKey(businessId) })) return;
        await client.cancelQueries({ queryKey, exact: true });
        if (!disposed) client.invalidateQueries({ queryKey, exact: true });
      }, 200);
    };
    const join = () => socket.timeout(5000).emit('join_business_menu', selection, (err, ack) => {
      // A change between the first HTTP read and joining the room is possible.
      if (!err && ack?.ok === true) requestList(ack);
    });
    socket.on('connect', join);
    socket.on('business_menu_changed', requestList);
    if (socket.connected) join();
    return () => {
      disposed = true;
      clearTimeout(timer);
      socket.off('connect', join);
      socket.off('business_menu_changed', requestList);
      if (socket.connected) socket.emit('leave_business_menu', selection);
    };
  }, [businessId, client, subscribe]);

  const rows = readable ? list.data : undefined;
  const ids = useMemo(() => new Set((rows || []).map((p) => p.id)), [rows]);

  // Every change still on its way, not only the last one pressed.
  const changing = useMutationState({
    filters: { mutationKey: changeKey(businessId), status: 'pending' },
    select: (mutation) => mutation.state.variables?.productId,
  });

  const current = useRef(null);
  useLayoutEffect(() => {
    current.current = businessId;
    return () => { current.current = null; };
  }, [businessId]);
  const onTickets = useRef(dishes);
  onTickets.current = dishes;
  // What this screen has already told the person: { businessId, ids }.
  const told = useRef(null);

  const change = useMutation({
    mutationKey: changeKey(businessId),
    mutationFn: ({ businessId: at, productId, is86ed }) => restaurantOpsApi.toggle86({ productId, is86ed, businessId: at }),
    onMutate: ({ businessId: at }) => client.cancelQueries({ queryKey: qk.kitchen.soldOut(at) }),
    onSuccess: async ({ product }, { businessId: at, productId, name, is86ed }) => {
      const queryKey = qk.kitchen.soldOut(at);
      await client.cancelQueries({ queryKey });
      // Their own change is confirmed by the message below, not announced a second time.
      if (told.current?.businessId === at) {
        if (is86ed) told.current.ids.add(productId); else told.current.ids.delete(productId);
      }
      // Only a list that was read can be corrected: one row alone is not the list.
      client.setQueryData(queryKey, (old) => {
        if (!old) return old;
        const others = old.filter((p) => p.id !== productId);
        return is86ed ? [...others, product] : others;
      });
      if (current.current === at) toast.go(is86ed ? `${name} is sold out` : `${name} is back on the menu`);
    },
    onError: (err, { businessId: at }) => { if (current.current === at) onRefused(err); },
    onSettled: (_data, _err, { businessId: at }) => {
      // This change still counts as running here, so 1 means it is the last.
      if (client.isMutating({ mutationKey: changeKey(at) }) === 1) {
        client.invalidateQueries({ queryKey: qk.kitchen.soldOut(at) });
      }
    },
  });

  // Say what changed elsewhere, for the dishes on the tickets. The first answer
  // for a business is where things stand, not news. While a change of their own
  // is on its way the comparison waits, so it is never mistaken for a colleague's.
  const busy = changing.length > 0;
  useEffect(() => {
    if (!rows || busy) return;
    const before = told.current?.businessId === businessId ? told.current.ids : null;
    told.current = { businessId, ids: new Set(ids) };
    if (!before) return;
    const named = (list_) => list_.filter((id) => onTickets.current.has(id)).map((id) => onTickets.current.get(id));
    const out = named([...ids].filter((id) => !before.has(id)));
    const back = named([...before].filter((id) => !ids.has(id)));
    // The toast host is a polite live region, so this is read out as well as shown.
    const said = [
      out.length > 0 && `${subject(out)} now sold out`,
      back.length > 0 && `${subject(back)} back on the menu`,
    ].filter(Boolean).join('. ');
    if (said) toast.neutral(said);
  }, [rows, ids, busy, businessId]);

  return {
    ids,
    isChanging: (productId) => changing.includes(productId),
    change: (productId, name, is86ed) => change.mutate({ businessId, productId, name, is86ed }),
    // A list never read goes back to "pending" on each new try; it has still failed until one is answered.
    failed: readable && (list.isError || (!list.data && list.errorUpdateCount > 0)),
    known: Boolean(rows),
    checking: list.isFetching,
    retry: () => list.refetch(),
  };
}
