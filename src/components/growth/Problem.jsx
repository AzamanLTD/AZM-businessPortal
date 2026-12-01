// src/components/growth/Problem.jsx
// A failed or refused request, said as one. A 403 names the right the person
// lacks; anything else says it could not be loaded, with a way to try again.
import { Failed } from '@/components/instrument';
import { isRefusal, listRights } from '@/lib/growthShared';
import { businessRefusal } from '@/lib/refusal';

/**
 * @param {object} props
 * @param {any} props.error          what the request threw
 * @param {string} props.what        what was being read, lower case ("the order history")
 * @param {string|string[]} [props.right]  the right the server asks for
 * @param {() => void} [props.onRetry]
 * @param {boolean} [props.inline]   the short form, inside a card or a tile
 * @param {string} [props.testId]
 */
export function Problem({ error, what, right, onRetry, inline = true, testId }) {
  // Refused because of the business (not verified yet, suspended), not a right.
  const business = businessRefusal(error);
  if (business) {
    return <Failed inline={inline} testId={testId} title={inline ? `${business.title} ${business.body}` : business.title} body={inline ? undefined : business.body} />;
  }
  if (isRefusal(error)) {
    const needs = right ? ` It needs ${listRights(right)}.` : '';
    return (
      <Failed
        inline={inline}
        testId={testId}
        title={`The server refused ${what} for this account.${inline ? needs : ''}`}
        body={inline ? undefined : needs.trim() || undefined}
      />
    );
  }
  const text = `${what.charAt(0).toUpperCase()}${what.slice(1)} could not be loaded just now.`;
  return <Failed inline={inline} testId={testId} title={text} onRetry={onRetry} />;
}

/** The person lacks a right, so nothing was asked. */
export function NoRight({ what, right, inline = true, testId }) {
  return (
    <Failed
      inline={inline}
      testId={testId}
      title={`You do not have the right to see ${what}.${inline ? ` It needs ${listRights(right)}.` : ''}`}
      body={inline ? undefined : `It needs ${listRights(right)}.`}
    />
  );
}
