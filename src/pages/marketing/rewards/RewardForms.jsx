// The reward form and the rule form. Every bound shown is read from the
// server's limits (sent with the program); a value past one is refused here
// with the limit named, and again by the server, whose words win.
import { useEffect, useState } from 'react';
import { Plus, X } from '@/components/icons';
import { Button, Dialog, Failed, Input, Select, Textarea } from '@/components/instrument';
import { storeRewardsApi } from '@/lib/storeRewardsApi';
import {
  BLANK_REWARD, BLANK_RULE, REWARD_TYPES, RULE_KINDS, rangeHint, rewardBody, rewardToForm, ruleBody, ruleToForm, rewardPhrase,
} from '@/lib/storeRewardsModel';
import { useWrite } from './useWrite';

const FIELD_ERROR = 'rewards-form-problem';

/** A reward: what a customer gets, what it can cost, how long it lasts. */
export function RewardDialog({ open, onClose, bizId, editing, limits }) {
  const [form, setForm] = useState(BLANK_REWARD);
  const [local, setLocal] = useState(null);
  useEffect(() => { if (open) { setForm(editing ? rewardToForm(editing) : { ...BLANK_REWARD, bundleItems: [{ name: '', qty: '1' }] }); setLocal(null); } }, [open, editing]);
  const write = useWrite({
    bizId,
    run: (body) => (editing ? storeRewardsApi.updateReward(bizId, editing.id, body) : storeRewardsApi.createReward(bizId, body)),
    done: editing ? 'Reward saved' : 'Reward added',
    fallback: 'The reward could not be saved.',
    onDone: onClose,
  });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setItem = (i, k, v) => setForm((f) => ({ ...f, bundleItems: f.bundleItems.map((it, n) => (n === i ? { ...it, [k]: v } : it)) }));
  const submit = (e) => {
    e.preventDefault();
    const out = rewardBody(form, limits);
    if (out.error) { setLocal(out.error); return; }
    setLocal(null);
    write.mutate(out.body);
  };
  const t = form.type;
  const problem = local || write.problem;
  return (
    <Dialog open={open} onClose={onClose} title={editing ? 'Edit reward' : 'New reward'} width={560}>
      <form onSubmit={submit} style={{ display: 'grid', gap: 12 }} data-testid="reward-form">
        <div className="rw-two">
          <Select label="Kind of reward" value={t} onChange={set('type')} options={REWARD_TYPES} disabled={Boolean(editing)} />
          <Input label="Name" value={form.title} onChange={set('title')} maxLength={120} placeholder={t === 'BUNDLE' ? 'Date night' : 'Free coffee'} required />
        </div>
        <Textarea label="Short description (optional)" value={form.description} onChange={set('description')} maxLength={300} rows={2} />

        {t === 'DISCOUNT_PERCENT' && (
          <div className="rw-two">
            <Input label="Percent off" inputMode="decimal" value={form.percentOff} onChange={set('percentOff')} placeholder="10" hint={limits && limits.maxPercentOff ? `At most ${Number(limits.maxPercentOff)}%` : ''} />
            <Input label="Minimum spend, GH₵ (optional)" inputMode="decimal" value={form.minSpendCedi} onChange={set('minSpendCedi')} />
          </div>
        )}
        {t === 'DISCOUNT_FIXED' && (
          <div className="rw-two">
            <Input label="Amount off, GH₵" inputMode="decimal" value={form.amountOffCedi} onChange={set('amountOffCedi')} placeholder="15.00" />
            <Input label="Minimum spend, GH₵ (optional)" inputMode="decimal" value={form.minSpendCedi} onChange={set('minSpendCedi')} />
          </div>
        )}
        {t === 'FREE_ITEM' && <Input label="The free item" value={form.itemName} onChange={set('itemName')} maxLength={120} placeholder="Iced coffee" />}
        {t === 'BUNDLE' && (
          <div style={{ display: 'grid', gap: 8 }}>
            <div className="i-label">What is in the bundle</div>
            {form.bundleItems.map((item, i) => (
              <div className="rw-item" key={i}>
                <Input aria-label={`Item ${i + 1}`} value={item.name} onChange={(e) => setItem(i, 'name', e.target.value)} maxLength={80} placeholder="Jollof and chicken" />
                <Input aria-label={`Quantity of item ${i + 1}`} inputMode="numeric" value={item.qty} onChange={(e) => setItem(i, 'qty', e.target.value)} />
                <Button type="button" variant="ghost" size="sm" iconOnly icon={X} aria-label={`Remove item ${i + 1}`} disabled={form.bundleItems.length < 2}
                  onClick={() => setForm((f) => ({ ...f, bundleItems: f.bundleItems.filter((_, n) => n !== i) }))} />
              </div>
            ))}
            <div><Button type="button" variant="ghost" size="sm" icon={Plus} disabled={form.bundleItems.length >= 10}
              onClick={() => setForm((f) => ({ ...f, bundleItems: [...f.bundleItems, { name: '', qty: '1' }] }))}>Add an item</Button></div>
            <div className="rw-two">
              <Input label="Bundle price, GH₵" inputMode="decimal" value={form.bundlePriceCedi} onChange={set('bundlePriceCedi')} hint="Or give an amount off instead" />
              <Input label="Or amount off, GH₵" inputMode="decimal" value={form.amountOffCedi} onChange={set('amountOffCedi')} />
            </div>
          </div>
        )}

        <div className="rw-two">
          <Input
            label={t === 'FREE_ITEM' ? 'What the item is worth, GH₵' : 'The most this can cost you, GH₵'}
            inputMode="decimal" value={form.faceValueCedi} onChange={set('faceValueCedi')}
            hint={limits && limits.maxRewardValueCedi ? `At most GH₵ ${limits.maxRewardValueCedi}` : (t === 'DISCOUNT_FIXED' ? 'Empty: the amount off' : '')}
          />
          <Input label="Valid for, days" inputMode="numeric" value={form.validDays} onChange={set('validDays')} hint={limits ? rangeHint(limits.minValidDays, limits.maxValidDays, 'days') : ''} />
        </div>
        <div className="rw-two">
          <Input label="Most vouchers to give out (optional)" inputMode="numeric" value={form.totalIssueCap} onChange={set('totalIssueCap')} />
          <Input label="Most for one customer (optional)" inputMode="numeric" value={form.perCustomerCap} onChange={set('perCustomerCap')} />
        </div>

        {problem && <Failed inline title={problem} testId={FIELD_ERROR} />}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={write.isPending}>{editing ? 'Save reward' : 'Add reward'}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A rule: what a customer does to earn a reward. */
export function RuleDialog({ open, onClose, bizId, editing, limits, rewards }) {
  const [form, setForm] = useState(BLANK_RULE);
  const [local, setLocal] = useState(null);
  useEffect(() => { if (open) { setForm(editing ? ruleToForm(editing) : { ...BLANK_RULE, rewardId: rewards[0]?.id || '' }); setLocal(null); } }, [open, editing, rewards]);
  const write = useWrite({
    bizId,
    run: (body) => (editing ? storeRewardsApi.updateRule(bizId, editing.id, body) : storeRewardsApi.createRule(bizId, body)),
    done: editing ? 'Rule saved' : 'Rule added',
    fallback: 'The rule could not be saved.',
    onDone: onClose,
  });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = (e) => {
    e.preventDefault();
    const out = ruleBody(form, limits);
    if (out.error) { setLocal(out.error); return; }
    setLocal(null);
    write.mutate(out.body);
  };
  const k = form.kind;
  const unit = form.streakUnit === 'DAY' ? 'days' : 'weeks';
  const problem = local || write.problem;
  return (
    <Dialog open={open} onClose={onClose} title={editing ? 'Edit rule' : 'New rule'} width={520}>
      <form onSubmit={submit} style={{ display: 'grid', gap: 12 }} data-testid="rule-form">
        <Select label="A customer earns it by" value={k} onChange={set('kind')} options={RULE_KINDS} disabled={Boolean(editing)} />
        {k === 'SPEND_CEDI' ? (
          <Input label="Orders paid, GH₵" inputMode="decimal" value={form.thresholdCedi} onChange={set('thresholdCedi')} placeholder="100.00" />
        ) : (
          <Input
            label={k === 'ORDER_STREAK' ? `Orders in a row (${unit})` : 'Paid orders'} inputMode="numeric" value={form.threshold} onChange={set('threshold')}
            hint={limits ? rangeHint(limits.minThreshold, limits.maxThreshold) : ''}
          />
        )}
        {k === 'ORDER_STREAK' && (
          <div className="rw-two">
            <Select label="A streak counts in" value={form.streakUnit} onChange={set('streakUnit')} options={[{ value: 'WEEK', label: 'Weeks (Monday to Sunday)' }, { value: 'DAY', label: 'Days' }]} />
            <Input label={`Missed ${unit} forgiven`} inputMode="numeric" value={form.graceUnits} onChange={set('graceUnits')} hint={limits && Number.isInteger(limits.maxGraceUnits) ? `At most ${limits.maxGraceUnits}` : ''} />
          </div>
        )}
        <Select
          label="The reward it gives" value={form.rewardId} onChange={set('rewardId')}
          options={rewards.length ? rewards.map((r) => ({ value: r.id, label: `${r.title} (${rewardPhrase(r)})` })) : [{ value: '', label: 'Add a reward first' }]}
        />
        <div className="rw-two">
          <label className="rw-check">
            <input type="checkbox" checked={form.repeatable} onChange={(e) => setForm((f) => ({ ...f, repeatable: e.target.checked }))} /> Customers can earn it again
          </label>
          <Input label="Wait before earning again, days" inputMode="numeric" value={form.cooldownDays} onChange={set('cooldownDays')} />
        </div>
        <p className="i-small" style={{ margin: 0 }}>A rule counts orders from the moment it is added. Switching it on never pays for past orders. Visit rules come with presence.</p>
        {problem && <Failed inline title={problem} testId={FIELD_ERROR} />}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={write.isPending} disabled={!rewards.length}>{editing ? 'Save rule' : 'Add rule'}</Button>
        </div>
      </form>
    </Dialog>
  );
}
