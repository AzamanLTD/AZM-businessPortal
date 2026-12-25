// Where customers pay: the name comes from the server, a strange one is asked
// about, and nothing is saved or removed without proof that it is the owner.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const sent = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (original) => ({ ...(await original()), request: (...a) => sent(...a), security: { signInMethods: async () => ({ hasPassword: true }) } }));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }, ToastHost: () => null }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ bizProfile: { id: 'shop' } }) }));

import ReceivingAccount from '@/components/payments/ReceivingAccount';
import { asksSecondFactor } from '@/lib/apiCore';
import { likelyNetwork, momoNumber, readSaved } from '@/lib/receivingAccount';

const MTN = { channel: 'MOMO', provider: 'MTN MoMo', accountName: 'SETSO KENTE', accountNumber: '0245550142', match: 'BUSINESS' };
let stored;
let answer;
let refusals;

beforeEach(() => {
  stored = null;
  refusals = [];
  answer = { name: 'SETSO KENTE', match: 'BUSINESS', businessName: 'Setso Kente', provider: 'MTN MoMo', accountNumber: '0245550142', liveAtOnce: true, checkToken: 'sealed' };
  sent.mockImplementation(async (path, options) => {
    const body = options?.body && JSON.parse(options.body);
    if (path.endsWith('/banks')) return { on: true, banks: [{ code: 'GCB', name: 'GCB Bank' }] };
    if (path.endsWith('/check')) return { ...answer, accountNumber: body.accountNumber };
    if (options?.method === 'PUT' || options?.method === 'DELETE') {
      const refusal = refusals.shift();
      if (refusal) throw Object.assign(new Error(refusal.message), refusal);
      stored = options.method === 'DELETE' ? null : { approved: answer.liveAtOnce, details: { ...MTN, accountName: answer.name, match: answer.match } };
      return { approved: answer.liveAtOnce };
    }
    return { owner: true, orders: [], account: stored };
  });
});
afterEach(() => { cleanup(); sent.mockReset(); });

const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReceivingAccount /></QueryClientProvider>);
const calls = (method) => sent.mock.calls.filter(([, o]) => o?.method === method).map(([path, o]) => [path, JSON.parse(o.body)]);
const type = async (label, value) => fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const press = async (name) => fireEvent.click(await screen.findByRole('button', { name }));
const withNumber = async () => { mount(); await type('Mobile money number', '024 555 0142'); };

it('reads numbers however they are written', () => {
  expect(momoNumber('+233 24 555 0142')).toBe('0245550142');
  expect(momoNumber('024 555 01')).toBeNull();
  expect(likelyNetwork('0205550142')).toBe('TELECEL');
});

it('does not show a remark as a name', () => {
  expect(readSaved({ approved: false, details: { ...MTN, match: 'UNCHECKED', accountName: 'Name not checked' } }).waiting.accountName).toBeNull();
});

it('looks the name up by itself, once, and saves with a PIN', async () => {
  await withNumber();
  expect(await screen.findByText('SETSO KENTE')).toBeTruthy();
  expect(calls('POST')).toEqual([['/api/external-payments/shop/business/shop/method/check', { channel: 'MOMO', network: 'MTN', accountNumber: '0245550142' }]]);
  await press('Use this account');
  await type('Azaman PIN', '4821');
  await press('Save');
  expect(await screen.findByText('Customers see this')).toBeTruthy();
  expect(calls('PUT')).toEqual([['/api/external-payments/shop/business/shop/method', { checkToken: 'sealed', pin: '4821' }]]);
});

it('asks about another name and sends that it was accepted', async () => {
  answer = { ...answer, name: 'KELVIN MENSAH', match: 'DIFFERENT', liveAtOnce: false };
  await withNumber();
  expect(await screen.findByText(/will see KELVIN MENSAH when they pay/)).toBeTruthy();
  await press('Use this account');
  await type('Azaman PIN', '4821');
  await press('Save');
  expect(await screen.findByText('Azaman is checking this')).toBeTruthy();
  expect(calls('PUT')[0][1]).toEqual({ checkToken: 'sealed', acceptDifferentName: true, pin: '4821' });
});

it('an answer to an earlier number is not offered for the new one', async () => {
  await withNumber();
  expect(await screen.findByRole('button', { name: 'Use this account' })).toBeTruthy();
  await type('Mobile money number', '024 555 01');
  expect(screen.queryByRole('button', { name: 'Use this account' })).toBeNull();
});

it('checks a bank account when asked', async () => {
  mount();
  fireEvent.click(await screen.findByRole('tab', { name: 'Bank' }));
  await type('Bank', 'GCB');
  await type('Account number', '1021 3344 5566');
  expect(calls('POST')).toEqual([]);
  await press('Check the name');
  await screen.findByRole('button', { name: 'Use this account' });
  expect(calls('POST')[0][1]).toEqual({ channel: 'BANK', bankCode: 'GCB', accountNumber: '102133445566' });
});

it('without a PIN it asks for the password, then the authenticator', async () => {
  refusals = [
    { code: 'PIN_NOT_CONFIGURED', message: 'You have not set a PIN. Use your password.', statusCode: 409 },
    { code: '2FA_REQUIRED', message: 'Your authenticator code is needed.', statusCode: 401 },
  ];
  await withNumber();
  await press('Use this account');
  await type('Azaman PIN', '4821');
  await press('Save');
  await type('Password', 'a-long-one');
  await press('Save');
  await type('Authenticator code', '123456');
  await press('Save');
  await screen.findByText('Customers see this');
  expect(calls('PUT').at(-1)[1]).toEqual({ checkToken: 'sealed', password: 'a-long-one', totpToken: '123456' });
});

it('a check that ran out goes back to the number and says why', async () => {
  refusals = [{ code: 'CHECK_AGAIN', message: 'This check is no longer fresh. Check the number again.', statusCode: 409 }];
  await withNumber();
  await press('Use this account');
  await type('Azaman PIN', '4821');
  await press('Save');
  expect(await screen.findByText(/no longer fresh/)).toBeTruthy();
  expect(screen.getByLabelText('Mobile money number')).toBeTruthy();
});

it('removing needs proof too', async () => {
  stored = { approved: true, details: MTN };
  mount();
  await press('Remove it');
  expect(calls('DELETE')).toEqual([]);
  await type('Azaman PIN', '4821');
  await press('Remove the account');
  await waitFor(() => expect(calls('DELETE')).toEqual([['/api/external-payments/shop/business/shop/method', { pin: '4821' }]]));
  expect(await screen.findByLabelText('Mobile money number')).toBeTruthy();
});

it('a wrong PIN, password or code does not sign the owner out', () => {
  const path = '/api/external-payments/shop/business/shop/method';
  expect(asksSecondFactor(path, 401, { code: 'PIN_INVALID' })).toBe(true);
  expect(asksSecondFactor(path, 401, { code: 'PASSWORD_INVALID' })).toBe(true);
  expect(asksSecondFactor(path, 401, { message: 'That authenticator code is not right.' })).toBe(true);
  expect(asksSecondFactor(path, 401, { code: 'TOKEN_EXPIRED', message: 'Sign in again.' })).toBe(false);
  expect(asksSecondFactor('/api/business/me', 401, { message: 'authenticator' })).toBe(false);
});
