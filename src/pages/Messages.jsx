/**
 * Messages: the chats customers have started with this business, to read and
 * answer.
 *
 * Read as the server sends it (routes/businessDirectMessageRoutes.js,
 * services/businessOS/businessDirectMessageService.js):
 *   - the inbox is { conversations: [{ id, user: { id, name, avatarUrl }, lastMessagePreview,
 *     lastMessageTime, unreadCount }] };
 *   - a thread is { messages: [{ id, text, createdAt, senderId, senderType }] }, oldest first,
 *     where senderType is 'business' for the caller's own messages only;
 *   - sending is { businessId, userId, text } to POST /send, and starts the thread if there is none.
 * Reading customer chats needs the right "customers.messages" for staff.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Ban, MessageSquare, Send, Settings as SettingsIcon, Trash2, Zap } from 'lucide-react';
import { request } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { Avatar, Button, Card, Dialog, Empty, Failed, Input, PageHead, Skel } from '@/components/instrument';
import { getSocket } from '@/lib/socket';
import { toast } from '@/lib/toast';
import { failureText, useRight } from '@/lib/restaurantModel';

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

const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

export default function Messages() {
  const { bizProfile } = useAuth();
  const businessId = bizProfile?.id;
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const right = useRight('customers.messages');

  const [selected, setSelected] = useState(null);       // the conversation's `user`
  const [text, setText] = useState('');
  const [repliesOpen, setRepliesOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [replies, setReplies] = useState(readReplies);
  const [draftReply, setDraftReply] = useState('');
  const end = useRef(null);

  const inbox = useQuery({
    queryKey: ['business-inbox', businessId],
    queryFn: () => request(`/api/direct-messages/business-inbox?businessId=${encodeURIComponent(businessId)}`),
    enabled: right.ask && Boolean(businessId),
  });
  const conversations = useMemo(() => inbox.data?.conversations || [], [inbox.data]);
  const current = conversations.find((c) => c.user?.id === selected?.id) || null;

  const thread = useQuery({
    queryKey: ['chat-thread', selected?.id, businessId],
    queryFn: () => request(`/api/direct-messages/thread?userId=${encodeURIComponent(selected.id)}&businessId=${encodeURIComponent(businessId)}`),
    enabled: right.ask && Boolean(businessId) && Boolean(selected?.id),
  });
  const messages = thread.data?.messages || [];

  const send = useMutation({
    mutationFn: (body) => request('/api/direct-messages/send', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      setText('');
      qc.invalidateQueries({ queryKey: ['chat-thread', selected?.id, businessId] });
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

  useEffect(() => { end.current?.scrollIntoView?.({ behavior: 'smooth' }); }, [messages.length]);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;
    const onMessage = () => {
      qc.invalidateQueries({ queryKey: ['business-inbox', businessId] });
      if (selected?.id) qc.invalidateQueries({ queryKey: ['chat-thread', selected.id, businessId] });
    };
    socket.on('biz_new_message', onMessage);
    socket.on('new_message', onMessage);
    return () => { socket.off('biz_new_message', onMessage); socket.off('new_message', onMessage); };
  }, [qc, businessId, selected?.id]);

  useEffect(() => {
    try { window.localStorage.setItem('az-quick-replies', JSON.stringify(replies)); } catch { /* storage is optional */ }
  }, [replies]);

  const submit = () => {
    const body = text.trim();
    if (!body || !selected || send.isPending) return;
    send.mutate({ businessId, userId: selected.id, text: body });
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

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 300px) minmax(0, 1fr)', gap: 16, height: 'min(640px, calc(100vh - 230px))', minHeight: 420 }}>
        <Card flush style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--line)', font: '650 14px/1 var(--font)' }}>Chats</div>
          <div style={{ flex: 1, overflowY: 'auto' }}>
            {right.pending || inbox.isLoading ? (
              <div style={{ padding: 12, display: 'grid', gap: 10 }}>{[0, 1, 2, 3].map((i) => <Skel key={i} h={52} />)}</div>
            ) : inboxFailure ? (
              <div style={{ padding: 12 }}><Failed testId="inbox-failed" inline title={inboxFailure.title} onRetry={() => inbox.refetch()} /></div>
            ) : conversations.length === 0 ? (
              <Empty icon={MessageSquare} title="No chats yet" body="Chats customers start with the business appear here." />
            ) : conversations.map((conv) => {
              const on = conv.user?.id === selected?.id;
              return (
                <button
                  key={conv.id}
                  type="button"
                  data-testid={`chat-${conv.user?.id}`}
                  aria-current={on || undefined}
                  onClick={() => setSelected(conv.user)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '10px 14px', cursor: 'pointer',
                    border: 0, borderBottom: '1px solid var(--line)', background: on ? 'var(--accent-soft)' : 'transparent', color: 'var(--text)',
                  }}
                >
                  <Avatar name={conv.user?.name} src={conv.user?.avatarUrl || undefined} size={36} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ font: '650 13px/1.3 var(--font)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{conv.user?.name || 'Customer'}</span>
                      <span style={{ font: '400 11px/1.3 var(--font)', color: 'var(--text-3)', flex: 'none' }}>{timeOf(conv.lastMessageTime)}</span>
                    </span>
                    <span style={{ display: 'block', font: '400 12px/1.4 var(--font)', color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {conv.lastMessagePreview || 'No messages yet'}
                    </span>
                  </span>
                  {conv.unreadCount > 0 && <span className="i-num" style={{ flex: 'none', minWidth: 20, height: 20, borderRadius: 10, display: 'grid', placeItems: 'center', background: 'var(--accent)', color: 'var(--accent-text)', font: '700 11px/1 var(--font)' }}>{conv.unreadCount}</span>}
                </button>
              );
            })}
          </div>
        </Card>

        <Card flush style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {!selected ? (
            <Empty icon={MessageSquare} title="Choose a chat" body="Pick a customer on the left to read the conversation and answer it." />
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <Avatar name={selected.name} src={selected.avatarUrl || undefined} size={34} />
                  <span style={{ font: '650 14px/1.3 var(--font)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selected.name || 'Customer'}</span>
                </div>
                <Button size="sm" variant="ghost" icon={SettingsIcon} onClick={() => setEditing(true)}>Quick replies</Button>
              </div>

              <div style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {thread.isLoading ? (
                  <Skel h={150} />
                ) : threadFailure ? (
                  <Failed testId="thread-failed" inline title={threadFailure.title} onRetry={() => thread.refetch()} />
                ) : messages.length === 0 ? (
                  current?.lastMessagePreview ? (
                    <Empty icon={MessageSquare} title="This chat could not be opened" body={`The server lists it (“${current.lastMessagePreview}”) but sends no messages for it. This is not available yet.`} />
                  ) : (
                    <Empty icon={MessageSquare} title="No messages yet" body="Write the first message below." />
                  )
                ) : messages.map((m) => {
                  const mine = m.senderType === 'business';
                  const customer = !mine && m.senderId === selected.id;
                  const team = !mine && !customer;     // a colleague answering for the business
                  return (
                    <div key={m.id} style={{ display: 'flex', justifyContent: customer ? 'flex-start' : 'flex-end' }}>
                      <div style={{
                        maxWidth: '72%', padding: '8px 12px', borderRadius: 'var(--r3)', font: '400 13.5px/1.45 var(--font)', overflowWrap: 'anywhere',
                        background: mine ? 'var(--accent)' : 'var(--surface-sunk)', color: mine ? 'var(--accent-text)' : 'var(--text)',
                        border: mine ? 'none' : '1px solid var(--line)',
                      }}>
                        {team && <div style={{ font: '650 10.5px/1 var(--font)', color: 'var(--text-3)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Team</div>}
                        <div>{m.text}</div>
                        <div style={{ marginTop: 4, textAlign: 'right', font: '400 10.5px/1 var(--font)', opacity: 0.7 }}>{timeOf(m.createdAt)}</div>
                      </div>
                    </div>
                  );
                })}
                <div ref={end} />
              </div>

              <div style={{ padding: 12, borderTop: '1px solid var(--line)', display: 'grid', gap: 8 }}>
                <div>
                  <Button size="xs" variant="ghost" icon={Zap} onClick={() => setRepliesOpen(!repliesOpen)}>Quick reply</Button>
                  {repliesOpen && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                      {replies.map((reply) => (
                        <Button key={reply} size="xs" onClick={() => { setText(reply); setRepliesOpen(false); }}>{reply}</Button>
                      ))}
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <div style={{ flex: 1 }}>
                    <Input aria-label="Message" placeholder="Write a message" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
                  </div>
                  <Button variant="primary" icon={Send} aria-label="Send" busy={send.isPending} disabled={!text.trim()} onClick={submit}>Send</Button>
                </div>
              </div>
            </>
          )}
        </Card>
      </div>

      <Dialog open={editing} onClose={() => setEditing(false)} title="Quick replies">
        <div style={{ display: 'grid', gap: 10 }}>
          {replies.length === 0 && <p style={{ margin: 0, font: '400 13px/1.4 var(--font)', color: 'var(--text-3)' }}>No quick replies yet.</p>}
          {replies.map((reply, i) => (
            <div key={`${i}-${reply}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', border: '1px solid var(--line)', borderRadius: 'var(--r3)' }}>
              <span style={{ font: '400 13px/1.4 var(--font)', overflowWrap: 'anywhere' }}>{reply}</span>
              <Button size="xs" variant="ghost" iconOnly icon={Trash2} aria-label={`Delete “${reply}”`} onClick={() => setReplies(replies.filter((_, j) => j !== i))} />
            </div>
          ))}
          <form style={{ display: 'flex', gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (draftReply.trim()) { setReplies([...replies, draftReply.trim()]); setDraftReply(''); } }}>
            <div style={{ flex: 1 }}><Input aria-label="New quick reply" placeholder="Add a quick reply" value={draftReply} onChange={(e) => setDraftReply(e.target.value)} /></div>
            <Button type="submit">Add</Button>
          </form>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Button variant="primary" onClick={() => setEditing(false)}>Done</Button></div>
        </div>
      </Dialog>
    </div>
  );
}
