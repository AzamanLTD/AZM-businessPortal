/**
 * How many team messages wait for this person at the business on screen
 * (GET /api/business-os/employees/team/unread: numbers only, never a name or
 * a word of a message).
 *
 * Undefined whenever there is nothing to say: off duty (the server names only
 * businesses the person owns or is clocked in at), an admin looking in, or a
 * count that could not be checked just now, so an old figure is never left
 * calling someone who has clocked out. The server is not asked while the
 * window is hidden, and nothing is pushed or sounded.
 */
import { useQuery } from '@tanstack/react-query';
import { teamChat } from '@/lib/api';
import { qk } from '@/lib/queryKeys';

const EVERY = 60_000;

export function useTeamUnread({ businessId, userId, enabled = true }) {
  const on = Boolean(enabled && businessId && userId);
  const { data, isError } = useQuery({
    queryKey: qk.teamChat.unread(userId),
    queryFn: async () => {
      const answer = await teamChat.unread();
      if (answer?.success !== true || !Array.isArray(answer.businesses)) throw new Error('The server answered in a shape the menu does not know.');
      return answer.businesses;
    },
    enabled: on,
    staleTime: 0,
    gcTime: 0,
    placeholderData: () => undefined, // never another person's count
    refetchInterval: EVERY,
    refetchIntervalInBackground: false,
  });
  if (!on || isError) return undefined;
  const count = data?.find((b) => b.businessId === businessId)?.unreadCount;
  return Number.isInteger(count) ? count : undefined;
}
