import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_REFUSALS, notRecordedKey, outboxKey, posOutbox } from './posOutbox';

const refused = (message = 'POS settlement is not enabled.') => Object.assign(new Error(message), { statusCode: 409 });
const noAnswer = () => new Error('Failed to fetch'); // no statusCode: the outcome is unknown

beforeEach(() => { localStorage.clear(); });

describe('the till\'s offline queue', () => {
  it('belongs to one business and one person', () => {
    posOutbox('biz-1', 7).enqueue({ type: 'CREATE_ORDER', payload: { a: 1 } }, { items: [], total: 10, currency: 'GHS' });
    expect(posOutbox('biz-1', 7).queued()).toHaveLength(1);
    expect(posOutbox('biz-1', 8).queued()).toHaveLength(0);
    expect(posOutbox('biz-2', 7).queued()).toHaveLength(0);
    expect(outboxKey('biz-1', 7)).not.toBe(outboxKey('biz-1', 8));
    expect(localStorage.getItem('az_pos_outbox')).toBeNull();
  });

  it('a sale refused three times is kept as not recorded, with the server\'s words, never dropped', async () => {
    const box = posOutbox('biz-1', 7);
    box.enqueue({ type: 'CREATE_ORDER', payload: { k: 'sale-1' } }, { items: [{ name: 'Kelewele', qty: 1, price: 25 }], total: 25, currency: 'GHS' });
    for (let i = 1; i < MAX_REFUSALS; i += 1) {
      const round = await box.sync(async () => { throw refused(); });
      expect(round.voided).toHaveLength(0);
      expect(box.queued()).toHaveLength(1);
    }
    const last = await box.sync(async () => { throw refused('POS settlement is not enabled.'); });
    expect(last.voided).toHaveLength(1);
    expect(box.queued()).toHaveLength(0);
    const [sale] = box.notRecorded();
    expect(sale).toMatchObject({ status: 'NOT_RECORDED', lastReason: 'POS settlement is not enabled.', receipt: { total: 25 } });
    expect(JSON.parse(localStorage.getItem(notRecordedKey('biz-1', 7)))).toHaveLength(1);
    box.acknowledge(sale.id);
    expect(box.notRecorded()).toHaveLength(0);
  });

  it('a request that got no answer is not a refusal: the sale stays queued', async () => {
    const box = posOutbox('biz-1', 7);
    box.enqueue({ type: 'CREATE_ORDER', payload: {} });
    for (let i = 0; i < MAX_REFUSALS + 2; i += 1) await box.sync(async () => { throw noAnswer(); });
    expect(box.queued()).toHaveLength(1);
    expect(box.notRecorded()).toHaveLength(0);
  });

  it('a sale the server takes leaves the queue', async () => {
    const box = posOutbox('biz-1', 7);
    box.enqueue({ type: 'CREATE_ORDER', payload: {} });
    const round = await box.sync(async () => ({ success: true }));
    expect(round.synced).toBe(1);
    expect(box.queued()).toHaveLength(0);
  });
});
