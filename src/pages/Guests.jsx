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
import { Ban, Copy, Search, Users } from 'lucide-react';
import { marketplaceApi } from '@/lib/marketplaceApi';
import { Avatar, Button, Card, Empty, Failed, Input, PageHead, Skel, StatCard } from '@/components/instrument';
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
        <Empty icon={Ban} title="You do not have access to the guest book"
          body="Seeing guests needs the right “restaurant.dinein.manage”. Ask the owner to give it to you." />
      </div>
    );
  }

  return (
    <div data-testid="guest-book">
      <PageHead title="Guest book" lede="The people who have had a tab here: find one by name or AZM-ID." />

      <div className="i-stat-row" style={{ marginBottom: 16 }}>
        <StatCard
          label="Guests on record" icon={Users}
          value={list.data ? (list.data.guests.length >= LIST_LIMIT ? `${LIST_LIMIT}+` : list.data.guests.length) : null}
          hint={list.data?.guests.length >= LIST_LIMIT ? `Showing the first ${LIST_LIMIT}; search finds the others` : 'People who have had a tab here'}
          loading={right.pending || list.isLoading} failed={list.isError}
        />
      </div>

      <div style={{ maxWidth: 380, marginBottom: 14 }}>
        <Input icon={Search} aria-label="Search guests" placeholder="Name or AZM-ID" value={query} onChange={(e) => setQuery(e.target.value)}
          hint={query.trim().length > 0 && !searching ? `Type at least ${MIN_SEARCH} letters to search.` : undefined} />
      </div>

      <Card flush>
        {loading ? (
          <div style={{ padding: 14, display: 'grid', gap: 10 }}><Skel h={40} /><Skel h={40} /><Skel h={40} /></div>
        ) : failure ? (
          <div style={{ padding: 14 }}><Failed testId="guests-failed" title={failure.title} body={failure.body} onRetry={() => source.refetch()} /></div>
        ) : guests.length === 0 ? (
          <Empty
            icon={Users}
            title={searching ? 'No guest found' : 'No guests yet'}
            body={searching ? 'Nobody who has had a tab here matches that. Check the spelling or the AZM-ID.' : 'Guests appear here after their first tab.'}
          />
        ) : (
          <table className="i-table">
            <thead><tr><th>Guest</th><th>AZM-ID</th><th /></tr></thead>
            <tbody>
              {guests.map((guest) => (
                <tr key={guest.id} data-testid={`guest-${guest.id}`}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <Avatar name={guest.username} size={30} />
                      <span style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{guest.username}</span>
                    </div>
                  </td>
                  <td><span className="i-num" style={{ font: '500 12.5px/1 var(--font-mono, var(--font))', color: 'var(--text-2)' }}>{guest.azamanId}</span></td>
                  <td style={{ textAlign: 'right' }}><Button size="xs" variant="ghost" icon={Copy} onClick={() => copy(guest)}>Copy ID</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <p style={{ margin: '14px 0 0', font: '400 12.5px/1.5 var(--font)', color: 'var(--text-3)' }}>
        Visits, spending and trust level are not available yet. Nothing in the server sends them.
      </p>
    </div>
  );
}
