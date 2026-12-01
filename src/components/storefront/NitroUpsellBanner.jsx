// src/components/storefront/NitroUpsellBanner.jsx
import { Button, Card } from '@/components/instrument';
import { Zap, TrendingUp } from 'lucide-react';
import { toast } from '@/lib/toast';

export default function NitroUpsellBanner({ eligibility, onStakeClick }) {
  if (!eligibility) return null;
  const staked = eligibility.stakedBalance ?? 0;
  const nextTier = staked < 500   ? { name: 'Bronze', needed: 500  - staked, min: 500 }
                 : staked < 1500  ? { name: 'Silver', needed: 1500 - staked, min: 2000 }
                 : staked < 5000  ? { name: 'Gold',   needed: 5000 - staked, min: 5000 }
                 : null;
  if (!nextTier) return null;

  const handleStake = () => {
    // Track the upsell click (passed from parent that has useStorefront)
    if (onStakeClick) onStakeClick(nextTier, staked);

    toast({
      title: `Stake AZM to unlock ${nextTier.name}`,
      description: `Stake ${nextTier.needed} more AZM (total ${nextTier.min}) via the AZM mobile app to unlock premium themes and widgets.`,
      variant: 'default',
    });
  };

  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 flex items-center justify-center flex-shrink-0"
          style={{ background: 'var(--surface-sunk)', color: 'var(--text-2)', borderRadius: 'var(--r2)' }}>
          <Zap size={18} strokeWidth={1.75} />
        </div>
        <div className="flex-1 min-w-0">
          <h4 className="i-h3">Unlock Nitro {nextTier.name}</h4>
          <p className="i-small" style={{ margin: '2px 0 0' }}>
            Stake <span className="i-num">{nextTier.needed}</span> more AZM to unlock premium themes and widgets.
          </p>
          <Button size="sm" icon={TrendingUp} onClick={handleStake} className="mt-3">Stake AZM</Button>
        </div>
      </div>
    </Card>
  );
}
