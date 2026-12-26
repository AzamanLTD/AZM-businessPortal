/**
 * Guest book: the people who have had a tab at this business.
 *
 * Read as the server sends it (controllers/dineInController.js getGuests and
 * searchGuests): { guests: [{ id, username, azamanId }] }. That is all the
 * server knows about a guest here, up to 50 of them from the list and up to 10
 * from a search. How often they came, what they spent and how far to trust them
 * are not sent by any route yet, so they are not shown.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, Users } from '@/components/icons';
import { marketplaceApi } from '@/lib/marketplaceApi';
import { Card, CardBody, Empty, Failed, PageHead, Skel } from '@/components/instrument';
import { Do, Find, Over, Row, Rows, Says, Who } from '@/components/rows/Rows';
import { toast } from '@/lib/toast';
import { failureText, useRight } from '@/lib/restaurantModel';

const LIST_LIMIT = 50;   // what the server returns at most
const MIN_SEARCH = 2;

function useDebounced(value, ms = 300) {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return out;
}

export default function Guests() {
  const right = useRight('restaurant.dinein.manage');
  const [query, setQuery] = useState('');
  const term = useDebounced(query.trim());
  const searching = term.length >= MIN_SEARCH;

  const list = useQuery({ queryKey: ['dine-in-guests'], queryFn: () => marketplaceApi.getGuests(), enabled: right.ask });
  const found = useQuery({
    queryKey: ['dine-in-guests-search', term],
    queryFn: () => marketplaceApi.searchGuest(term),
    enabled: right.ask && searching,
  });

  const source = searching ? found : list;
  const guests = source.data?.guests || [];
  const failure = source.isError ? failureText(source.error, 'the guest book') : null;
  const loading = right.pending || source.isLoading;

  const known = list.data?.guests.length;
  const says = query.trim() && !searching ? `Type at least ${MIN_SEARCH} letters to search.`
    : known == null ? '' : known >= LIST_LIMIT ? `The first ${LIST_LIMIT}. Search finds the others.`
      : `${known} ${known === 1 ? 'guest' : 'guests'} on record`;

  const copy = async (guest) => {
    try {
      await navigator.clipboard.writeText(guest.azamanId);
      toast.go(`${guest.azamanId} copied`);
    } catch {
      toast.stop('Could not copy. Select the ID and copy it by hand.');
    }
  };

  if (right.denied) {
    return (
      <div data-testid="guest-book">
        <PageHead title="Guest book" lede="The people who have had a tab here." />
        <Card>
          <CardBody>
            <Failed title="You do not have access to the guest book"
              body="Seeing guests needs the right “restaurant.dinein.manage”. Ask the owner to give it to you." />
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div data-testid="guest-book">
      <PageHead title="Guest book" lede="The people who have had a tab here: find one by name or AZM-ID." />

      <div className="i-stack">
        <Over>
          <Find name="Search guests" placeholder="Name or AZM-ID" value={query} onChange={setQuery} />
          <p className="i-small" aria-live="polite">{says}</p>
        </Over>

        {loading ? (
          <Card><CardBody><div style={{ display: 'grid', gap: 10 }}><Skel h={40} /><Skel h={40} /><Skel h={40} /></div></CardBody></Card>
        ) : failure ? (
          <Card><CardBody><Failed testId="guests-failed" title={failure.title} body={failure.body} onRetry={() => source.refetch()} /></CardBody></Card>
        ) : guests.length === 0 ? (
          <Card>
            <Empty
              icon={Users}
              title={searching ? 'No guest found' : 'No guests yet'}
              body={searching ? 'Nobody who has had a tab here matches that. Check the spelling or the AZM-ID.' : 'Guests appear here after their first tab.'}
            />
          </Card>
        ) : (
          <Rows name="Guests" dots={false}>
            {guests.map((guest) => (
              <Row key={guest.id} testId={`guest-${guest.id}`}>
                <Who name={guest.username} detail={guest.azamanId} />
                <Says><Do icon={Copy} label={`Copy the ID of ${guest.username}`} onClick={() => copy(guest)}>Copy ID</Do></Says>
              </Row>
            ))}
          </Rows>
        )}

        <p className="i-small">
          Visits, spending and trust level are not available yet. Nothing in the server sends them.
        </p>
      </div>
    </div>
  );
}
