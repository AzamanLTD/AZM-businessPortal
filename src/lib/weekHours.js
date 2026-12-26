/**
 * The opening hours of a branch, as a form keeps them.
 *
 * The server stores { mon: 'closed' | 'HH:MM-HH:MM', ... } and leaves out a day
 * nobody spoke about; customers then read that the hours are not known. The
 * form must never turn a day that was not said into a closed one, or into hours
 * nobody chose. The whole day is 00:00-24:00, which a time box cannot show.
 */
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const DAY_LABELS = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
export const DAY_CHOICES = [
  { value: 'unsaid', label: 'Not said' },
  { value: 'times', label: 'From, to' },
  { value: 'all', label: '24 hours' },
  { value: 'closed', label: 'Closed' },
];

const ALL_DAY = '00:00-24:00';
const FIRST = { open: '08:00', close: '22:00' }; // what the boxes show once "From, to" is chosen
const CLOCK = /^(\d{1,2}):([0-5]\d)$/;

const clock = (text) => {
  const m = CLOCK.exec(String(text ?? '').trim());
  if (!m || Number(m[1]) > 24 || (Number(m[1]) === 24 && m[2] !== '00')) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
};

const parseDay = (raw) => {
  const said = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (said === 'closed') return { mode: 'closed', ...FIRST };
  const [open, close, ...more] = said.split('-').map(clock);
  if (!open || !close || more.length || open === '24:00') return { mode: 'unsaid', ...FIRST };
  if (open === '00:00' && close === '24:00') return { mode: 'all', ...FIRST };
  return { mode: 'times', open, close: close === '24:00' ? '00:00' : close };
};

export const parseWeek = (raw) => Object.fromEntries(DAYS.map((d) => [d, parseDay(raw?.[d])]));

/** What to send, or null when no day has been said. */
export function serializeWeek(week) {
  const out = {};
  for (const d of DAYS) {
    const { mode, open, close } = week[d];
    if (mode === 'closed') out[d] = 'closed';
    else if (mode === 'all') out[d] = ALL_DAY;
    else if (mode === 'times') out[d] = `${open}-${close}`;
  }
  return Object.keys(out).length ? out : null;
}

export const sameWeek = (a, b) => JSON.stringify(serializeWeek(a)) === JSON.stringify(serializeWeek(b));

/** A sentence about the first day that cannot be saved as it stands, or null. */
export function weekProblem(week) {
  for (const d of DAYS) {
    const { mode, open, close } = week[d];
    if (mode !== 'times') continue;
    if (!open || !close) return `Say when you open and close on ${DAY_LABELS[d]}.`;
    if (open === close) return `On ${DAY_LABELS[d]} the opening and closing time are the same. For the whole day choose "24 hours".`;
  }
  return null;
}

/** One line for the card of a branch. */
export function weekSummary(raw) {
  const week = parseWeek(raw);
  const count = (...modes) => DAYS.filter((d) => modes.includes(week[d].mode)).length;
  const open = count('times', 'all');
  const unsaid = count('unsaid');
  if (unsaid === 7) return 'Hours not set';
  if (count('all') === 7) return 'Open 24 hours, every day';
  const said = open === 7 ? 'Open every day'
    : open === 0 ? (unsaid ? 'No open day said' : 'Closed all week')
      : `Open ${open} day${open > 1 ? 's' : ''} a week`;
  return unsaid ? `${said}, ${unsaid} day${unsaid > 1 ? 's' : ''} not said` : said;
}
