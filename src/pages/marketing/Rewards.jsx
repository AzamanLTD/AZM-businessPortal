/**
 * Rewards: a business's own program for customers who keep coming back. The
 * business sets the rules and the rewards; Azaman bounds them with limits it
 * can change, and the server checks every value again.
 *
 * What the server sends (AZM-backend routes/storeRewardsRoutes.js, under
 * /api/store-rewards/business/:businessId): the program, its rules and rewards
 * and the limits that bound them; vouchers; customers; and the till. Rights:
 * marketing.view or marketing.promotions.manage to read, marketing.promotions.manage
 * to change, marketing.promotions.manage or orders.manage to redeem. Until
 * the server's tables exist every route answers 503, which is said as "not
 * available yet", never as an empty program.
 *
 * Cedi only. A voucher is a discount, never money held for anyone, so no
 * balance is shown. Nothing is shown as done before the server confirms.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus, Repeat, ShieldAlert, Ticket } from '@/components/icons';
import { Button, Card, CardBody, CardHead, ConfirmRail, Empty, Failed, PageHead, Skel, Tabs, Tag, Textarea, Input } from '@/components/instrument';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import { Problem, NoRight } from '@/components/growth/Problem';
import { useAuth } from '@/lib/AuthContext';
import { useMay, PAGE_STYLE, formatDateOnly } from '@/lib/growthShared';
import { storeRewardsApi } from '@/lib/storeRewardsApi';
import {
  DASH, RIGHTS, RULE_KINDS, REWARD_TYPES, isNotInstalled, limitLines, rewardPhrase, ruleSentence,
} from '@/lib/storeRewardsModel';
import { RewardDialog, RuleDialog } from './rewards/RewardForms';
import RewardsTill from './rewards/RewardsTill';
import { Customers, Vouchers } from './rewards/RewardsPeople';
import { NotYet } from './rewards/NotYet';
import { rewardsKey, useWrite } from './rewards/useWrite';
import './rewards/rewards.css';

const labelOf = (list, value) => list.find((o) => o.value === value)?.label || DASH;
const dateInput = (iso) => (iso ? String(iso).slice(0, 10) : '');

/** Whether the program is on, and the one control that changes it. */
function StateCard({ bizId, data, mayManage }) {
  const { program, limits } = data;
  const write = useWrite({ bizId, run: (body) => storeRewardsApi.saveProgram(bizId, body), fallback: 'The program could not be changed.' });
  const on = Boolean(program?.enabled);
  const activeRules = data.rules.filter((r) => r.status === 'ACTIVE').length;
  const activeRewards = data.rewards.filter((r) => r.status === 'ACTIVE').length;

  if (!program) {
    return (
      <Card>
        <CardBody>
          <div className="rw-state">
            <div className="rw-state__text">
              <div className="rw-state__title">No rewards program yet</div>
              <p className="i-small" style={{ margin: '2px 0 0' }}>Create it first, then add a reward and a rule. It starts switched off.</p>
            </div>
            {mayManage && <Button variant="primary" icon={Plus} busy={write.isPending} onClick={() => write.mutate({})}>Create the program</Button>}
          </div>
          {write.problem && <div style={{ marginTop: 12 }}><Failed inline title={write.problem} testId="state-problem" /></div>}
        </CardBody>
      </Card>
    );
  }
  return (
    <Card>
      <CardBody>
        <div className="rw-state">
          <div className="rw-state__text">
            <div className="rw-state__title">Rewards are <span data-testid="program-state">{on ? 'on' : 'off'}</span></div>
            <p className="i-small" style={{ margin: '2px 0 0' }}>
              {on ? 'Customers earn vouchers as they order, under the rules below.' : 'Customers earn nothing while the program is off.'}
            </p>
          </div>
          <Tag tone={on ? 'go' : 'neutral'}>{on ? 'On' : 'Off'}</Tag>
          {mayManage && (
            <Button variant={on ? 'ghost' : 'primary'} busy={write.isPending} onClick={() => write.mutate({ enabled: !on })}>
              {on ? 'Switch off' : 'Switch on'}
            </Button>
          )}
        </div>
        {limits?.killSwitch === true && (
          <div style={{ marginTop: 12 }}><Failed inline title="Azaman has switched store rewards off for now. A program cannot be switched on until it is back." testId="kill-switch" /></div>
        )}
        {!on && (!activeRules || !activeRewards) && (
          <p className="i-small" style={{ margin: '12px 0 0' }}>To switch on: add at least one reward and one rule{limits?.requireKybVerified === true ? ', and the business must be verified' : ''}.</p>
        )}
        {write.problem && <div style={{ marginTop: 12 }}><Failed inline title={write.problem} testId="state-problem" /></div>}
      </CardBody>
    </Card>
  );
}

/** The rules, each as a sentence. */
function Rules({ bizId, data, mayManage }) {
  const [dialog, setDialog] = useState(null);
  const rewards = data.rewards.filter((r) => r.status === 'ACTIVE');
  const rules = data.rules.filter((r) => r.status === 'ACTIVE');
  const byId = new Map(data.rewards.map((r) => [r.id, r]));
  const remove = useWrite({ bizId, run: (id) => storeRewardsApi.archiveRule(bizId, id), done: 'Rule removed', fallback: 'The rule could not be removed.' });
  const max = data.limits?.maxRulesPerProgram;
  return (
    <Card>
      <CardHead>
        <div style={{ minWidth: 0 }}>
          <h2 className="i-h3">Rules</h2>
          <p className="i-small" style={{ margin: '2px 0 0' }}>What a customer does to earn a reward{Number.isInteger(max) ? `. Up to ${max} active.` : '.'}</p>
        </div>
        {mayManage && <Button variant="primary" size="sm" icon={Plus} disabled={!rewards.length} onClick={() => setDialog({ editing: null })}>Add a rule</Button>}
      </CardHead>
      <CardBody>
        {!rules.length ? (
          <Empty icon={Repeat} title="No rules yet" body={rewards.length ? 'Add a rule so customers can earn a reward.' : 'Add a reward first, then a rule that gives it.'} />
        ) : (
          <ul className="rw-list" data-testid="rules-list">
            {rules.map((rule) => (
              <li className="rw-row" key={rule.id} data-testid="rule-row">
                <span className="rw-row__mark" aria-hidden><Repeat size={18} strokeWidth={1.75} /></span>
                <div style={{ minWidth: 0 }}>
                  <div className="rw-row__title">{labelOf(RULE_KINDS, rule.kind)}</div>
                  <p className="rw-row__line">{ruleSentence(rule, byId.get(rule.rewardId))}</p>
                  <p className="rw-row__meta">Counts orders from {formatDateOnly(rule.countFrom)}</p>
                </div>
                {mayManage && (
                  <div className="rw-row__actions">
                    <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setDialog({ editing: rule })}>Edit</Button>
                    <ConfirmRail label="Remove" confirmLabel="Remove the rule" onConfirm={() => remove.mutate(rule.id)} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {remove.problem && <div style={{ marginTop: 12 }}><Failed inline title={remove.problem} testId="rule-remove-problem" /></div>}
      </CardBody>
      {dialog && <RuleDialog open bizId={bizId} editing={dialog.editing} limits={data.limits} rewards={rewards} onClose={() => setDialog(null)} />}
    </Card>
  );
}

/** Terms and dates. */
function Settings({ bizId, data, mayManage }) {
  const { program } = data;
  const [terms, setTerms] = useState(program.termsText || '');
  const [starts, setStarts] = useState(dateInput(program.startsAt));
  const [ends, setEnds] = useState(dateInput(program.endsAt));
  const [local, setLocal] = useState(null);
  const write = useWrite({ bizId, run: (body) => storeRewardsApi.saveProgram(bizId, body), done: 'Program details saved', fallback: 'The program details could not be saved.' });
  const save = (e) => {
    e.preventDefault();
    if (starts && ends && ends < starts) { setLocal('The end date is before the start date.'); return; }
    setLocal(null);
    write.mutate({
      termsText: terms.trim() || null,
      startsAt: starts ? new Date(`${starts}T00:00:00`).toISOString() : null,
      endsAt: ends ? new Date(`${ends}T23:59:59`).toISOString() : null,
    });
  };
  const problem = local || write.problem;
  return (
    <Card>
      <CardHead><div style={{ minWidth: 0 }}><h2 className="i-h3">Terms and dates</h2><p className="i-small" style={{ margin: '2px 0 0' }}>Optional. Weeks run Monday to Sunday in {program.timezone || DASH}.</p></div></CardHead>
      <CardBody>
        <form onSubmit={save} style={{ display: 'grid', gap: 12 }} data-testid="settings-form">
          <Textarea label="Terms customers see" value={terms} onChange={(e) => setTerms(e.target.value)} maxLength={1000} rows={3} disabled={!mayManage} />
          <div className="rw-two">
            <Input label="Starts (optional)" type="date" value={starts} onChange={(e) => setStarts(e.target.value)} disabled={!mayManage} />
            <Input label="Ends (optional)" type="date" value={ends} onChange={(e) => setEnds(e.target.value)} disabled={!mayManage} />
          </div>
          {problem && <Failed inline title={problem} testId="settings-problem" />}
          {mayManage && <div><Button type="submit" variant="primary" size="sm" busy={write.isPending}>Save details</Button></div>}
        </form>
      </CardBody>
    </Card>
  );
}

/** What Azaman allows, read from the server. */
function Limits({ limits }) {
  const lines = limitLines(limits);
  return (
    <Card>
      <CardHead>
        <div style={{ minWidth: 0 }}>
          <h2 className="i-h3">What Azaman allows</h2>
          <p className="i-small" style={{ margin: '2px 0 0' }}>{limits?.source === 'admin' ? 'Limits Azaman has set.' : 'Azaman\'s standard limits.'} A rule or reward past one is refused.</p>
        </div>
      </CardHead>
      <CardBody>
        {lines.length ? (
          <dl className="rw-limits" data-testid="limits">
            {lines.map((l) => <div key={l.key}><dt>{l.label}</dt><dd>{l.value}</dd></div>)}
          </dl>
        ) : <Failed inline title="The server did not send its limits, so none are shown." testId="limits-missing" />}
      </CardBody>
    </Card>
  );
}

/** The reward catalogue. */
function Catalogue({ bizId, data, mayManage }) {
  const [dialog, setDialog] = useState(null);
  const rewards = data.rewards.filter((r) => r.status === 'ACTIVE');
  const archive = useWrite({ bizId, run: (id) => storeRewardsApi.archiveReward(bizId, id), done: 'Reward removed', fallback: 'The reward could not be removed.' });
  const max = data.limits?.maxRewardsPerProgram;
  return (
    <Card>
      <CardHead>
        <div style={{ minWidth: 0 }}>
          <h2 className="i-h3">Rewards</h2>
          <p className="i-small" style={{ margin: '2px 0 0' }}>What customers can earn: a discount, a free item or a bundle{Number.isInteger(max) ? `. Up to ${max} active.` : '.'}</p>
        </div>
        {mayManage && data.program && <Button variant="primary" size="sm" icon={Plus} onClick={() => setDialog({ editing: null })}>Add a reward</Button>}
      </CardHead>
      <CardBody>
        {!data.program ? (
          <Empty icon={Ticket} title="Create the program first" body="Rewards belong to your program. Create it under Program." />
        ) : !rewards.length ? (
          <Empty icon={Ticket} title="No rewards yet" body="Add the first reward, such as 10% off or a free coffee." />
        ) : (
          <ul className="rw-list" data-testid="rewards-list">
            {rewards.map((r) => (
              <li className="rw-row" key={r.id} data-testid="reward-row">
                <span className="rw-row__mark" aria-hidden><Ticket size={18} strokeWidth={1.75} /></span>
                <div style={{ minWidth: 0 }}>
                  <div className="rw-row__title">{r.title}</div>
                  <p className="rw-row__line">{labelOf(REWARD_TYPES, r.type)}: {rewardPhrase(r)}</p>
                  <p className="rw-row__meta">
                    Valid {Number.isInteger(r.validDays) ? `${r.validDays} ${r.validDays === 1 ? 'day' : 'days'}` : DASH}
                    {r.totalIssueCap ? ` · at most ${r.totalIssueCap} given` : ''}
                    {r.perCustomerCap ? ` · ${r.perCustomerCap} per customer` : ''}
                    {Number.isInteger(r.issuedCount) ? ` · ${r.issuedCount} given so far` : ''}
                  </p>
                </div>
                {mayManage && (
                  <div className="rw-row__actions">
                    <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setDialog({ editing: r })}>Edit</Button>
                    <ConfirmRail label="Remove" confirmLabel="Remove it and its rules" onConfirm={() => archive.mutate(r.id)} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {rewards.length > 0 && <p className="i-small" style={{ margin: '14px 0 0' }}>Removing a reward also removes the rules that give it. Vouchers already given keep their terms.</p>}
        {archive.problem && <div style={{ marginTop: 12 }}><Failed inline title={archive.problem} testId="reward-remove-problem" /></div>}
      </CardBody>
      {dialog && <RewardDialog open bizId={bizId} editing={dialog.editing} limits={data.limits} onClose={() => setDialog(null)} />}
    </Card>
  );
}

export default function Rewards() {
  const { bizProfile, isAdminView } = useAuth() || {};
  const { ready, may } = useMay();
  const bizId = bizProfile?.id;
  const mayView = may(RIGHTS.view);
  const mayManage = may(RIGHTS.manage);
  const mayRedeem = may(RIGHTS.redeem);
  const [tab, setTab] = useState(null);

  const readable = ready && mayView && Boolean(bizId) && !isAdminView;
  const q = useQuery({ queryKey: rewardsKey(bizId, 'program'), queryFn: () => storeRewardsApi.program(bizId), enabled: readable, retry: false });

  const tabs = [
    ...(mayView ? [{ value: 'program', label: 'Program' }, { value: 'rewards', label: 'Rewards' }] : []),
    ...(mayRedeem ? [{ value: 'till', label: 'Till' }] : []),
    ...(mayView ? [{ value: 'vouchers', label: 'Vouchers' }, { value: 'customers', label: 'Customers' }] : []),
  ];
  const current = tabs.some((t) => t.value === tab) ? tab : tabs[0]?.value;

  const head = (
    <PageHead title="Rewards" lede="Reward the customers who keep coming back. You set the rules and the rewards; Azaman sets the limits.">
      {tabs.length > 1 && <Tabs value={current} onValueChange={setTab} options={tabs} label="Rewards sections" />}
    </PageHead>
  );

  if (isAdminView) {
    return <div style={PAGE_STYLE}>{head}<OwnerOnlyRefusal label="A business's rewards program" testId="rewards-owner-only" /></div>;
  }
  if (!ready) return <div style={PAGE_STYLE}>{head}<Skel h={160} /></div>;
  if (!tabs.length) return <div style={PAGE_STYLE}>{head}<NoRight what="the rewards program" right={[...RIGHTS.view, ...RIGHTS.redeem]} inline={false} testId="rewards-no-right" /></div>;

  const notInstalled = isNotInstalled(q.error);
  const data = q.data && q.data.limits ? { program: q.data.program || null, rules: q.data.rules || [], rewards: q.data.rewards || [], limits: q.data.limits } : null;
  const needsProgram = current === 'program' || current === 'rewards';

  let body = null;
  if (current === 'till') body = <RewardsTill bizId={bizId} />;
  else if (current === 'vouchers') body = <Vouchers bizId={bizId} mayManage={mayManage} />;
  else if (current === 'customers') body = <Customers bizId={bizId} />;
  else if (notInstalled) body = <NotYet />;
  else if (q.isLoading) body = <Skel h={220} />;
  else if (q.isError) body = <Problem error={q.error} what="the rewards program" right={RIGHTS.view} onRetry={() => q.refetch()} inline={false} testId="program-problem" />;
  else if (needsProgram && !data) body = <Failed inline title="The server's answer had no program details, so none are shown." testId="program-malformed" onRetry={() => q.refetch()} />;
  else if (current === 'rewards') body = <Catalogue bizId={bizId} data={data} mayManage={mayManage} />;
  else {
    body = (
      <>
        <StateCard bizId={bizId} data={data} mayManage={mayManage} />
        {data.program && <Rules bizId={bizId} data={data} mayManage={mayManage} />}
        {data.program && <Settings key={`${data.program.id}-${data.program.version}`} bizId={bizId} data={data} mayManage={mayManage} />}
        <Limits limits={data.limits} />
        {data.program && !mayManage && (
          <p className="i-small" style={{ margin: 0 }}><ShieldAlert size={14} strokeWidth={1.75} style={{ verticalAlign: '-2px' }} /> Changing the program needs {RIGHTS.manage.join(' or ')}.</p>
        )}
      </>
    );
  }
  return <div style={PAGE_STYLE}>{head}{body}</div>;
}
