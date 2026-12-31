import { request } from './apiCore';
import { workplaceRequest } from './workplaceRequest';

export const inGhana = iso => new Date(iso).toLocaleString('en-GB', {
  timeZone: 'Africa/Accra', dateStyle: 'medium', timeStyle: 'short',
});
export const validPass = pass => typeof pass === 'string' && /^AZEVENT1\.[A-Za-z0-9_-]{43}$/.test(pass);

export function eventIssue(start, end, location = '', capacity = '') {
  const from = Date.parse(start + 'Z');
  const to = Date.parse(end + 'Z');
  const now = Date.now();
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 'Add the start and end times.';
  if (from <= now) return 'Choose a future start time.';
  if (to <= from) return 'Choose an end time after the start.';
  if (to > now + 365 * 86400000) return 'Choose an end within the next 365 days.';
  if (location.trim().length > 120 || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(location)) return 'Use one line for the venue, up to 120 characters.';
  if (capacity && (!/^[1-9][0-9]{0,5}$/.test(capacity) || Number(capacity) > 100000)) return 'Enter a whole number from 1 to 100,000 or leave the limit blank.';
  return '';
}

function check(ok) {
  if (!ok) throw new Error('Refresh to check the latest event details.');
}

const timestamp = value => typeof value === 'string' && value.endsWith('Z') && Number.isFinite(Date.parse(value));
const count = n => Number.isSafeInteger(n) && n >= 0;
function eventDates(row) {
  return Number.isSafeInteger(row?.id) && row.id > 0 && timestamp(row.eventStartsAt) &&
    timestamp(row.eventEndsAt) && Date.parse(row.eventStartsAt) < Date.parse(row.eventEndsAt);
}

export function eventsFor(businessProfileId) {
  const send = workplaceRequest(request, businessProfileId);
  function scope(row) {
    check(typeof businessProfileId === 'string' && businessProfileId.trim() &&
      (!row || row.businessProfileId === businessProfileId));
  }
  return {
    async list(mode) {
      scope();
      const report = mode === 'attendance';
      check(report || mode === 'manage');
      const data = await send('/api/stories/events/' + mode + '?businessProfileId=' + encodeURIComponent(businessProfileId), { cache: 'no-store' });
      check(data?.success === true && Array.isArray(data.events) && (!report || timestamp(data.asOf)));
      const seen = new Set();
      const events = data.events.map(row => {
        scope(row);
        check(eventDates(row) && !seen.has(row.id) && count(row.attending) &&
          (row.caption == null || typeof row.caption === 'string'));
        seen.add(row.id);
        const { id, caption, eventStartsAt, eventEndsAt, attending, eventLocation } = row;
        check(eventLocation == null || (typeof eventLocation === 'string' && eventLocation.trim()
          && eventLocation.trim().length <= 120 && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(eventLocation)));
        const common = { id, businessProfileId, caption, eventStartsAt, eventEndsAt, attending, eventLocation: eventLocation?.trim() ?? null };
        if (report) {
          check(count(row.admitted) && row.admitted <= attending && Date.parse(eventStartsAt) <= Date.parse(data.asOf));
          return { ...common, admitted: row.admitted };
        }
        const { eventCapacity } = row;
        check(eventCapacity === null || (count(eventCapacity) && eventCapacity > 0 && eventCapacity <= 100000 && eventCapacity >= attending));
        return { ...common, eventCapacity };
      });
      return { events, asOf: report ? data.asOf : null };
    },
    async change(row, dates) {
      scope(row);
      check(eventDates(row));
      const cancel = dates === null;
      const { eventStartsAt, eventEndsAt } = cancel ? row : dates;
      check(eventDates({ id: row.id, eventStartsAt, eventEndsAt }));
      const answer = await send('/api/stories/' + row.id + '/schedule', {
        method: 'PUT', body: JSON.stringify({
          businessProfileId, expectedStartsAt: row.eventStartsAt, expectedEndsAt: row.eventEndsAt,
          ...(cancel ? { cancel: true } : { eventStartsAt, eventEndsAt }),
        }),
      });
      check(answer?.success === true && answer.storyId === String(row.id) && answer.cancelled === cancel &&
        answer.eventStartsAt === eventStartsAt && answer.eventEndsAt === eventEndsAt);
      return answer;
    },
    async admit(row, pass) {
      scope(row);
      check(eventDates(row) && validPass(pass));
      const answer = await send('/api/stories/' + row.id + '/admit', {
        method: 'POST', body: JSON.stringify({ businessProfileId, expectedStartsAt: row.eventStartsAt, pass }),
      });
      check(answer?.success === true && answer.storyId === String(row.id) &&
        answer.businessProfileId === businessProfileId && answer.eventStartsAt === row.eventStartsAt &&
        timestamp(answer.admittedAt) && Date.parse(answer.admittedAt) >= Date.parse(row.eventStartsAt) &&
        Date.parse(answer.admittedAt) < Date.parse(row.eventEndsAt));
      return answer.admittedAt;
    },
  };
}
