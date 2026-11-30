/**
 * A request that did not come back, said as what it was.
 *
 * A refusal (403) is the server saying this person does not hold a right, and
 * it names the right; it is not a network error, and trying again will not
 * change it, so it offers no retry. Anything else could not be loaded just now
 * and can be tried again. Neither is ever drawn as an empty list or a zero.
 *
 *   <QueryFailed query={ordersQuery} what="The orders" right="orders.view" />
 *   <QueryFailed query={q} what="Stock levels" inline />
 */
import { Failed } from '@/components/instrument';
import { businessRefusal } from '@/lib/refusal';

/** The server's refusal of a right (HTTP 403), as the portal's request client reports it. */
export const isRefused = (error) => error?.statusCode === 403;

/** The right(s) a refusal is about, as words: "reservations.view" or "marketing.view, reviews.view or reviews.respond". */
export const rightWords = (right) => {
  const keys = [].concat(right || []).filter(Boolean);
  if (keys.length === 0) return null;
  if (keys.length === 1) return keys[0];
  return `${keys.slice(0, -1).join(', ')} or ${keys[keys.length - 1]}`;
};

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** `what` is a lower-case noun phrase: "the orders", "stock levels", "this invoice". */
export default function QueryFailed({ query, error, what = 'this', right, inline = false, testId, onRetry }) {
  const failure = error ?? query?.error;
  const retry = onRetry || (query?.refetch ? () => query.refetch() : undefined);
  // Refused because of the business (not verified yet, suspended), not a right.
  const business = businessRefusal(failure);
  if (business) {
    return <Failed inline={inline} testId={testId} title={inline ? `${business.title} ${business.body}` : business.title} body={inline ? undefined : business.body} />;
  }
  if (isRefused(failure)) {
    const words = rightWords(right);
    return (
      <Failed
        inline={inline}
        testId={testId}
        title={`You do not have the right to see ${what}.`}
        body={words
          ? `The server needs ${words}. Ask the owner to add it in Settings, under Team Access.`
          : (failure?.message || 'The server did not allow it.')}
      />
    );
  }
  return <Failed inline={inline} testId={testId} title={`${capital(what)} could not be loaded just now.`} onRetry={retry} />;
}
