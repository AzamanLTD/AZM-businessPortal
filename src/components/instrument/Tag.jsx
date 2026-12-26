import clsx from 'clsx';

import { StateMark } from './StateMark';

/**
 * A status: a word on a label in the colour of its state, never a coloured dot
 * beside it. `mark` draws what kind of state it is (StateMark): live, paused,
 * waiting, done or stopped. `live` is the short way to write mark="live", for a
 * state that is going on right now (on duty, cooking).
 */
export function Tag({ tone = 'neutral', live = false, mark = live ? 'live' : undefined, children, className }) {
  return (
    <span className={clsx('i-tag', `i-tag--${tone}`, className)}>
      {mark ? <StateMark of={mark} /> : null}
      {children}
    </span>
  );
}
