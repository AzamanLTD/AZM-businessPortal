import { useEffect } from 'react';

import { Button } from '@/components/instrument';
import { Apple, Google } from '@/components/icons';
import { offeredProviders, prepareProviderSignIn, providerName } from '@/lib/providerSignIn';

const ICONS = { google: Google, apple: Apple };

/** "Continue with Google" and Apple, for the ones this build offers (and `only`, when given). */
export default function ProviderButtons({ only, busy, onPick }) {
  const providers = offeredProviders().filter((p) => !only || only.includes(p));
  const any = providers.length > 0;
  useEffect(() => { if (any) prepareProviderSignIn().catch(() => {}); }, [any]);
  return providers.map((p) => (
    <Button key={p} type="button" icon={ICONS[p]} busy={busy === p} disabled={Boolean(busy)} onClick={() => onPick(p)} style={{ width: '100%', minHeight: 44 }}>
      Continue with {providerName(p)}
    </Button>
  ));
}
