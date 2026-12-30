import { onlineManager } from '@tanstack/react-query';
import { request } from './apiCore';
import { canEstimate } from './kitchenEstimate';

export const instructionLimit = 500;
export const singleLine = (text) => typeof text === 'string' && !/[\p{Cc}\u2028\u2029]/u.test(text);

export function canReviewInstructions(ticket, businessId) {
  return canEstimate(ticket, businessId)
    && ticket.businessOrderId == null && ticket.businessOrder == null
    && Array.isArray(ticket.items) && ticket.items.some((line) => ['NEW', 'PREPARING'].includes(line?.status))
    && ticket.items.every((line) => ['NEW', 'PREPARING', 'CANCELLED'].includes(line?.status))
    && (ticket.specialInstructions == null || typeof ticket.specialInstructions === 'string');
}

export function awaitingInstructions(ticket, options) {
  return ticket.needsInstructionReview === true || Boolean(options?.savingId && options.savingId === ticket.id);
}

export function amendedNote(ticket, addition) {
  const prior = ticket.specialInstructions?.trim();
  return prior ? `${prior}\n${addition.trim()}` : addition.trim();
}

export async function changeInstructions({ at, ticket, acknowledge, note }) {
  const invalid = () => new Error('Instruction change not confirmed.');
  if (!onlineManager.isOnline() || navigator.onLine === false) throw new Error('Offline');
  if (!canReviewInstructions(ticket, at) || ticket.needsInstructionReview !== acknowledge) throw invalid();
  const body = { locationId: ticket.locationId, expectedUpdatedAt: ticket.updatedAt };
  if (!acknowledge) {
    if (!singleLine(note) || !note.trim()) throw invalid();
    body.note = note.trim();
  }
  const expected = acknowledge ? ticket.specialInstructions : amendedNote(ticket, body.note);
  if (!expected?.trim() || expected.length > instructionLimit) throw invalid();
  const suffix = acknowledge ? '/acknowledge' : '';
  const response = await request(`/api/business-os/restaurant/kds/${encodeURIComponent(ticket.id)}/instructions${suffix}`, {
    method: 'PATCH', headers: { 'x-azaman-business': at }, body: JSON.stringify(body),
  });
  const saved = response?.order;
  if (response?.success !== true || saved?.id !== ticket.id
    || typeof saved.updatedAt !== 'string' || !(Date.parse(saved.updatedAt) > Date.parse(ticket.updatedAt))
    || new Date(saved.updatedAt).toISOString() !== saved.updatedAt
    || saved.specialInstructions !== expected || saved.needsInstructionReview !== !acknowledge) throw invalid();
  return saved;
}
