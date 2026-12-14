import { useCallback, useEffect, useState } from 'react';
import { LogIn, MessageSquare, Send, Users } from 'lucide-react';
import type { ChatThread, UserProfilePublic } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';

interface OwnerChatSectionProps {
  t: TranslationBundle;
  currentUser: UserProfilePublic | null;
  userToken: string;
  onOpenAccount: () => void;
  onMessageSent?: () => void;
  onOpenPublicChat?: () => void;
}

export function OwnerChatSection({
  t,
  currentUser,
  userToken,
  onOpenAccount,
  onMessageSent,
  onOpenPublicChat,
}: OwnerChatSectionProps) {
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [messageInput, setMessageInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const fetchMyThread = useCallback(async () => {
    if (!userToken) {
      setThread(null);
      return;
    }
    try {
      const res = await fetch('/api/my/chat', {
        headers: { Authorization: `Bearer ${userToken}` },
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = await res.json();
      setThread(data.thread || null);
    } catch {
      // Silent retry on next poll
    }
  }, [userToken]);

  useEffect(() => {
    void fetchMyThread();
    if (!userToken) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchMyThread();
      }
    }, 6000);
    return () => window.clearInterval(interval);
  }, [userToken, fetchMyThread]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');

    if (!currentUser || !userToken) {
      onOpenAccount();
      return;
    }

    const text = messageInput.trim();
    if (!text) {
      setErrorMsg('Please enter a message before sending.');
      return;
    }

    setIsSending(true);
    try {
      const res = await fetch('/api/chat/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not send message.');
      }

      setThread(data.thread);
      setMessageInput('');
      onMessageSent?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setIsSending(false);
    }
  }

  return (
    <section id="owner-chat" className="border-b border-zinc-800/80 bg-[#09090B]">
      <div className="mx-auto max-w-6xl px-6 py-16">
        <div className="mb-8 flex flex-col justify-between gap-5 md:flex-row md:items-end">
          <div className="max-w-2xl space-y-2">
            <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
              {t.chatTitle}
            </h2>
            <p className="text-sm text-zinc-400">
              {t.chatSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {onOpenPublicChat ? (
              <button
                type="button"
                onClick={onOpenPublicChat}
                className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Users className="h-4 w-4" />
                <span>{t.navPublicChat}</span>
              </button>
            ) : null}
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-[#111114] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 px-6 py-4">
            <div className="flex items-center gap-3">
              {currentUser?.avatarUrl ? (
                <img
                  src={currentUser.avatarUrl}
                  alt={currentUser.displayName}
                  referrerPolicy="no-referrer"
                  className="h-7 w-7 rounded-full border border-zinc-700 object-cover"
                />
              ) : (
                <MessageSquare className="h-4 w-4 text-amber-400" />
              )}
              <span className="text-sm font-semibold text-zinc-100">
                {currentUser
                  ? `${t.sendingAsLabel}: ${currentUser.displayName} (@${currentUser.username})`
                  : '24/7 Anytime Messages — Studio Owner'}
              </span>
            </div>
            {thread ? (
              <span className="font-mono text-xs text-zinc-400">
                {thread.messages.length}{' '}
                {thread.messages.length === 1 ? 'message' : 'messages'}
              </span>
            ) : null}
          </div>

          {!currentUser || !userToken ? (
            <div className="flex flex-col items-center justify-center gap-4 p-10 text-center bg-[#0C0C0F]">
              <p className="text-sm font-semibold text-zinc-100">
                {t.signInToContinueTitle}
              </p>
              <p className="max-w-md text-xs text-zinc-400">
                {t.signInToContinueSub}
              </p>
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
            <>
              <div
                data-testid="public-chat-messages"
                className="min-h-[240px] max-h-[360px] overflow-y-auto p-6 space-y-3 bg-[#0C0C0F]"
              >
                {!thread || thread.messages.length === 0 ? (
                  <div className="flex h-[180px] flex-col items-center justify-center text-center">
                    <p className="text-sm font-medium text-zinc-300">
                      {t.chatEmptyTitle}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">
                      {t.chatEmptySub}
                    </p>
                  </div>
                ) : (
                  thread.messages.map((msg) => {
                    const isClient = msg.sender === 'client';
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${
                          isClient ? 'items-end' : 'items-start'
                        }`}
                      >
                        <div
                          className={`max-w-[80%] rounded-xl px-4 py-2.5 text-sm ${
                            isClient
                              ? 'bg-amber-500 text-zinc-950 font-medium'
                              : 'border border-zinc-800 bg-[#141418] text-zinc-100'
                          }`}
                        >
                          <div className="mb-0.5 text-[11px] opacity-75">
                            {isClient ? currentUser.displayName : 'Studio Owner'}
                          </div>
                          <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                        </div>
                        <span className="mt-1 font-mono text-[10px] text-zinc-500">
                          {new Date(msg.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              <form onSubmit={handleSend} className="border-t border-zinc-800 p-5 space-y-3">
                {errorMsg ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200"
                  >
                    {errorMsg}
                  </div>
                ) : null}

                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <label htmlFor="chat-message-input" className="sr-only">
                    Message to Owner
                  </label>
                  <input
                    id="chat-message-input"
                    type="text"
                    value={messageInput}
                    onChange={(e) => setMessageInput(e.target.value)}
                    placeholder="Write a message anytime 24/7 to the studio owner..."
                    className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isSending}
                    className="flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-5 py-3 text-sm font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    <Send className="h-4 w-4" />
                    <span>{isSending ? '...' : t.chatSendBtn}</span>
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
