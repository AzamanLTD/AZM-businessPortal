import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { request } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { minorToString, toMinor } from '@/lib/counterModel';
import './PaymentReview.css';

const root = '/api/external-payments/shop/';
const send = (method, body) => ({method, body: JSON.stringify(body)});
const fields = event => Object.fromEntries(new FormData(event.currentTarget));
const options = rows => rows.map(row => <option key={row.id} value={row.id}>{row.label || row.username}</option>);

function QuoteSummary({ order, outlets }) {
  const { quote } = order;
  const accepted = quote.status === 'ACCEPTED';
  const original = toMinor(quote.original, 'GHS');
  const total = toMinor(quote.total, 'GHS');
  const saving = toMinor(quote.discount, 'GHS');
  const valid = original != null && total != null && total > 0n && total < original &&
    toMinor(order.amount, 'GHS') === (accepted ? total : original) &&
    (quote.discount == null || saving === original - total);
  if (!valid) return <p role="alert">The quote and order amounts could not be verified. Refresh before checking payment.</p>;
  return <p className="shop-quote">
    <strong>Version {quote.version} </strong>
    {({SENT:'Quote sent', DECLINED:'Quote declined', EXPIRED:'Quote expired', ACCEPTED:'Quote accepted'})[quote.status] || quote.status}
    {accepted ? ' · Was GHS ' + quote.original : ' · Proposed GHS ' + quote.total}
    {saving != null && (accepted ? ' · Saved GHS ' : ' · Proposed saving GHS ') + quote.discount}
    {quote.outlet && ' · Outlet ' + (outlets?.find(item => item.id === quote.outlet)?.label || quote.outlet)}
    {quote.status === 'SENT' && quote.expiresAt && <time dateTime={quote.expiresAt}>Valid until {new Date(quote.expiresAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time>}
  </p>;
}

function QuoteForm({order, outlets, submit}) {
  const [price, setPrice] = useState(order.quote?.total ?? '');
  const original = toMinor(order.amount, 'GHS');
  const total = /^(0|[1-9][0-9]{0,8})(\.[0-9]{1,2})?$/.test(price.trim()) ? toMinor(price.trim(), 'GHS') : null;
  const valid = original != null && total != null && total > 0n && total < original;
  const action = order.quote?.status === 'SENT' ? 'Revise quote' : order.quote ? 'Replace quote' : 'Send quote';
  return <form className="shop-quote-form" onSubmit={event => {
    event.preventDefault();
    if (!valid) return;
    submit({outlet: fields(event).outlet, amount: order.amount, total: minorToString(total, 'GHS'), version: order.quote?.version ?? 0});
  }}>
    <p>Offer a discount for this order only. Sending confirms availability and the new price for 24 hours. The buyer must accept before paying externally.</p>
    <label>Discount outlet<select name="outlet" required defaultValue={order.quote?.outlet || ''}>
      <option value="">Choose outlet</option>{options(outlets)}
    </select></label>
    <label>New total GHS (was {order.amount})<input name="total" inputMode="decimal" required value={price}
      onChange={event => setPrice(event.target.value)} aria-invalid={price !== '' && !valid} /></label>
    <button disabled={!valid}>{action}</button>
    <p aria-live="polite">{valid
      ? total !== toMinor(order.quote?.total, 'GHS') && <><span>If accepted · </span><span>Buyer saves GHS {minorToString(original - total, 'GHS')}</span></>
      : price !== '' ? 'Enter a positive total below the original price with at most two decimal places.' : null}</p>
  </form>;
}

export default function PaymentReview() {
  const { bizProfile, isAdminView, user } = useAuth() || {};
  if (!bizProfile?.id || isAdminView) return null;
  return <ReviewDisclosure key={user?.id + '-' + bizProfile.id} business={bizProfile.id} />;
}

function ReviewDisclosure({business}) {
  const [open,setOpen] = useState(false);
  return <details className="shop-review" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Shop payments and receipts</summary>
    {open && <Panel business={business} />}
  </details>;
}

function Panel({business}) {
  const url = root + 'business/' + encodeURIComponent(business);
  const [page,setPage] = useState(0);
  const [data,setData] = useState(null);
  const [detail,setDetail] = useState(null);
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(true);
  const [reason,setReason] = useState('');
  useEffect(() => {
    let active = true;
    request(url+'?page=0').then(result => {
      if (active) setData(result);
    }).catch(() => {
      if (active) setMessage('Could not load receipts. Try refreshing.');
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [url]);
  async function run(fn,nextPage=0) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setDetail(null);
    try {
      const result = await fn();
      if (result?.record && result.file && result.history) setDetail(result);
      else {
        setData(await request(url+'?page='+nextPage));
        setPage(nextPage);
        if (result) setMessage('Saved. Check the updated status below.');
      }
    } catch {
      setData(null);
      setMessage('Could not verify the latest status. Refresh before trying again.');
    } finally { setBusy(false); }
  }
  const refresh = () => run(async () => null);
  const orderPath = id => root + 'orders/' + encodeURIComponent(id);
  const save = (path, body) => run(() => request(url + path,send('PUT',body)));
  function inspect(id) {
    setReason('');
    run(async () => {
      const path = orderPath(id);
      const {record} = await request(path);
      const {file} = await request(path + '/proof',{headers:{Accept:'application/json'}});
      const {history} = await request(path + '/history');
      return {record,file,history};
    });
  }
  return <>
    <p>Customers pay outside Azaman. Check your bank or mobile money account before confirming any payment.</p>
    <p><Link to="/payments">See every payment to check in one place</Link></p>
    <button disabled={busy} onClick={refresh}>{busy ? 'Checking…' : 'Refresh'}</button>
    <p role="status">{message}</p>
    <fieldset disabled={busy}>
      {data?.owner && <>
        <h3>Receiving account</h3>
        <p>{data.account?.approved ? 'Approved' : data.account ? 'Awaiting Azaman approval. Payment details are hidden.' : 'Complete setup to receive payments.'}</p>
        <p><Link to="/settings?section=getting-paid">{data.account ? 'See or change it' : 'Say where customers pay you'}</Link></p>
        <h3>Outlet receipt reviewers</h3>
        <form onSubmit={e=>{e.preventDefault();save('/grant',{...fields(e),grant:true});}}>
          <label>Outlet<select name="outlet" required defaultValue=""><option value="">Choose outlet</option>{options(data.outlets)}</select></label>
          <label>Employee<select name="employee" required defaultValue=""><option value="">Choose employee</option>{options(data.employees)}</select></label>
          <button>Grant receipt review only</button>
        </form>
        {data.grants.map(g=><p key={g.outlet+g.employee}>
          {data.outlets.find(o=>o.id===g.outlet)?.label || g.outlet} · {data.employees.find(e=>e.id===g.employee)?.username || g.employee}
          <button onClick={()=>save('/grant',{...g,grant:false})}>Revoke</button></p>)}
      </>}
      {data && <div>
        {page>0 && <button onClick={()=>run(async()=>null,page-1)}>Previous orders</button>}
        {data.more && <button onClick={()=>run(async()=>null,page+1)}>Next orders</button>}
      </div>}
      {data && !data.orders.length && <p>No orders available to review.</p>}
      {data?.orders.map(o=><section key={o.id}>
        <strong>{o.orderRef} · GHS {o.amount}</strong>
        {o.title && <span className="shop-order-title">{o.title}</span>}
        {o.outlet && <span>Outlet {data.outlets?.find(item => item.id === o.outlet)?.label || o.outlet}</span>}
        {o.quote && data.owner && <QuoteSummary order={o} outlets={data.outlets} />}
        {!o.version && data.owner && <>
          {!o.quote && <form onSubmit={e=>{
            e.preventDefault();
            const body = fields(e);
            run(()=>request(orderPath(o.id)+'/accept',send('POST',body)));
          }}>
            <label>Fulfilling outlet<select name="outlet" required defaultValue=""><option value="">Choose outlet</option>{options(data.outlets)}</select></label>
            <label>Confirm final GHS amount<input name="amount" inputMode="decimal" required/></label>
            <button>Accept order and confirm total</button>
          </form>}
          {(!o.quote || ['SENT','DECLINED','EXPIRED'].includes(o.quote.status)) && <QuoteForm key={o.quote?.version??0} order={o} outlets={data.outlets}
            submit={body=>run(()=>request(orderPath(o.id)+'/quote',send('POST',body)),page)} />}
        </>}
        {o.version===1 && <p>{o.paused ? 'Account changed. Do not request another payment.' :
          data.owner && !data.account?.approved ? 'Payment details are hidden until the receiving account is approved.' :
          'Awaiting payment evidence'}</p>}
        {o.version>=2 && <button onClick={()=>inspect(o.id)}>{o.version===2?'Review receipt':'View decision'}</button>}
        {detail?.record.id===o.id && <article>
          <p>{detail.record.proof.sender} · GHS {detail.record.proof.amount} · {detail.record.proof.reference} · {detail.record.proof.paidAt}</p>
          <img alt="Customer payment evidence" src={'data:'+detail.file.mime+';base64,'+detail.file.bytes}/>
          {detail.record.version===2 && <form onSubmit={e=>{
            e.preventDefault();
            const values=fields(e);
            const decision=reason ? {type:'DISPUTE',reason,...values} : {type:'CONFIRM',checkedExternally:values.verified==='on',received:values.received};
            run(()=>request(orderPath(o.id)+'/review',send('POST',{version:2,...decision})));
          }}>
            <label>Decision<select value={reason} onChange={e=>setReason(e.target.value)}>
              <option value="">Confirm receipt</option><option value="NOT_RECEIVED">Nothing received</option>
              <option value="LESS">Received less</option><option value="MORE">Received more</option><option value="OTHER">Other issue</option>
            </select></label>
            {!reason && <label><input required type="checkbox" name="verified"/> I checked the external account and received this payment.</label>}
            {['','LESS','MORE'].includes(reason) && <label>Actual GHS received<input required name="received" inputMode="decimal"/></label>}
            {reason==='OTHER' && <label>Reason<input name="note" required maxLength={500}/></label>}
            <button>{reason?'Dispute payment':'Confirm receipt'}</button>
          </form>}
          {detail.record.status === 'RECIPIENT_CONFIRMED' && <p>Confirmed received &middot; GHS {detail.record.received}</p>}
          {detail.record.dispute && <p>Disputed &middot; {detail.record.dispute.note || ({
            LESS:'Received less', MORE:'Received more', NOT_RECEIVED:'Nothing received'
          })[detail.record.dispute.reason] || detail.record.dispute.reason}
          {detail.record.dispute.received && ' \u00b7 Received GHS '+detail.record.dispute.received}</p>}
          {detail.history.map((h,i)=><p key={i}>{h.action} · {h.created} · Outlet {h.outlet} · User {h.actor} {h.employee} · {h.amount || '—'}</p>)}
        </article>}
      </section>)}
    </fieldset>
  </>;
}
