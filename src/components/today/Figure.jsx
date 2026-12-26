/**
 * One figure on the today page, drawn the same way everywhere: what it is at
 * the top, the number at the bottom (the folder-tab card of the reference
 * set, without the photo), a word about it under that.
 *
 *   loading   a still skeleton, the frame says "updating…"
 *   ready     the server's own number; the frame springs once when it arrives
 *   refused   "—" and why (the right it needs, or the business not verified)
 *   failed    "—" and "could not be loaded"; never a 0
 *
 * The state frame (src/stage/states) wraps only a figure that is on its way or
 * confirmed. A figure that failed is not "updating", so it is drawn without it.
 */
import { Link } from 'react-router-dom';
import { ChevronRight } from '@/components/icons';
import { Tag } from '@/components/instrument';
import { TwinStateFrame } from '@/stage';
import { refusalWords } from '@/lib/refusal';
import Count from '@/components/vertical/Count';

const TONE_WORD = { hold: 'Waiting', stop: 'Urgent' };
// A refusal whose error was not handed on is taken to be about a right.
const REFUSED = { statusCode: 403 };

/**
 * @param {object} props
 * @param {string} props.id            test id suffix and key
 * @param {string} [props.to]          where the work is done
 * @param {string} props.label
 * @param {any} [props.icon]
 * @param {'loading'|'ready'|'refused'|'failed'} props.state
 * @param {import('react').ReactNode} [props.value]   shown when ready
 * @param {import('react').ReactNode} [props.hint]
 * @param {'hold'|'stop'|null} [props.tone]   status colour and word, set only when something is wrong
 * @param {string|string[]} [props.right]
 * @param {any} [props.error]
 * @param {'full'|'lite'|'still'} [props.tier]
 * @param {number} [props.index]       position in the row, for the staggered entrance
 * @param {'line'|'tile'} [props.kind]   a box, or one line with the figure at its end
 * @param {string} [props.subject]     a box's colour, by what it is about (styles/desk.css)
 * @param {import('react').ReactNode} [props.drawing]  the figure as a picture, only when it is known
 */
export default function Figure({ id, to, label, icon: Icon, state, value, hint, tone = null, right, error, tier = 'full', index = 0, kind = 'tile', subject, drawing }) {
  const refusal = state === 'refused' ? refusalWords(error ?? REFUSED, { right }) : null;
  const Wrap = to ? Link : 'div';
  const known = state === 'ready';
  const card = (
    <Wrap {...(to ? { to: refusal?.to || to } : {})} className="td-fig" data-kind={kind} data-subject={subject} data-state={state} data-tone={known && tone ? tone : undefined}
      data-testid={`td-${id}`} style={{ '--i': index }}>
      <span className="td-fig__top">
        <span className="td-fig__label">{Icon ? <i className="td-fig__icon" aria-hidden><Icon size={17} strokeWidth={1.75} /></i> : null}{label}</span>
        {to ? <ChevronRight size={14} strokeWidth={1.75} aria-hidden /> : null}
      </span>
      {state === 'loading' ? (
        <span className="td-fig__skel" aria-hidden />
      ) : state === 'ready' ? (
        <span className="td-fig__value" data-long={typeof value === 'string' && value.length > 6 ? '' : undefined} data-testid={`td-${id}-value`}><Count value={value} tier={tier} /></span>
      ) : (
        <span className="td-fig__value td-fig__value--none" data-testid={`td-${id}-value`}>—</span>
      )}
      <span className="td-fig__foot">
        {state === 'ready' && tone ? <Tag tone={tone}>{TONE_WORD[tone]}</Tag> : null}
        <span className="td-fig__hint" data-testid={state === 'ready' ? undefined : `td-${id}-${state}`} role={state === 'ready' || state === 'loading' ? undefined : 'status'}>
          {state === 'refused' ? refusal.line : state === 'failed' ? 'Could not be loaded just now.' : state === 'ready' ? hint : null}
        </span>
      </span>
      {known && drawing ? <span className="td-fig__drawing">{drawing}</span> : null}
    </Wrap>
  );
  if (state === 'loading' || state === 'ready') {
    return (
      <TwinStateFrame serverState={state === 'ready' ? (value ?? '—') : undefined} tier={tier} className="td-frame">
        {card}
      </TwinStateFrame>
    );
  }
  return <div className="td-frame">{card}</div>;
}
