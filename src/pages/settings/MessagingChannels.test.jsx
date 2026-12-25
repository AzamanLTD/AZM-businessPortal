// Messages from a business's own account are not open: the page must not ask
// for a key or offer a test that nothing would send.
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ actsAsOwner: true }) }));
vi.mock('@/lib/growthShared', async (importOriginal) => ({ .../** @type {any} */ (await importOriginal()), useMay: () => ({ ready: true, may: () => true }) }));
const { default: MessagingChannels } = await import('./MessagingChannels');

const draw = (config) => {
  const client = new QueryClient();
  client.setQueryData(['messaging-config'], config);
  return renderToStaticMarkup(<QueryClientProvider client={client}><MessagingChannels /></QueryClientProvider>);
};

describe('Messaging', () => {
  it.each([[{ open: false, waConnected: false, smsConnected: false }], [{ waConnected: false, smsConnected: false }]])('asks for no key while it is not open: %j', (config) => {
    const out = draw(config);
    expect(out).toContain('not open yet');
    expect(out).not.toMatch(/API key|Connect<|Send test|<input/);
  });
  it('lets a key given earlier be removed', () => {
    const out = draw({ open: false, waConnected: true, smsConnected: false });
    expect(out).toContain('A WhatsApp key from you is still stored');
    expect(out).toContain('Remove it');
  });
  it('comes back by itself when the server opens it', () => {
    expect(draw({ open: true, waConnected: false, smsConnected: false })).toContain('WhatsApp Business');
  });
});
