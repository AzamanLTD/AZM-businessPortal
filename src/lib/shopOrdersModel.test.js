import { addressLine, handoverRefusal, laneOf, mayCancel, moneyWord, nextStep, paymentWord, readCode, stageWord, waitingWords } from './shopOrdersModel';

describe('shop orders model', () => {
  it('allows an answer before payment, without offering handover', () => {
    const order = { status: 'AWAITING_PAYMENT', payment: 'AT_STORE', awaitingShop: true, canHandOver: false, nextStages: ['ACCEPTED'] };
    expect(nextStep(order)).toBe('ACCEPTED');
    expect(paymentWord(order)).toBe('Accept before payment');
    expect(mayCancel(order)).toBe(true);
    expect(mayCancel({ ...order, nextStages: [], status: 'CANCELLED' })).toBe(false);
  });
  it('reads a typed code or a scanner\u2019s QR text, and nothing else', () => {
    expect(readCode(' 246 810 ')).toEqual({ kind: 'code', text: '246810' });
    expect(readCode('azaman-pickup:v1:ord-1:246810')).toEqual({ kind: 'qr', text: 'azaman-pickup:v1:ord-1:246810', orderId: 'ord-1' });
    for (const junk of ['', null, '12345', 'abcdef', 'azaman-pickup:v1::246810', 'azaman-pickup:v1:o:24681x']) {
      expect(readCode(junk)).toBeNull();
    }
  });

  it('puts an order in its lane and offers the nearest step', () => {
    expect(laneOf({ stage: null })).toBe('NEW');
    expect(laneOf({ stage: 'PACKED' })).toBe('PACKED');
    expect(laneOf({ stage: 'OUT_FOR_DELIVERY' })).toBe('WAITING');
    expect(nextStep({ nextStages: ['PACKED', 'READY'] })).toBe('PACKED');
    expect(nextStep({ nextStages: [] })).toBeNull();
    expect(stageWord('READY')).toBe('Ready for pickup');
    expect(stageWord(null)).toBe('New');
  });

  it('says in words what waits, and nothing when nothing does', () => {
    expect(waitingWords([{ stage: null }, { stage: null }, { stage: 'ACCEPTED' }, { stage: 'READY' }])).toBe('2 to accept, 1 to pack, 1 ready or on the way');
    expect(waitingWords([])).toBe('');
  });

  it('shows cedis only, and says who pays where', () => {
    expect(moneyWord({ currency: 'GHS', amount: '1850.00' })).toBe('GH₵ 1,850.00');
    expect(moneyWord({ currency: null, amount: null })).toBeNull();
    expect(paymentWord({ payment: 'AT_STORE' })).toBe('Pay at the store');
    expect(paymentWord({ payment: 'WAITING' })).toBe('Awaiting payment');
    expect(addressLine({ line1: '12 Oxford St', area: null, city: 'Accra' })).toBe('12 Oxford St, Accra');
  });

  it('turns the server\u2019s refusals into words for the counter', () => {
    expect(handoverRefusal({ code: 'PAYMENT_NOT_COLLECTED' })).toMatch(/Take the payment/);
    expect(handoverRefusal({ code: 'PICKUP_CODE_WRONG_ORDER' })).toMatch(/different order/);
    expect(handoverRefusal({ message: 'Boom' })).toBe('Boom');
  });
});
