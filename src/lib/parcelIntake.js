import { useLayoutEffect, useRef, useState } from 'react';
import { cargoApi } from './marketplaceApi';
import { pesewas } from './parcelStep';

const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
export const checkBoard = 'Intake not confirmed. Check the cargo board for a waybill before taking this parcel in again.';

// Only the matching station can disclose a fresh collection code. Do not
// store the contacts or the code in a query cache or a persisted draft.
export function intakeReceipt(answer, body, businessId) {
  const p = answer?.parcel;
  if (answer?.success !== true || !id(p?.id) || !id(businessId) || p.businessProfileId !== businessId ||
      !id(body.transitTripId) || p.transitTripId !== body.transitTripId || p.status !== 'PENDING' ||
      !Number.isFinite(Date.parse(p.updatedAt)) || new Date(p.updatedAt).toISOString() !== p.updatedAt ||
      !id(p.waybillNumber) || p.hasCode !== true || p.codeBlocked !== false || p.needsTrip !== false ||
      typeof answer.handoverCode !== 'string' || !/^\d{6}$/.test(answer.handoverCode) ||
      pesewas(p.priceGhs) === null || pesewas(p.priceGhs) !== pesewas(body.priceGhs) ||
      Number(p.weightKg) !== body.weightKg || p.fragile !== Boolean(body.fragile) ||
      ['senderName', 'senderPhone', 'receiverName', 'receiverPhone', 'description'].some(
        key => (p[key] ?? '') !== (body[key] ?? ''),
      )) return null;
  return answer;
}

// A lost POST may already have issued a waybill. Only a definite rejection
// permits correcting the same submission, never an automatic retry.
export function intakeRefused(error) {
  return [400, 404, 409, 422, 429].includes(error?.statusCode) && !error.unreadable;
}

export function useParcelIntake(userId, businessId, allowed, tripId) {
  const [pending, setPending] = useState(false);
  const [made, setMade] = useState(null);
  const [form, setForm] = useState(null);
  const [problem, setProblem] = useState('');
  const session = useRef(null);
  useLayoutEffect(() => {
    session.current = allowed && userId && businessId ? { sending: false } : null;
    setPending(false);
    setForm(null);
    setMade(null);
    setProblem('');
    return () => { session.current = null; };
  }, [userId, businessId, allowed, tripId]);

  async function send(body, rejected, confirmed, refresh) {
    const desk = session.current;
    if (!desk || desk.sending || problem || !form) return;
    desk.sending = true;
    setPending(true);
    let saved;
    try {
      const answer = await cargoApi.create(body, businessId);
      saved = intakeReceipt(answer, body, businessId);
    } catch (error) {
      if (desk !== session.current) return;
      if (intakeRefused(error)) {
        rejected(error);
        return;
      }
    } finally {
      if (desk === session.current) {
        desk.sending = false;
        setPending(false);
      }
    }
    if (desk !== session.current) return;
    setForm(null);
    if (saved) {
      setMade(saved);
      confirmed();
    } else {
      setProblem(checkBoard);
    }
    refresh();
  }
  return {
    form, setForm, pending, made, problem, send,
    close() {
      if (session.current?.sending) return;
      setForm(null);
      setProblem('');
      setMade(null);
    },
  };
}
