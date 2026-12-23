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
import { Copy, Search, Users } from '@/components/icons';
import { marketplaceApi } from '@/lib/marketplaceApi';
import { Avatar, Button, Card, CardBody, Empty, Failed, Input, PageHead, Skel, StatCard } from '@/components/instrument';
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
        <div className="i-stat-row">
          <StatCard
            label="Guests on record" icon={Users}
            value={list.data ? (list.data.guests.length >= LIST_LIMIT ? `${LIST_LIMIT}+` : list.data.guests.length) : null}
            hint={list.data?.guests.length >= LIST_LIMIT ? `Showing the first ${LIST_LIMIT}; search finds the others` : 'People who have had a tab here'}
            loading={right.pending || list.isLoading} failed={list.isError}
          />
        </div>

        <div className="i-toolbar">
          <div style={{ flex: '0 1 380px', minWidth: 0 }}>
            <Input icon={Search} aria-label="Search guests" placeholder="Name or AZM-ID" value={query} onChange={(e) => setQuery(e.target.value)}
              hint={query.trim().length > 0 && !searching ? `Type at least ${MIN_SEARCH} letters to search.` : undefined} />
          </div>
        </div>

        <Card style={{ minWidth: 0 }}>
          {loading ? (
            <CardBody><div style={{ display: 'grid', gap: 10 }}><Skel h={40} /><Skel h={40} /><Skel h={40} /></div></CardBody>
          ) : failure ? (
            <CardBody><Failed testId="guests-failed" title={failure.title} body={failure.body} onRetry={() => source.refetch()} /></CardBody>
          ) : guests.length === 0 ? (
            <Empty
              icon={Users}
              title={searching ? 'No guest found' : 'No guests yet'}
              body={searching ? 'Nobody who has had a tab here matches that. Check the spelling or the AZM-ID.' : 'Guests appear here after their first tab.'}
            />
          ) : (
            <div className="i-table-wrap">
              <table className="i-table">
                <thead><tr><th>Guest</th><th>AZM-ID</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {guests.map((guest) => (
                    <tr key={guest.id} data-testid={`guest-${guest.id}`}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <span style={{ flex: 'none', display: 'inline-flex' }}><Avatar name={guest.username} size={30} /></span>
                          <span className="i-strong" style={{ overflowWrap: 'anywhere' }}>{guest.username}</span>
                        </div>
                      </td>
                      <td><span className="i-code" style={{ color: 'var(--text-2)' }}>{guest.azamanId}</span></td>
                      <td style={{ textAlign: 'right' }}><Button size="sm" variant="ghost" icon={Copy} onClick={() => copy(guest)}>Copy ID</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <p className="i-small">
          Visits, spending and trust level are not available yet. Nothing in the server sends them.
        </p>
      </div>
    </div>
  );
}
