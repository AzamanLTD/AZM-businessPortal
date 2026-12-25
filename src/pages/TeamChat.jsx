/**
 * Team chat: private messages between two people who work at this business.
 * Apart from Messages, which is the customers' inbox.
 *
 * Read as the server sends it (routes/businessOSTeamChatRoutes.js):
 *   - the team is { canChat, members: [{ id, name, username, azamanId, avatarUrl, role, onDuty,
 *     lastMessageAt, unreadCount }] }, without the caller; unreadCount is null off duty;
 *   - a conversation is { messages: [{ id, text, mine, createdAt }] }, the newest 50, oldest first;
 *   - sending is { text, requestId } and answers { message }. The same requestId sent again
 *     answers the message already stored, so a retry never sends it twice.
 *   - reading a conversation marks nothing. Once the newest incoming message is on a page the
 *     person can see, { messageId } is sent to .../read, which answers the { unreadCount } left.
 *     The figure goes only on that answer. The colleague is never told.
 * No right is asked for: the server answers the owner and active staff, and nobody else.
 * Staff read and write only while clocked in at this business (canChat; a message asked for
 * off duty is refused with NOT_ON_DUTY). The team stays on screen, the messages go, and what
 * was typed waits with its requestId. The owner is never clocked in and can always use it.
 *
 * Nothing private outlives its place: the page is remade for another business or person, answers
 * are dropped as soon as nothing shows them (gcTime 0), and a refusal replaces what was read.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, MessageCircle, Send } from '@/components/icons';
import { Avatar, Button, Card, CardHead, Empty, Failed, Input, PageHead, Skel, Tag } from '@/components/instrument';
import { teamChat } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { usePaneActive } from '@/lib/paneActive';
import { qk } from '@/lib/queryKeys';
import { businessRefusal, refusalMessage } from '@/lib/refusal';

const MAX_TEXT = 1000;
const PAGE = 50;
// The server answers a person 60 requests a minute for everything; an open chat takes about 8 of them.
const THREAD_EVERY = 10_000;
const TEAM_EVERY = 30_000;

/** The time today, the day and time before that; '' when there is none. */
const whenOf = (iso) => {
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return '';
  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return at.toDateString() === new Date().toDateString()
    ? time
    : `${at.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
};

/** A version 4 UUID. randomUUID is missing on pages not served over https. */
const newRequestId = () => {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((n) => n.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/** Whether the window can be seen at all: a message in a hidden tab has not been read. */
function useWindowVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const look = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  return visible;
}

/** The person may not be here at all (403), or may not reach this colleague (404). */
const isOffDuty = (error) => error?.statusCode === 403 && error.code === 'NOT_ON_DUTY';
const isShutOut = (error) => error?.statusCode === 403 && !isOffDuty(error);
const isGone = (error) => error?.statusCode === 404;

const listFrom = (answer, key) => {
  if (answer?.success !== true || !Array.isArray(answer[key])) throw new Error('The server answered in a shape this page does not know.');
  return answer[key];
};

const Head = () => <PageHead title="Team chat" lede="Private messages with the people you work with. Customers' chats are under Messages." />;

export default function TeamChat() {
  const { bizProfile, user, isAdmin, actsAsOwner } = useAuth();
  const businessId = bizProfile?.id;
  // An admin in a testing business writes as the business's owner, which is
  // also how the server signs the messages.
  const speaker = actsAsOwner ? bizProfile?.userId : user?.id;
  if ((isAdmin && !actsAsOwner) || !businessId || !speaker) {
    return (
      <div data-testid="team-chat">
        <Head />
        <Empty icon={Ban} title="Team chat is not open to you" body="Team messages are private to the owner and active staff of the business." />
      </div>
    );
  }
  return <TeamConversations key={`${businessId}:${speaker}`} businessId={businessId} userId={speaker} />;
}

function TeamConversations({ businessId, userId }) {
  const qc = useQueryClient();
  const active = usePaneActive(); // a folded sheet asks for nothing
  const [selectedId, setSelectedId] = useState(null);
  const [drafts, setDrafts] = useState({});   // memberId → text not sent yet
  const [failures, setFailures] = useState({}); // memberId → why the last send is not confirmed
  const attempts = useRef(new Map());         // memberId → { text, requestId } until confirmed
  const log = useRef(null);
  const incoming = useRef(null);
  const follow = useRef(true);
  const sentHere = useRef(null);
  const [away, setAway] = useState(false);
  const [hasNew, setHasNew] = useState(false);
  const trackPosition = () => {
    const el = log.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight <= 2;
    if (follow.current === atEnd) return;
    follow.current = atEnd;
    setAway(!follow.current);
    if (follow.current) setHasNew(false);
  };
  const jump = () => {
    const el = log.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollTop = el.scrollHeight;
    follow.current = true;
    setAway(false);
    setHasNew(false);
  };
  const acknowledged = useRef(new Map());     // memberId → the message last said to be read
  const visible = useWindowVisible();

  const membersKey = qk.teamChat.members(businessId, userId);
  const threadKey = (memberId) => qk.teamChat.thread(businessId, userId, memberId);

  // A refusal takes the place of whatever was read before it, in the cache as on screen.
  const shutOut = (error) => qc.setQueryData(membersKey, (old) => (old ? { refused: error } : undefined));

  // Clocked out since the team was read.
  const closeMessages = () => qc.setQueryData(membersKey, (old) => (old?.members ? { ...old, canChat: false } : old));

  const live = {
    enabled: active,
    staleTime: 0,
    gcTime: 0,
    // Never one person's conversation while another's loads (the app's default keeps the previous answer).
    placeholderData: () => undefined,
  };
  const team = useQuery({
    ...live,
    queryKey: membersKey,
    queryFn: async () => {
      try {
        const answer = await teamChat.members(businessId);
        return { members: listFrom(answer, 'members'), canChat: answer.canChat };
      } catch (error) {
        if (isShutOut(error)) return { refused: error };
        throw error;
      }
    },
    refetchInterval: (query) => (query.state.data?.refused ? false : TEAM_EVERY),
  });
  const refused = team.data?.refused || null;
  const members = team.data?.members || [];
  const selected = members.find((m) => m.id === selectedId) || null;

  // Only a plain no closes the messages here; the server decides on every request anyway.
  const offDuty = team.data?.canChat === false;
  // Off duty nothing is open, so the messages leave the cache as well as the screen.
  const openId = offDuty ? undefined : selected?.id;

  const thread = useQuery({
    ...live,
    queryKey: threadKey(openId),
    enabled: active && Boolean(openId),
    queryFn: async () => {
      try { return { messages: listFrom(await teamChat.messages(businessId, openId), 'messages') }; } catch (error) {
        if (isShutOut(error)) shutOut(error);
        if (isOffDuty(error)) closeMessages();
        if (isOffDuty(error) || isShutOut(error) || isGone(error)) return { refused: error };
        throw error;
      }
    },
    refetchInterval: (query) => (query.state.data?.refused ? false : THREAD_EVERY),
  });
  const messages = thread.data?.messages || [];
  const threadRefused = (!isOffDuty(thread.data?.refused) && thread.data?.refused) || null;

  const send = useMutation({
    gcTime: 0, // the words sent are not kept either
    mutationFn: async ({ memberId, text, requestId }) => {
      const answer = await teamChat.send(businessId, memberId, { text, requestId });
      const message = answer?.message;
      if (answer?.success !== true || !message?.id || message.mine !== true || message.text !== text) {
        throw new Error('The server did not confirm this message.');
      }
      return message;
    },
    onSuccess: (message, { memberId, text }) => {
      sentHere.current = { memberId, id: message.id };
      attempts.current.delete(memberId);
      setFailures((prev) => ({ ...prev, [memberId]: null }));
      setDrafts((prev) => (prev[memberId]?.trim() === text ? { ...prev, [memberId]: '' } : prev));
      qc.setQueryData(threadKey(memberId), (old) => (old?.messages
        ? { messages: [...old.messages.filter((m) => m.id !== message.id), message] } : undefined));
      qc.invalidateQueries({ queryKey: threadKey(memberId) });
      qc.invalidateQueries({ queryKey: membersKey });
    },
    onError: (error, { memberId }) => {
      if (isShutOut(error)) { shutOut(error); return; }
      if (isOffDuty(error)) { closeMessages(); return; } // the words and their id wait for the next shift
      if (isGone(error)) {
        qc.setQueryData(threadKey(memberId), (old) => (old ? { refused: error } : undefined));
        qc.invalidateQueries({ queryKey: membersKey });
        return;
      }
      // The id belongs to another message: the next try needs its own.
      if (error?.statusCode === 409) attempts.current.delete(memberId);
      // A 4xx is the server's own no; anything else may have been stored before the answer was lost.
      const said = error?.statusCode >= 400 && error.statusCode < 500;
      setFailures((prev) => ({
        ...prev,
        [memberId]: said
          ? refusalMessage(error, 'The message was not sent.')
          : 'Not confirmed yet. Press Send to try again: the same message is never sent twice.',
      }));
      qc.invalidateQueries({ queryKey: threadKey(memberId) });
    },
  });

  const markRead = useMutation({
    gcTime: 0,
    mutationFn: async ({ memberId, messageId }) => {
      const answer = await teamChat.read(businessId, memberId, messageId);
      if (answer?.success !== true || !Number.isInteger(answer.unreadCount)) throw new Error('The server did not confirm this.');
      return answer.unreadCount;
    },
    onSuccess: (unreadCount, { memberId }) => {
      qc.setQueryData(membersKey, (old) => (old?.members
        ? { ...old, members: old.members.map((m) => (m.id === memberId ? { ...m, unreadCount } : m)) } : old));
      qc.invalidateQueries({ queryKey: qk.teamChat.unread(userId) });
    },
    onError: (error, { memberId, messageId }) => {
      // Not confirmed: the figure stays, and it is said again after the next look at the team.
      if (acknowledged.current.get(memberId) === messageId) acknowledged.current.delete(memberId);
      if (isShutOut(error)) shutOut(error);
      if (isOffDuty(error)) closeMessages();
    },
  });

  // Follow the conversation only while the reader is at its end. Scrolling
  // the log directly avoids moving the entire page on smaller screens.
  const newest = messages.at(-1)?.id;
  useLayoutEffect(() => {
    follow.current = true;
    setAway(false);
    setHasNew(false);
  }, [openId]);
  useLayoutEffect(() => {
    const el = log.current;
    if (!el || !newest) return;
    const own = sentHere.current;
    sentHere.current = null;
    if (follow.current || (own?.id === newest && own.memberId === openId)) {
      el.scrollTop = el.scrollHeight;
      follow.current = true;
      setAway(false);
      setHasNew(false);
    } else setHasNew(true);
  }, [openId, newest]);

  // The end of the newest incoming bubble must be visible in both the
  // conversation and the browser viewport. An outgoing reply is not proof.
  const newestIncoming = messages.findLast((m) => m.mine === false)?.id;
  const waitingHere = openId && selected?.unreadCount > 0;
  const { mutate: sayRead } = markRead;
  useEffect(() => {
    const marker = incoming.current;
    if (away || !active || !visible || !waitingHere || !newestIncoming || !marker) return;
    const confirm = () => {
      if (!follow.current || incoming.current !== marker || document.visibilityState === 'hidden') return;
      if (acknowledged.current.get(openId) === newestIncoming) return;
      acknowledged.current.set(openId, newestIncoming);
      sayRead({ memberId: openId, messageId: newestIncoming });
    };
    if (typeof IntersectionObserver === 'undefined') {
      const check = () => {
        const row = marker.getBoundingClientRect();
        const panel = log.current?.getBoundingClientRect();
        if (panel && row.top >= Math.max(0, panel.top) && row.bottom <= Math.min(innerHeight, panel.bottom)) confirm();
      };
      check();
      window.addEventListener('scroll', check, true);
      window.addEventListener('resize', check);
      return () => {
        window.removeEventListener('scroll', check, true);
        window.removeEventListener('resize', check);
      };
    }
    let observing = true;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      if (observing && entry?.isIntersecting && entry.intersectionRatio === 1) confirm();
    }, { threshold: 1 });
    observer.observe(marker);
    return () => { observing = false; observer.disconnect(); };
  }, [away, active, visible, waitingHere, openId, newestIncoming, team.dataUpdatedAt, sayRead]);

  // Clocked out: the menu's figure is asked for again now, so it does not go on calling.
  useEffect(() => {
    if (offDuty) qc.invalidateQueries({ queryKey: qk.teamChat.unread(userId) });
  }, [offDuty, qc, userId]);

  // Shut out: what was typed and chosen goes too.
  useEffect(() => {
    if (!refused) return;
    attempts.current.clear();
    setSelectedId(null);
    setDrafts({});
    setFailures({});
  }, [refused]);

  // This colleague cannot be reached any more: neither can what was typed to them.
  const goneId = threadRefused ? selected?.id : null;
  useEffect(() => {
    if (!goneId) return;
    attempts.current.delete(goneId);
    setDrafts((prev) => ({ ...prev, [goneId]: '' }));
  }, [goneId]);

  if (refused) {
    const business = businessRefusal(refused);
    return (
      <div data-testid="team-chat">
        <Head />
        <div data-testid="team-chat-refused">
          <Empty icon={Ban} title={business?.title || 'Team chat is not open to you'}
            body={business?.body || 'Only the owner and active staff of this business can use it.'}
            action={<Button size="sm" busy={team.isFetching} onClick={() => team.refetch()}>Check again</Button>} />
        </div>
      </div>
    );
  }

  const draft = drafts[selected?.id] ?? '';
  const failure = failures[selected?.id];
  const submit = () => {
    const text = draft.trim();
    if (!selected || offDuty || threadRefused || !text || text.length > MAX_TEXT || send.isPending) return;
    // The same words to the same person keep their id until the server confirms them.
    let attempt = attempts.current.get(selected.id);
    if (attempt?.text !== text) {
      attempt = { text, requestId: newRequestId() };
      attempts.current.set(selected.id, attempt);
    }
    setFailures((prev) => ({ ...prev, [selected.id]: null }));
    send.mutate({ memberId: selected.id, ...attempt });
  };

  return (
    <div data-testid="team-chat">
      <Head />
      {offDuty && (
        <Card data-testid="team-chat-off-duty" role="status" style={{ marginBottom: 16, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <span style={{ flex: '1 1 260px' }}>
            <strong>You are off duty.</strong> Clock in to read and write messages. Anything sent to you is kept for when you are back.
          </span>
          <Button size="sm" busy={team.isFetching} onClick={() => team.refetch()}>Check again</Button>
        </Card>
      )}

      {/* The team beside the open conversation; on a phone the two stack. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, height: 'min(640px, calc(100vh - 230px))', minHeight: 420 }}>
        <Card flush style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, flex: '1 1 300px' }}>
          <CardHead>Team</CardHead>
          <div style={{ flex: 1, overflowY: 'auto' }}>
            {team.isError && (
              <div style={{ padding: 16 }}>
                <Failed testId="team-failed" inline onRetry={() => team.refetch()}
                  title={team.data ? 'The team list may be out of date.' : 'The team could not be loaded just now.'} />
              </div>
            )}
            {!team.data ? (!team.isError && (
              <div style={{ padding: 16, display: 'grid', gap: 10 }}>{[0, 1, 2, 3].map((i) => <Skel key={i} h={52} />)}</div>
            )) : members.length === 0 ? (
              <Empty icon={MessageCircle} title="Nobody to message yet" body="People who work at this business appear here." />
            ) : members.map((member) => {
              const on = member.id === selected?.id;
              return (
                <button
                  key={member.id}
                  type="button"
                  data-testid={`member-${member.id}`}
                  aria-current={on || undefined}
                  onClick={() => setSelectedId(member.id)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left', padding: '12px 16px', cursor: 'pointer',
                    border: 0, borderBottom: '1px solid var(--line)', background: on ? 'var(--accent-soft)' : 'transparent', color: 'var(--text)',
                    font: 'inherit',
                  }}
                >
                  <Avatar name={member.name} src={member.avatarUrl} size={36} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                      <span style={{ font: '600 14px/1.35 var(--font)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{member.name || '—'}</span>
                      <span className="i-small i-num" style={{ flex: 'none' }}>{whenOf(member.lastMessageAt)}</span>
                    </span>
                    <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span className="i-small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{[member.role || '—', member.username && `@${member.username}`].filter(Boolean).join(' · ')}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}>
                        {!offDuty && member.unreadCount > 0 && (
                          <span className="i-count" data-testid={`unread-${member.id}`}>
                            {member.unreadCount}<span className="sr-only"> unread</span>
                          </span>
                        )}
                        {member.onDuty === true ? <Tag tone="go">On duty</Tag> : <Tag>{member.onDuty === false ? 'Off duty' : 'Duty unknown'}</Tag>}
                      </span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </Card>

        <Card flush style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, flex: '999 1 360px' }}>
          {!selected ? (
            <Empty icon={MessageCircle} title={selectedId ? 'This person is no longer available' : 'Choose a colleague'}
              body={selectedId ? 'They may have left the team. Pick someone else from the list.' : 'Only the two of you can read what you write to each other.'} />
          ) : (
            <>
              <CardHead style={{ padding: '10px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <Avatar name={selected.name} src={selected.avatarUrl} size={32} />
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selected.name || '—'}</span>
                    {selected.azamanId && <span className="i-small i-num" style={{ display: 'block' }}>{selected.azamanId}</span>}
                  </span>
                </div>
              </CardHead>

              <div key={selected.id} ref={log} onScroll={trackPosition} tabIndex={0} role="log" aria-relevant="additions" aria-label={`Messages with ${selected.name || 'this person'}`}
                style={{ flex: 1, minHeight: 0, outlineOffset: -3, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {offDuty ? (
                  <Empty icon={MessageCircle} title="Messages open when you clock in" body="You can still see who is on the team." />
                ) : threadRefused ? (
                  <Empty icon={Ban} title="This conversation is not available" body={threadRefused.message} />
                ) : (
                  <>
                    {!thread.data && !thread.isError && <Skel h={150} />}
                    {messages.length >= PAGE && <p className="i-small" style={{ margin: 0, textAlign: 'center' }}>Showing the latest {PAGE} messages.</p>}
                    {thread.data && messages.length === 0 && <Empty icon={MessageCircle} title="No messages yet" body="Write the first message below." />}
                    {messages.map((m) => (
                      <div key={m.id} data-mine={m.mine === true} style={{ display: 'flex', justifyContent: m.mine ? 'flex-end' : 'flex-start' }}>
                        <div style={{
                          maxWidth: '72%', padding: '10px 14px', borderRadius: 'var(--r4)', font: '400 14px/1.45 var(--font)', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap',
                          background: m.mine ? 'var(--text)' : 'var(--surface-sunk)', color: m.mine ? 'var(--surface)' : 'var(--text)',
                        }}>
                          <div>{m.text}</div>
                          <div className="i-num" style={{ marginTop: 4, textAlign: 'right', fontSize: 13, lineHeight: 1.2, opacity: 0.7 }}>{whenOf(m.createdAt)}</div>
                          {m.id === newestIncoming && <span ref={incoming} aria-hidden="true" style={{ display: 'block', height: 1 }} />}
                        </div>
                      </div>
                    ))}
                    {thread.isError && (
                      <Failed testId="team-thread-failed" inline onRetry={() => thread.refetch()}
                        title={thread.data ? 'New messages could not be checked just now.' : 'This conversation could not be loaded just now.'} />
                    )}
                  </>
                )}
              </div>

              {!offDuty && !threadRefused && (
                <form style={{ padding: 16, borderTop: '1px solid var(--line)', display: 'grid', gap: 10 }} onSubmit={(e) => { e.preventDefault(); submit(); }}>
                  {away && <Button type="button" onClick={jump} style={{ minHeight: 48 }}>
                    {hasNew ? 'Jump to new messages' : 'Jump to latest'}
                  </Button>}
                  {failure && <div role="alert" className="i-small" style={{ color: 'var(--stop)' }}>{failure}</div>}
                  {selected.onDuty === false && selected.id !== 'owner' && (
                    <div className="i-small">{selected.name || 'This person'} is off duty and will see this when they are back.</div>
                  )}
                  <div style={{ display: 'flex', gap: 8 }}>
                    <div style={{ flex: 1 }}>
                      <Input aria-label={`Message to ${selected.name || 'this person'}`} maxLength={MAX_TEXT} placeholder="Write a message" autoComplete="off"
                        value={draft} onChange={(e) => { const { value } = e.target; setDrafts((prev) => ({ ...prev, [selected.id]: value })); }} />
                    </div>
                    <Button type="submit" variant="primary" icon={Send} aria-label="Send" busy={send.isPending} disabled={!draft.trim()}>Send</Button>
                  </div>
                </form>
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
