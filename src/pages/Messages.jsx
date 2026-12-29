/**
 * Messages: the chats customers have started with this business, to read and
 * answer.
 *
 * Read as the server sends it (routes/businessDirectMessageRoutes.js,
 * services/businessOS/businessDirectMessageService.js):
 *   - the inbox is { conversations: [{ id, user: { id, name, avatarUrl }, lastMessagePreview,
 *     lastMessageTime, unreadCount }] };
 *     unreadCount is what the customer wrote since anybody here answered;
 *   - a thread is { messages: [{ id, text, createdAt, senderId, senderType, by }] }, oldest first,
 *     where senderType is 'business' for whatever the shop wrote and `by` names the colleague who did
 *     (null for the caller's own messages);
 *   - sending is { businessId, userId, text, localId } to POST /send, and starts the thread if there is
 *     none. The same localId a second time answers with the first message.
 * New messages show by themselves. The server says so at once to the people of the shop
 * (src/lib/realtimeQueryBridge.js), but not to an administrator who has the shop open, and a line can
 * drop unnoticed. So while the page is looked at it also asks for the list every few seconds, and for
 * the open chat only when the list says it moved.
 * Reading customer chats needs the right "customers.messages" for staff.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, Ban, MessageSquare, Send, Settings as SettingsIcon, Trash2, Zap } from '@/components/icons';
import { request } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { Avatar, Button, Card, CardHead, Dialog, Empty, Failed, Input, PageHead, Skel } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { failureText, useRight } from '@/lib/restaurantModel';
import { CartQuestion, useCartQuestions } from './CartQuestions';

const EVERY = 5_000;
const AFTER_A_FAILURE = 20_000;

const DEFAULT_QUICK_REPLIES = [
  'Your order is ready for pickup',
  "We're running 10 minutes behind",
  'Could you confirm your delivery address?',
  'Thank you for your business!',
];

const readReplies = () => {
  try {
    const saved = window.localStorage.getItem('az-quick-replies');
    const list = saved ? JSON.parse(saved) : null;
    return Array.isArray(list) ? list : DEFAULT_QUICK_REPLIES;
  } catch { return DEFAULT_QUICK_REPLIES; }
};

const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
// The clock today, the day before that: an hour alone would read as today.
const whenOf = (iso) => {
  if (!iso) return '';
  const at = new Date(iso), now = new Date();
  if (at.toDateString() === now.toDateString()) return timeOf(iso);
  return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
};

export default function Messages() {
  const { bizProfile, user } = useAuth();
  return <ShopMessages key={`${user?.id}-${bizProfile?.id}`} businessId={bizProfile?.id} />;
}

function ShopMessages({ businessId }) {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const right = useRight('customers.messages');

  const [selected, setSelected] = useState(null);       // the conversation's `user`
  // Drafts live only in the current business session and belong to one customer.
  const [drafts, setDrafts] = useState({});
  const text = drafts[selected?.id] ?? '';
  const setText = (value) => setDrafts((prev) => ({ ...prev, [selected.id]: value }));
  const [repliesOpen, setRepliesOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [replies, setReplies] = useState(readReplies);
  const [draftReply, setDraftReply] = useState('');
  const end = useRef(null);
  // One message keeps one id until the server has it, so a second try is never a second message.
  const attempt = useRef({});

  const inbox = useQuery({
    queryKey: ['business-inbox', businessId],
    queryFn: () => request(`/api/direct-messages/business-inbox?businessId=${encodeURIComponent(businessId)}`),
    enabled: right.ask && Boolean(businessId),
    staleTime: 0,
    refetchInterval: (query) => (query.state.error ? AFTER_A_FAILURE : EVERY),
  });
  const conversations = useMemo(() => inbox.data?.conversations || [], [inbox.data]);
  const current = conversations.find((c) => c.user?.id === selected?.id) || null;

  const thread = useQuery({
    queryKey: ['chat-thread', selected?.id, businessId],
    placeholderData: () => undefined,
    queryFn: () => request(`/api/direct-messages/thread?userId=${encodeURIComponent(selected.id)}&businessId=${encodeURIComponent(businessId)}`),
    enabled: right.ask && Boolean(businessId) && Boolean(selected?.id),
    staleTime: 0,
  });
  const ready = thread.isSuccess && !thread.isPlaceholderData && Array.isArray(thread.data?.messages)
    && (thread.data.messages.length > 0 || !current?.lastMessagePreview);
  const messages = ready ? thread.data.messages : [];
  const questions = useCartQuestions(businessId, right.ask && selected?.id, messages.at(-1)?.id);

  const send = useMutation({
    mutationFn: async (body) => {
      const result = await request('/api/direct-messages/send', { method: 'POST', body: JSON.stringify(body) });
      if (!result?.success || !result.message?.id) throw new Error('Delivery is uncertain. Refresh this chat before sending again.');
      return result;
    },
    onSuccess: (_, sent) => {
      delete attempt.current[sent.userId];
      setDrafts((prev) => prev[sent.userId]?.trim() === sent.text ? { ...prev, [sent.userId]: '' } : prev);
      qc.invalidateQueries({ queryKey: ['chat-thread', sent.userId, sent.businessId] });
      qc.invalidateQueries({ queryKey: ['business-inbox', businessId] });
    },
    onError: (err) => toast.stop(err.statusCode === 403 ? `You do not have the right to answer here. ${err.message}` : (err.message || 'The message was not sent.')),
  });

  // /messages?userId=… opens that customer's chat.
  const wanted = searchParams.get('userId');
  useEffect(() => {
    if (!wanted || selected) return;
    const found = conversations.find((c) => String(c.user?.id) === wanted);
    if (found) setSelected(found.user);
  }, [wanted, conversations, selected]);

  // The list says the open chat moved: read it again.
  const moved = current?.lastMessageTime;
  const known = useRef({});
  useEffect(() => {
    if (!selected?.id || !moved) return;
    const before = known.current;
    known.current = { id: selected.id, moved };
    if (before.id === selected.id && before.moved !== moved) qc.invalidateQueries({ queryKey: ['chat-thread', selected.id, businessId] });
  }, [qc, businessId, selected?.id, moved]);

  // To the newest message, unless somebody is reading further up: then a button says there is one.
  const atEnd = useRef(true);
  const [below, setBelow] = useState(false);
  const toEnd = () => {
    setBelow(false);
    end.current?.scrollIntoView?.({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 'instant' : 'smooth' });
  };
  useEffect(() => { atEnd.current = true; setBelow(false); }, [selected?.id]);
  const last = messages[messages.length - 1];
  const lastIsMine = last?.senderType === 'business' && !last.by;
  useEffect(() => {
    if (!last?.id) return;
    if (atEnd.current || lastIsMine) toEnd(); else setBelow(true);
  }, [last?.id, lastIsMine]);
  const onRead = (e) => {
    const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
    atEnd.current = scrollHeight - scrollTop - clientHeight < 80;
    if (atEnd.current) setBelow(false);
  };

  useEffect(() => {
    try { window.localStorage.setItem('az-quick-replies', JSON.stringify(replies)); } catch { /* storage is optional */ }
  }, [replies]);

  const submit = () => {
    const body = text.trim();
    if (!body || !selected || !ready || send.isPending) return;
    const known = attempt.current[selected.id];
    const localId = known?.text === body ? known.localId : crypto.randomUUID();
    attempt.current[selected.id] = { text: body, localId };
    send.mutate({ businessId, userId: selected.id, text: body, localId });
  };

  if (right.denied) {
    return (
      <div data-testid="messages">
        <PageHead title="Messages" lede="Customer chats: read them and answer here." />
        <Empty icon={Ban} title="You do not have access to customer messages"
          body="Reading customer chats needs the right “customers.messages”. Ask the owner to give it to you." />
      </div>
    );
  }

  const inboxFailure = inbox.isError ? failureText(inbox.error, 'the messages') : null;
  const threadFailure = thread.isError ? failureText(thread.error, 'this chat') : null;

  return (
    <div data-testid="messages">
      <PageHead title="Messages" lede="Customer chats: read them and answer here." />

      {/* The chats beside the open chat; on a phone one at a time. */}
      <div className="duo" data-parts="off" data-open={selected ? '' : undefined}>
        <Card flush className="duo__list">
          <CardHead>Chats</CardHead>
          <div style={{ flex: 1, overflowY: 'auto' }}>
            {right.pending || inbox.isLoading ? (
              <div style={{ padding: 16, display: 'grid', gap: 10 }}>{[0, 1, 2, 3].map((i) => <Skel key={i} h={52} />)}</div>
            ) : inboxFailure ? (
              <div style={{ padding: 16 }}><Failed testId="inbox-failed" inline title={inboxFailure.title} onRetry={() => inbox.refetch()} /></div>
            ) : conversations.length === 0 ? (
              <Empty icon={MessageSquare} title="No chats yet" body="Chats customers start with the business appear here." />
            ) : conversations.map((conv) => {
              const on = conv.user?.id === selected?.id;
              return (
                // A row of the list, not a button: the chosen one sits on the selection tint.
                <button
                  key={conv.id}
                  type="button"
                  data-testid={`chat-${conv.user?.id}`}
                  aria-current={on || undefined}
                  onClick={() => { setSelected(conv.user); setRepliesOpen(false); }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left', padding: '12px 16px', cursor: 'pointer',
                    border: 0, borderBottom: '1px solid var(--line)', background: on ? 'var(--accent-soft)' : 'transparent', color: 'var(--text)',
                    font: 'inherit',
                  }}
                >
                  <Avatar name={conv.user?.name} src={conv.user?.avatarUrl || undefined} size={36} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                      <span style={{ font: '600 14px/1.35 var(--font)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{conv.user?.name || 'Customer'}</span>
                      <span className="i-small i-num" style={{ flex: 'none' }}>{whenOf(conv.lastMessageTime)}</span>
                    </span>
                    <span className="i-small" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {conv.lastMessagePreview || 'No messages yet'}
                    </span>
                  </span>
                  {conv.unreadCount > 0 && <span className="i-count" title="Waiting for an answer">{conv.unreadCount}</span>}
                </button>
              );
            })}
          </div>
        </Card>

        <Card flush className="duo__one">
          {!selected ? (
            <Empty icon={MessageSquare} title="Choose a chat" body="Pick a customer on the left to read the conversation and answer it." />
          ) : (
            <>
              <CardHead style={{ padding: '10px 12px 10px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <Button variant="ghost" size="sm" iconOnly icon={ArrowLeft} aria-label="All chats" className="duo__back" onClick={() => { setSearchParams({}, { replace: true }); setSelected(null); }} />
                  <Avatar name={selected.name} src={selected.avatarUrl || undefined} size={32} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selected.name || 'Customer'}</span>
                </div>
                <Button size="sm" variant="ghost" icon={SettingsIcon} onClick={() => setEditing(true)}>Edit quick replies</Button>
              </CardHead>

              <div key={selected.id} role="log" tabIndex={0} aria-label={`Messages with ${selected.name || 'customer'}`} aria-busy={thread.isLoading} onScroll={onRead}
                style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {thread.isLoading ? (
                  <Skel h={150} />
                ) : threadFailure ? (
                  <Failed testId="thread-failed" inline title={threadFailure.title} onRetry={() => thread.refetch()} />
                ) : messages.length === 0 ? (
                  current?.lastMessagePreview ? (
                    <Empty icon={MessageSquare} title="This chat could not be opened" body={`Azaman lists it (“${current.lastMessagePreview}”) but sends no messages for it. This is not available yet.`} />
                  ) : (
                    <Empty icon={MessageSquare} title="No messages yet" body="Write the first message below." />
                  )
                ) : messages.map((m) => {
                  const customer = m.senderType !== 'business';
                  const mine = !customer && !m.by;     // `by` is the colleague who answered for the business
                  return (
                    <div key={m.id} style={{ display: 'flex', justifyContent: customer ? 'flex-start' : 'flex-end' }}>
                      {/* The business's own words in ink, like the main button; the customer's on the sunk ground. */}
                      <div style={{
                        maxWidth: '72%', padding: '10px 14px', borderRadius: 'var(--r4)', font: '400 14px/1.45 var(--font)', overflowWrap: 'anywhere',
                        background: mine ? 'var(--text)' : 'var(--surface-sunk)', color: mine ? 'var(--surface)' : 'var(--text)',
                      }}>
                        {m.by && <div className="i-caption" style={{ marginBottom: 4 }}>{m.by}</div>}
                        <div>{m.text}</div>
                        {customer && questions.carts.has(String(m.id)) && (
                          <CartQuestion key={questions.carts.get(String(m.id)).id} questions={questions}
                            cart={questions.carts.get(String(m.id))} name={selected.name} />
                        )}
                        <div className="i-num" style={{ marginTop: 4, textAlign: 'right', fontSize: 13, lineHeight: 1.2, opacity: 0.7 }}>{whenOf(m.createdAt)}{whenOf(m.createdAt) === timeOf(m.createdAt) ? '' : `, ${timeOf(m.createdAt)}`}</div>
                      </div>
                    </div>
                  );
                })}
                <div ref={end} />
              </div>
              {below && <Button size="sm" icon={ArrowDown} onClick={toEnd} style={{ alignSelf: 'center', margin: '0 0 10px' }}>New message</Button>}

              <div style={{ padding: 16, borderTop: '1px solid var(--line)', display: 'grid', gap: 10 }}>
                <div>
                  <Button size="sm" variant="ghost" icon={Zap} onClick={() => setRepliesOpen(!repliesOpen)} style={{ marginLeft: -12 }}>Quick reply</Button>
                  {repliesOpen && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                      {replies.map((reply) => (
                        <Button key={reply} size="sm" onClick={() => { setText(reply); setRepliesOpen(false); }}>{reply}</Button>
                      ))}
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <div style={{ flex: 1 }}>
                    <Input aria-label="Message" maxLength={4000} placeholder="Write a message" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit(); }} />
                  </div>
                  <Button variant="primary" icon={Send} aria-label="Send" busy={send.isPending} disabled={!ready || !text.trim()} onClick={submit}>Send</Button>
                </div>
              </div>
            </>
          )}
        </Card>
      </div>

      <Dialog open={editing} onClose={() => setEditing(false)} title="Quick replies">
        <div style={{ display: 'grid', gap: 12 }}>
          {replies.length === 0 && <p className="i-muted" style={{ margin: 0 }}>No quick replies yet.</p>}
          {replies.length > 0 && (
            <div className="i-rows" style={{ border: '1px solid var(--line)', borderRadius: 'var(--r4)', padding: '0 8px 0 14px' }}>
              {replies.map((reply, i) => (
                <div key={`${i}-${reply}`} className="i-row" style={{ minHeight: 48, padding: '6px 0' }}>
                  <span className="i-row__title" style={{ fontWeight: 400 }}>{reply}</span>
                  <Button size="sm" variant="ghost" iconOnly icon={Trash2} aria-label={`Delete “${reply}”`} onClick={() => setReplies(replies.filter((_, j) => j !== i))} />
                </div>
              ))}
            </div>
          )}
          <form style={{ display: 'flex', gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (draftReply.trim()) { setReplies([...replies, draftReply.trim()]); setDraftReply(''); } }}>
            <div style={{ flex: 1 }}><Input aria-label="New quick reply" placeholder="Add a quick reply" value={draftReply} onChange={(e) => setDraftReply(e.target.value)} /></div>
            <Button type="submit">Add a reply</Button>
          </form>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Button variant="primary" onClick={() => setEditing(false)}>Done</Button></div>
        </div>
      </Dialog>
    </div>
  );
}
