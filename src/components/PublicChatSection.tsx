import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crown,
  LogIn,
  MessageSquare,
  Reply,
  Send,
  Trash2,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { PublicChatMessage, UserProfilePublic } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';

interface PublicChatSectionProps {
  t: TranslationBundle;
  currentUser: UserProfilePublic | null;
  userToken: string;
  onOpenAccount: () => void;
  onMessageSent?: () => void;
}

export function PublicChatSection({
  t,
  currentUser,
  userToken,
  onOpenAccount,
  onMessageSent,
}: PublicChatSectionProps) {
  const [messages, setMessages] = useState<PublicChatMessage[]>([]);
  const [onlineCount, setOnlineCount] = useState(1);
  const [onlineUsers, setOnlineUsers] = useState<UserProfilePublic[]>([]);
  const [wsConnected, setWsConnected] = useState(false);

  const [messageInput, setMessageInput] = useState('');
  const [replyTo, setReplyTo] = useState<PublicChatMessage | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);

  const mergeMessage = useCallback((incoming: PublicChatMessage) => {
    setMessages((prev) => {
      if (prev.some((m) => m.id === incoming.id)) return prev;
      return [...prev, incoming].slice(-180);
    });
  }, []);

  useEffect(() => {
    let active = true;

    async function loadInitialRest() {
      try {
        const res = await fetch('/api/public-chat/messages', { cache: 'no-store' });
        if (!res.ok || !active) return;
        const data = await res.json();
        if (Array.isArray(data.messages)) {
          setMessages(data.messages);
        }
      } catch {
        // WebSocket init also delivers history
      }
    }

    void loadInitialRest();

    let attempt = 0;
    const connectWs = () => {
      if (!active) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const tokenQuery = userToken ? `?token=${encodeURIComponent(userToken)}` : '';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/community-chat${tokenQuery}`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) return;
        attempt = 0;
        setWsConnected(true);
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const payload = JSON.parse(String(event.data || '{}')) as Record<string, unknown>;
          if (payload.type === 'chat:init') {
            if (Array.isArray(payload.messages)) {
              setMessages(payload.messages as PublicChatMessage[]);
            }
            if (typeof payload.onlineCount === 'number') {
              setOnlineCount(payload.onlineCount);
            }
            if (Array.isArray(payload.onlineUsers)) {
              setOnlineUsers(payload.onlineUsers as UserProfilePublic[]);
            }
          } else if (payload.type === 'chat:presence') {
            if (typeof payload.onlineCount === 'number') {
              setOnlineCount(payload.onlineCount);
            }
            if (Array.isArray(payload.onlineUsers)) {
              setOnlineUsers(payload.onlineUsers as UserProfilePublic[]);
            }
          } else if (payload.type === 'chat:message' && payload.message) {
            mergeMessage(payload.message as PublicChatMessage);
          } else if (payload.type === 'chat:deleted' && typeof payload.id === 'string') {
            setMessages((prev) => prev.filter((m) => m.id !== payload.id));
          } else if (payload.type === 'chat:error' && typeof payload.error === 'string') {
            setErrorMsg(payload.error);
          }
        } catch {
          // Ignore malformed WS frames
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setWsConnected(false);
        wsRef.current = null;
        const delayMs = Math.min(8000, 1000 * Math.pow(1.5, attempt));
        attempt += 1;
        reconnectTimerRef.current = window.setTimeout(connectWs, delayMs);
      };
    };

    connectWs();

    const heartbeat = window.setInterval(() => {
      const sock = wsRef.current;
      if (sock && sock.readyState === WebSocket.OPEN) {
        sock.send(JSON.stringify({ type: 'ping' }));
      }
    }, 25000);

    return () => {
      active = false;
      window.clearInterval(heartbeat);
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [userToken, mergeMessage]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');

    if (!currentUser || !userToken) {
      onOpenAccount();
      return;
    }

    const text = messageInput.trim();
    if (!text) {
      setErrorMsg('Please write a message first.');
      return;
    }

    setIsSending(true);
    try {
      const sock = wsRef.current;
      if (sock && sock.readyState === WebSocket.OPEN) {
        sock.send(
          JSON.stringify({
            type: 'chat:send',
            text,
            replyToId: replyTo?.id,
          }),
        );
        setMessageInput('');
        setReplyTo(null);
        onMessageSent?.();
      } else {
        const res = await fetch('/api/public-chat/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${userToken}`,
          },
          body: JSON.stringify({ text, replyToId: replyTo?.id }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Could not send message.');
        }
        if (data.message) mergeMessage(data.message as PublicChatMessage);
        setMessageInput('');
        setReplyTo(null);
        onMessageSent?.();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setIsSending(false);
    }
  }

  async function handleDeleteMessage(id: string) {
    if (!userToken) return;
    setErrorMsg('');
    try {
      const res = await fetch(`/api/public-chat/messages/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${userToken}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Could not delete message.');
      }
      setMessages((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  return (
    <section id="public-chat" className="border-b border-zinc-800/80 bg-[#09090B]">
      <div className="mx-auto max-w-6xl px-6 py-14 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-400">
              <Users className="h-4 w-4" />
              <span>Real-Time Multi-User Room · WebSocket Live</span>
            </div>
            <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
              {t.publicChatTitle}
            </h2>
            <p className="text-sm text-zinc-400">{t.publicChatSubtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-800 bg-[#111114] px-4 py-2.5 text-xs">
            <span
              data-testid="public-chat-ws-status"
              className={`flex items-center gap-1.5 font-semibold ${
                wsConnected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {wsConnected ? (
                <Wifi className="h-3.5 w-3.5" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" />
              )}
              <span>{wsConnected ? 'Live Connected' : 'Connecting...'}</span>
            </span>
            <span aria-hidden="true" className="text-zinc-700">|</span>
            <span className="font-mono tabular-nums text-zinc-300">
              {onlineCount} online
            </span>
          </div>
        </div>

        {/* Active Signed-in Members Online Strip */}
        {onlineUsers.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-[#111114] px-4 py-2.5">
            <span className="text-[11px] font-medium text-zinc-400 mr-1">
              Active Members:
            </span>
            {onlineUsers.map((u) => (
              <div
                key={u.id}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs"
              >
                <span className="font-medium text-zinc-200">{u.displayName}</span>
                {u.isVip ? <Crown className="h-3 w-3 text-amber-400" /> : null}
                <span className="font-mono text-[10px] text-zinc-500">@{u.username}</span>
              </div>
            ))}
          </div>
        ) : null}

        <div className="rounded-2xl border border-zinc-800 bg-[#111114] overflow-hidden">
          {/* Feed Header */}
          <div className="flex items-center justify-between border-b border-zinc-800 px-6 py-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
              <MessageSquare className="h-4 w-4 text-amber-400" />
              <span>Public Community Feed</span>
            </div>
            <span className="font-mono text-xs tabular-nums text-zinc-400">
              {messages.length} {messages.length === 1 ? 'message' : 'messages'}
            </span>
          </div>

          {/* Messages List */}
          <div
            data-testid="global-chat-messages"
            className="min-h-[340px] max-h-[480px] overflow-y-auto bg-[#0C0C0F] p-5 space-y-3.5"
          >
            {messages.length === 0 ? (
              <div className="flex h-[260px] flex-col items-center justify-center text-center space-y-2">
                <MessageSquare className="h-8 w-8 text-zinc-700" />
                <p className="text-sm font-medium text-zinc-300">
                  No messages yet in the global chat room.
                </p>
                <p className="max-w-md text-xs text-zinc-500">
                  Sign in and write the first message to start talking with all users of the studio.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isMine = Boolean(currentUser && currentUser.id === msg.userId);
                return (
                  <div
                    key={msg.id}
                    data-testid="global-chat-item"
                    className={`flex items-start gap-3 rounded-xl border p-3.5 ${
                      isMine
                        ? 'border-amber-500/30 bg-amber-500/5'
                        : 'border-zinc-800/90 bg-[#141418]'
                    }`}
                  >
                    <div className="h-9 w-9 shrink-0 overflow-hidden rounded-full border border-zinc-700 bg-zinc-900">
                      {msg.avatarUrl ? (
                        <img
                          src={msg.avatarUrl}
                          alt={msg.displayName}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-xs font-bold text-amber-400">
                          {msg.displayName.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-semibold text-zinc-100">
                            {msg.displayName}
                          </span>
                          <span className="font-mono text-[11px] text-amber-400">
                            @{msg.username}
                          </span>
                          {msg.isVip ? (
                            <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                              <Crown className="h-2.5 w-2.5" />
                              <span>VIP</span>
                            </span>
                          ) : null}
                          <span className="text-[11px] text-zinc-500">
                            {msg.country}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] tabular-nums text-zinc-500">
                            {new Date(msg.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          {currentUser ? (
                            <button
                              type="button"
                              onClick={() => setReplyTo(msg)}
                              aria-label={`Reply to ${msg.displayName}`}
                              className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
                            >
                              <Reply className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                          {isMine ? (
                            <button
                              type="button"
                              onClick={() => void handleDeleteMessage(msg.id)}
                              aria-label="Delete message"
                              className="rounded p-1 text-zinc-500 hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {msg.replyTo ? (
                        <div className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-[11px] text-zinc-400">
                          <span className="font-semibold text-amber-300">
                            @{msg.replyTo.displayName}:{' '}
                          </span>
                          <span className="truncate">{msg.replyTo.text}</span>
                        </div>
                      ) : null}

                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-100">
                        {msg.text}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          {/* Composer */}
          {!currentUser || !userToken ? (
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-zinc-800 bg-[#111114] px-6 py-4">
              <div className="space-y-0.5">
                <div className="text-sm font-semibold text-zinc-100">
                  {t.signInToContinueTitle}
                </div>
                <div className="text-xs text-zinc-400">
                  Create a free account or sign in to post messages in the global chat room.
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAccount}
                className="flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer"
              >
                <LogIn className="h-4 w-4" />
                <span>{t.signInNowBtn}</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleSend} className="border-t border-zinc-800 p-5 space-y-3">
              {replyTo ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-1.5 text-xs text-zinc-300">
                  <span className="truncate">
                    Replying to <strong className="text-amber-300">{replyTo.displayName}</strong>: {replyTo.text}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplyTo(null)}
                    aria-label="Cancel reply"
                    className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : null}

              {errorMsg ? (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200"
                >
                  {errorMsg}
                </div>
              ) : null}

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <label htmlFor="global-chat-input" className="sr-only">
                  Global Community Message
                </label>
                <input
                  id="global-chat-input"
                  data-testid="global-chat-input"
                  type="text"
                  value={messageInput}
                  onChange={(e) => setMessageInput(e.target.value)}
                  placeholder={`Message everyone as ${currentUser.displayName}...`}
                  className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
                />
                <button
                  type="submit"
                  data-testid="global-chat-send-btn"
                  disabled={isSending || !messageInput.trim()}
                  className="flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-5 py-3 text-sm font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <Send className="h-4 w-4" />
                  <span>{isSending ? '...' : t.chatSendBtn}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
