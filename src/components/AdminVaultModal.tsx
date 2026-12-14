import { useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Download,
  Lock,
  LogOut,
  MessageSquare,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Star,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  BookingStatus,
  ChatThread,
  EnhancementJob,
  IntakeMode,
  IntakeWindowStatus,
  UserFeedbackItem,
  UserProfilePublic,
  VideoBooking,
} from '../types/studio';
import {
  buildShareableAppUrl,
  evaluateTrackingVisibility,
  formatBytes,
} from '../utils/studioRules';
import { copyTextReliable } from '../utils/shareApp';
import { downloadFileViaBlob } from '../utils/fileDownload';
import { probeVideoMetadata, uploadFileInChunks } from '../utils/videoUpload';

interface AdminVaultModalProps {
  isOpen: boolean;
  onClose: () => void;
  onIntakeChanged: () => void;
  onCommunityChanged?: () => void;
}

type VaultTab = 'queue' | 'bookings' | 'members' | 'chat' | 'feedback';

export function AdminVaultModal({
  isOpen,
  onClose,
  onIntakeChanged,
  onCommunityChanged,
}: AdminVaultModalProps) {
  const [token, setToken] = useState<string>('');
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [activeTab, setActiveTab] = useState<VaultTab>('queue');
  const [jobs, setJobs] = useState<EnhancementJob[]>([]);
  const [bookings, setBookings] = useState<VideoBooking[]>([]);
  const [members, setMembers] = useState<UserProfilePublic[]>([]);
  const [chats, setChats] = useState<ChatThread[]>([]);
  const [feedbackList, setFeedbackList] = useState<UserFeedbackItem[]>([]);
  const [selectedChatId, setSelectedChatId] = useState<string>('');
  const [replyText, setReplyText] = useState('');
  const [isSendingReply, setIsSendingReply] = useState(false);

  const [bookingReplies, setBookingReplies] = useState<Record<string, string>>({});
  const [bookingStatuses, setBookingStatuses] = useState<
    Record<string, BookingStatus>
  >({});

  const [intakeMode, setIntakeMode] = useState<IntakeMode>('auto');
  const [intakeStatus, setIntakeStatus] = useState<IntakeWindowStatus | null>(
    null,
  );
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [actionError, setActionError] = useState('');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [uploadingJobId, setUploadingJobId] = useState<string | null>(null);
  const [autoEnhancingId, setAutoEnhancingId] = useState<string | null>(null);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [adminNotesMap, setAdminNotesMap] = useState<Record<string, string>>({});
  const enhancedInputRef = useRef<HTMLInputElement | null>(null);
  const [targetJobForUpload, setTargetJobForUpload] =
    useState<EnhancementJob | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [publicAdminUrl, setPublicAdminUrl] = useState('');
  const [copiedAdminLink, setCopiedAdminLink] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    fetch('/api/public-url', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { publicUrl?: string } | null) => {
        if (!active) return;
        const base =
          data?.publicUrl ||
          (typeof window !== 'undefined'
            ? buildShareableAppUrl(window.location.origin, '/') || window.location.origin
            : '');
        if (base) {
          setPublicAdminUrl(`${base.replace(/\/+$/, '')}/#vault`);
        }
      })
      .catch(() => {
        if (active && typeof window !== 'undefined') {
          const base =
            buildShareableAppUrl(window.location.origin, '/') || window.location.origin;
          setPublicAdminUrl(`${base.replace(/\/+$/, '')}/#vault`);
        }
      });
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isOpen]);

  async function handleCopyAdminLink() {
    const targetUrl =
      publicAdminUrl ||
      (typeof window !== 'undefined'
        ? `${(buildShareableAppUrl(window.location.origin, '/') || window.location.origin).replace(/\/+$/, '')}/#vault`
        : '');
    if (!targetUrl) return;
    const ok = await copyTextReliable(targetUrl);
    if (ok) {
      setCopiedAdminLink(true);
      window.setTimeout(() => setCopiedAdminLink(false), 2200);
    }
  }

  async function fetchAdminData(activeToken: string, silent = false) {
    if (!silent) setIsLoadingData(true);
    if (!silent) setActionError('');
    try {
      const [res, fbRes] = await Promise.all([
        fetch('/api/admin/jobs', {
          headers: { Authorization: `Bearer ${activeToken}` },
          cache: 'no-store',
        }),
        fetch('/api/admin/feedback', {
          headers: { Authorization: `Bearer ${activeToken}` },
          cache: 'no-store',
        }),
      ]);
      if (res.status === 401) {
        setToken('');
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load workspace data.');
      if (fbRes.ok) {
        const fbData = await fbRes.json();
        setFeedbackList(Array.isArray(fbData.feedback) ? fbData.feedback : []);
      }
      setJobs(data.jobs || []);
      setBookings(data.bookings || []);
      setMembers(data.users || []);
      const fetchedChats: ChatThread[] = data.chats || [];
      setChats(fetchedChats);
      setSelectedChatId((prev) => {
        if (prev && fetchedChats.some((c) => c.id === prev)) return prev;
        return fetchedChats[0]?.id || '';
      });
      setIntakeMode(data.settings?.intakeMode || 'auto');
      setIntakeStatus(data.intake || null);
      setNowMs(Date.now());
    } catch (err) {
      if (!silent) {
        setActionError(
          err instanceof Error ? err.message : 'Failed to load admin data.',
        );
      }
    } finally {
      if (!silent) setIsLoadingData(false);
    }
  }

  useEffect(() => {
    if (isOpen && token) {
      void fetchAdminData(token);
      const poll = window.setInterval(() => {
        void fetchAdminData(token, true);
      }, 3000);
      return () => window.clearInterval(poll);
    }
  }, [isOpen, token]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    setIsLoggingIn(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Incorrect admin passcode.');
      }
      setToken(data.token);
      setPasscode('');
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Authentication failed.',
      );
    } finally {
      setIsLoggingIn(false);
    }
  }

  async function handleModeChange(nextMode: IntakeMode) {
    if (!token) return;
    setActionError('');
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ intakeMode: nextMode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update schedule.');
      setIntakeMode(data.settings.intakeMode);
      setIntakeStatus(data.intake);
      onIntakeChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save.');
    }
  }

  async function handleSyncStudioClock() {
    if (!token) return;
    setActionError('');
    try {
      const studioUtcOffsetMinutes = -new Date().getTimezoneOffset();
      const res = await fetch('/api/admin/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ studioUtcOffsetMinutes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to sync studio clock.');
      setIntakeMode(data.settings.intakeMode);
      setIntakeStatus(data.intake);
      onIntakeChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Clock sync failed.');
    }
  }

  async function handleDownloadOriginal(job: EnhancementJob) {
    if (!token) return;
    setDownloadingId(job.id);
    setActionError('');
    try {
      const tokenRes = await fetch(
        `/api/admin/jobs/${encodeURIComponent(job.id)}/download-token`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        },
      );
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenData.dlToken) {
        throw new Error(
          tokenData.error || 'Failed to authorize original video download.',
        );
      }

      await downloadFileViaBlob({
        url: `/api/admin/jobs/${encodeURIComponent(job.id)}/original?dlToken=${encodeURIComponent(tokenData.dlToken)}`,
        fileName: job.originalFile.fileName,
        authToken: token,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleAutoEnhanceJob(job: EnhancementJob) {
    if (!token || autoEnhancingId) return;
    setAutoEnhancingId(job.id);
    setActionError('');
    try {
      const res = await fetch(
        `/api/admin/jobs/${encodeURIComponent(job.id)}/auto-enhance`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            target: 'native_master',
            adminNotes: (adminNotesMap[job.id] || '').trim(),
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Auto-mastering failed.');
      }
      await fetchAdminData(token);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Auto-mastering failed.');
    } finally {
      setAutoEnhancingId(null);
    }
  }

  function triggerEnhancedUpload(job: EnhancementJob) {
    setTargetJobForUpload(job);
    if (enhancedInputRef.current) {
      enhancedInputRef.current.value = '';
      enhancedInputRef.current.click();
    }
  }

  async function handleEnhancedFileChosen(file: File | undefined) {
    if (!file || !targetJobForUpload || !token) return;
    const job = targetJobForUpload;
    setUploadingJobId(job.id);
    setUploadPercent(0);
    setActionError('');

    try {
      const meta = await probeVideoMetadata(file);
      const initRes = await fetch(
        `/api/admin/jobs/${encodeURIComponent(job.id)}/enhanced/init`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            fileName: file.name,
            fileSize: file.size,
            mimeType: file.type || 'video/mp4',
            width: meta.width,
            height: meta.height,
            durationSec: meta.durationSec,
            adminNotes: (adminNotesMap[job.id] || '').trim(),
          }),
        },
      );

      const initData = await initRes.json();
      if (!initRes.ok) {
        throw new Error(initData.error || 'Failed to start enhanced upload.');
      }

      await uploadFileInChunks({
        sessionId: initData.sessionId,
        file,
        authToken: token,
        onProgress: (pct) => setUploadPercent(pct),
      });

      const completeRes = await fetch(
        `/api/admin/jobs/${encodeURIComponent(job.id)}/enhanced/complete`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ sessionId: initData.sessionId }),
        },
      );
      const completeData = await completeRes.json();
      if (!completeRes.ok) {
        throw new Error(completeData.error || 'Failed to save enhanced video.');
      }

      await fetchAdminData(token);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Enhanced upload failed.',
      );
    } finally {
      setUploadingJobId(null);
      setTargetJobForUpload(null);
    }
  }

  async function handleDeleteJob(job: EnhancementJob) {
    if (!token) return;
    setActionError('');
    try {
      const res = await fetch(
        `/api/admin/jobs/${encodeURIComponent(job.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (!res.ok) throw new Error('Failed to delete request.');
      await fetchAdminData(token);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  async function handleSelectChat(thread: ChatThread) {
    setSelectedChatId(thread.id);
    if (thread.unreadByOwner > 0 && token) {
      await fetch(`/api/admin/chats/${encodeURIComponent(thread.id)}/read`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
      void fetchAdminData(token, true);
    }
  }

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !selectedChatId || !replyText.trim()) return;
    setIsSendingReply(true);
    setActionError('');
    try {
      const res = await fetch(
        `/api/admin/chats/${encodeURIComponent(selectedChatId)}/reply`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ text: replyText.trim() }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send reply.');
      setReplyText('');
      await fetchAdminData(token, true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Reply failed.');
    } finally {
      setIsSendingReply(false);
    }
  }

  async function handleDeleteChat(threadId: string) {
    if (!token) return;
    await fetch(`/api/admin/chats/${encodeURIComponent(threadId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
    await fetchAdminData(token, true);
  }

  async function handleSaveBooking(booking: VideoBooking) {
    if (!token) return;
    setActionError('');
    try {
      const nextStatus = bookingStatuses[booking.id] ?? booking.status;
      const nextReply = bookingReplies[booking.id] ?? booking.adminReply ?? '';
      const res = await fetch(
        `/api/admin/bookings/${encodeURIComponent(booking.id)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            status: nextStatus,
            adminReply: nextReply,
          }),
        },
      );
      if (!res.ok) throw new Error('Failed to update reservation.');
      await fetchAdminData(token, true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Update failed.');
    }
  }

  async function handleDeleteBooking(bookingId: string) {
    if (!token) return;
    setActionError('');
    try {
      const res = await fetch(
        `/api/admin/bookings/${encodeURIComponent(bookingId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (!res.ok) throw new Error('Failed to delete reservation.');
      await fetchAdminData(token, true);
      onCommunityChanged?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  async function handleToggleVip(member: UserProfilePublic) {
    if (!token) return;
    setActionError('');
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(member.id)}/vip`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ isVip: !member.isVip }),
        },
      );
      if (!res.ok) throw new Error('Failed to update VIP badge.');
      await fetchAdminData(token, true);
      onCommunityChanged?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'VIP update failed.');
    }
  }

  async function handleDeleteMember(memberId: string) {
    if (!token) return;
    setActionError('');
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(memberId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (!res.ok) throw new Error('Failed to remove member.');
      await fetchAdminData(token, true);
      onCommunityChanged?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  async function handleDeleteFeedback(feedbackId: string) {
    if (!token) return;
    setActionError('');
    try {
      const res = await fetch(
        `/api/admin/feedback/${encodeURIComponent(feedbackId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (!res.ok) throw new Error('Failed to remove feedback.');
      setFeedbackList((prev) => prev.filter((item) => item.id !== feedbackId));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  if (!isOpen) return null;

  const totalUnreadChats = chats.reduce((sum, c) => sum + (c.unreadByOwner || 0), 0);
  const activeChat = chats.find((c) => c.id === selectedChatId) || null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Secret Admin Security Vault"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <input
        ref={enhancedInputRef}
        type="file"
        accept="video/*,.mkv,.mov,.mxf,.avi,.webm,.mp4,.ts,.prores,.r3d,.braw,.hevc"
        onChange={(e) => void handleEnhancedFileChosen(e.target.files?.[0])}
        className="sr-only"
      />

      {!token ? (
        <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#111114] p-7 shadow-2xl">
          <div className="flex items-center justify-between border-b border-zinc-800 pb-4">
            <div className="flex items-center gap-2.5">
              <Lock className="h-5 w-5 text-amber-400" />
              <h2 className="font-display text-lg font-bold text-zinc-100">
                Secret Admin Security Vault
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Admin Vault"
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleLogin} className="mt-6 space-y-5">
            <div className="space-y-2">
              <label
                htmlFor="admin-passcode-input"
                className="block text-xs font-semibold text-zinc-300"
              >
                Admin Passcode
              </label>
              <input
                id="admin-passcode-input"
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter admin passcode"
                autoFocus
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-3 font-mono text-base tracking-widest text-amber-400 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
                required
              />
            </div>

            {authError ? (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
              >
                {authError}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={isLoggingIn}
              className="w-full rounded-lg bg-amber-500 px-5 py-3 text-sm font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer disabled:opacity-60"
            >
              {isLoggingIn ? 'Verifying...' : 'Unlock Admin Vault'}
            </button>

            {publicAdminUrl ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/90 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-amber-300">
                    رابط الإدارة العام المباشر
                  </span>
                  <button
                    type="button"
                    data-testid="copy-public-admin-link"
                    onClick={() => void handleCopyAdminLink()}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                  >
                    {copiedAdminLink ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" />
                        <span>تم النسخ</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>نسخ الرابط</span>
                      </>
                    )}
                  </button>
                </div>
                <div
                  dir="ltr"
                  className="truncate rounded bg-zinc-900 px-2.5 py-1.5 font-mono text-[11px] text-zinc-400 select-all"
                >
                  {publicAdminUrl}
                </div>
              </div>
            ) : null}
          </form>
        </div>
      ) : (
        <div className="flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-[#09090B] shadow-2xl">
          {/* Admin Header */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 bg-[#111114] px-6 py-4">
            <div className="space-y-0.5">
              <h2 className="font-display text-lg font-bold text-zinc-50">
                Specialist Admin Workspace
              </h2>
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span className="font-mono tabular-nums">
                  Requests: {jobs.length}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Pending: {jobs.filter((j) => j.status !== 'completed').length}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Intake:{' '}
                  {intakeStatus?.isOpen ? 'Open Now' : 'Closed (18:00 — 20:00)'}
                </span>
                {publicAdminUrl ? (
                  <button
                    type="button"
                    onClick={() => void handleCopyAdminLink()}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] text-amber-300 hover:border-amber-500/50 cursor-pointer"
                  >
                    {copiedAdminLink ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedAdminLink ? 'Copied Admin Link' : 'Copy Admin Link'}</span>
                  </button>
                ) : null}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-zinc-900 p-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('queue')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'queue'
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  Video Queue ({jobs.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('bookings')}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'bookings'
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  <CalendarClock className="h-3.5 w-3.5" />
                  <span>Bookings ({bookings.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('members')}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'members'
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>Members &amp; VIP ({members.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('chat')}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'chat'
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>
                    Client Chat ({chats.length}
                    {totalUnreadChats > 0 ? ` · ${totalUnreadChats} new` : ''})
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="admin-tab-feedback"
                  onClick={() => setActiveTab('feedback')}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'feedback'
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  <Star className="h-3.5 w-3.5" />
                  <span>Feedback ({feedbackList.length})</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => void fetchAdminData(token)}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => setToken('')}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Lock</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Admin Workspace"
                className="rounded-lg border border-zinc-700 p-2 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Intake Window Control Strip */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 bg-[#0D0D10] px-6 py-3.5">
            <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-300">
              <span>
                Global Submission Window (default: daily 18:00 — 20:00)
              </span>
              <button
                type="button"
                onClick={() => void handleSyncStudioClock()}
                className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 font-medium text-amber-300 hover:border-amber-500/60 hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                Match Studio Clock to My Time
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-zinc-900 p-1">
              <button
                type="button"
                onClick={() => void handleModeChange('auto')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  intakeMode === 'auto'
                    ? 'bg-amber-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Auto Schedule (18:00–20:00)
              </button>
              <button
                type="button"
                onClick={() => void handleModeChange('open')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  intakeMode === 'open'
                    ? 'bg-emerald-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Open Worldwide Now
              </button>
              <button
                type="button"
                onClick={() => void handleModeChange('closed')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  intakeMode === 'closed'
                    ? 'bg-rose-500 text-white'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Pause Intake
              </button>
            </div>
          </div>

          {actionError ? (
            <div
              role="alert"
              className="mx-6 mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200"
            >
              {actionError}
            </div>
          ) : null}

          {activeTab === 'queue' ? (
            <div className="flex-1 overflow-y-auto p-6">
              {isLoadingData && jobs.length === 0 ? (
                <div className="py-12 text-center text-sm text-zinc-400">
                  Loading incoming video queue...
                </div>
              ) : jobs.length === 0 ? (
                <div
                  data-testid="admin-empty-queue"
                  className="rounded-xl border border-zinc-800 bg-[#111114] p-12 text-center space-y-2"
                >
                  <p className="text-sm font-medium text-zinc-200">
                    No video requests yet.
                  </p>
                  <p className="text-xs text-zinc-400">
                    When someone submits a video from anywhere in the world, it
                    will appear here automatically with their Sharpen request.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {jobs.map((job) => {
                    const vis = evaluateTrackingVisibility(
                      {
                        submittedAt: job.submittedAt,
                        status: job.status,
                        hasEnhancedFile: Boolean(job.enhancedFile),
                      },
                      nowMs,
                    );

                    const senderDisplay =
                      job.senderProfile?.displayName || job.senderName;
                    const senderUser =
                      job.senderProfile?.username || job.senderUsername;
                    const senderCountry =
                      job.senderProfile?.country || job.country;
                    const senderAvatar = job.senderProfile?.avatarUrl;
                    const senderIsVip = Boolean(job.senderProfile?.isVip);

                    return (
                      <div
                        key={job.id}
                        className="rounded-xl border border-zinc-800 bg-[#111114] p-5"
                      >
                        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                          <div className="space-y-2.5">
                            <div className="flex flex-wrap items-center gap-3">
                              <div className="h-10 w-10 shrink-0 overflow-hidden rounded-full border border-zinc-700 bg-zinc-900">
                                {senderAvatar ? (
                                  <img
                                    src={senderAvatar}
                                    alt={senderDisplay}
                                    referrerPolicy="no-referrer"
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center font-display text-sm font-bold text-amber-400">
                                    {senderDisplay.slice(0, 1).toUpperCase()}
                                  </div>
                                )}
                              </div>

                              <div className="space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="font-display text-sm font-bold text-zinc-100">
                                    {senderDisplay}
                                  </span>
                                  {senderUser ? (
                                    <span className="font-mono text-amber-400">
                                      @{senderUser}
                                    </span>
                                  ) : null}
                                  {senderIsVip ? (
                                    <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                      <Crown className="h-3 w-3" />
                                      <span>VIP</span>
                                    </span>
                                  ) : null}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                                  <span>{senderCountry}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {new Date(job.submittedAt).toLocaleString()}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="text-sm font-medium text-zinc-200">
                              Source File: {job.originalFile.fileName}{' '}
                              <span className="font-mono text-xs text-zinc-400">
                                ({job.originalFile.qualityLabel} ·{' '}
                                {formatBytes(job.originalFile.sizeBytes)})
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-amber-300">
                              <SlidersHorizontal className="h-3.5 w-3.5" />
                              <span className="font-mono tabular-nums">
                                Requested Sharpen:{' '}
                                {job.sharpenEnabled
                                  ? `${job.sharpenPercent}%`
                                  : 'Off (0%)'}
                              </span>
                            </div>

                            {job.clientNotes ? (
                              <div className="text-xs text-zinc-400">
                                Client Notes: {job.clientNotes}
                              </div>
                            ) : null}

                            <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                              {job.status === 'completed' ? (
                                <span className="flex items-center gap-1.5 text-emerald-400">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  <span>
                                    Delivered to @{senderUser || senderDisplay} ({job.enhancedFile?.qualityLabel} · {job.enhancedFile?.fileName})
                                  </span>
                                </span>
                              ) : (
                                <span className="flex items-center gap-1.5 text-amber-300">
                                  <Clock className="h-3.5 w-3.5" />
                                  <span>Waiting for enhanced upload</span>
                                </span>
                              )}

                              <span aria-hidden="true" className="text-zinc-600">
                                |
                              </span>

                              <span className="font-mono tabular-nums text-zinc-400">
                                {vis.isWaitPeriodComplete
                                  ? '10-min client lock elapsed'
                                  : `Client unlock in: ${vis.formattedCountdown}`}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-col gap-2.5 sm:min-w-[330px]">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleDownloadOriginal(job)}
                                disabled={downloadingId === job.id}
                                className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-100 hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                <Download className="h-3.5 w-3.5 text-amber-400" />
                                <span>
                                  {downloadingId === job.id
                                    ? 'Downloading...'
                                    : 'Download Original'}
                                </span>
                              </button>

                              <button
                                type="button"
                                data-testid={`admin-auto-master-${job.id}`}
                                onClick={() => void handleAutoEnhanceJob(job)}
                                disabled={autoEnhancingId === job.id || uploadingJobId === job.id}
                                className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>
                                  {autoEnhancingId === job.id
                                    ? 'Mastering & Delivering...'
                                    : 'Auto-Master & Deliver Now'}
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={() => triggerEnhancedUpload(job)}
                                disabled={uploadingJobId === job.id || autoEnhancingId === job.id}
                                className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                <Upload className="h-3.5 w-3.5" />
                                <span>
                                  {uploadingJobId === job.id
                                    ? `Uploading ${uploadPercent}%`
                                    : job.enhancedFile
                                      ? 'Replace Master'
                                      : 'Upload Custom Master'}
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={() => void handleDeleteJob(job)}
                                aria-label={`Delete order ${job.personCode}`}
                                className="rounded-lg border border-zinc-800 p-2 text-zinc-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>

                            <input
                              type="text"
                              value={adminNotesMap[job.id] ?? job.adminNotes ?? ''}
                              onChange={(e) =>
                                setAdminNotesMap((prev) => ({
                                  ...prev,
                                  [job.id]: e.target.value,
                                }))
                              }
                              placeholder="Specialist note for client (optional)"
                              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : activeTab === 'bookings' ? (
            <div className="flex-1 overflow-y-auto p-6">
              {bookings.length === 0 ? (
                <div
                  data-testid="admin-empty-bookings"
                  className="rounded-xl border border-zinc-800 bg-[#111114] p-12 text-center space-y-2"
                >
                  <p className="text-sm font-medium text-zinc-200">
                    No 24/7 video reservations yet.
                  </p>
                  <p className="text-xs text-zinc-400">
                    Reservations submitted outside 18:00 — 20:00 appear here for
                    you to confirm and reply to during the 18:00 — 20:00 window.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {bookings.map((booking) => {
                    const bkName = booking.senderProfile?.displayName || booking.name;
                    const bkUsername = booking.senderProfile?.username;
                    const bkCountry = booking.senderProfile?.country || booking.country;
                    const bkAvatar = booking.senderProfile?.avatarUrl;
                    const bkVip = Boolean(booking.senderProfile?.isVip);

                    return (
                    <div
                      key={booking.id}
                      className="rounded-xl border border-zinc-800 bg-[#111114] p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2.5 text-xs text-zinc-400">
                            <div className="h-7 w-7 shrink-0 overflow-hidden rounded-full border border-zinc-700 bg-zinc-900">
                              {bkAvatar ? (
                                <img
                                  src={bkAvatar}
                                  alt={bkName}
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-[11px] font-bold text-amber-400">
                                  {bkName.slice(0, 1).toUpperCase()}
                                </div>
                              )}
                            </div>
                            <span className="font-semibold text-zinc-100">
                              {bkName}
                            </span>
                            {bkUsername ? (
                              <span className="font-mono text-amber-400">
                                @{bkUsername}
                              </span>
                            ) : null}
                            {bkVip ? (
                              <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                <Crown className="h-3 w-3" />
                                <span>VIP</span>
                              </span>
                            ) : null}
                            <span aria-hidden="true">·</span>
                            <span>{bkCountry}</span>
                          </div>
                          <div className="text-sm font-medium text-zinc-100">
                            {booking.videoTitle}
                          </div>
                          <div className="font-mono text-xs text-zinc-400">
                            {booking.resolutionNote} · Sharpen{' '}
                            {booking.sharpenPercent}% ·{' '}
                            {new Date(booking.createdAt).toLocaleString()}
                          </div>
                          {booking.notes ? (
                            <div className="text-xs text-zinc-400">
                              Client Notes: {booking.notes}
                            </div>
                          ) : null}
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleDeleteBooking(booking.id)}
                          aria-label={`Delete booking ${booking.bookingCode}`}
                          className="rounded-lg border border-zinc-800 p-2 text-zinc-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="flex flex-col gap-3 border-t border-zinc-800/80 pt-4 sm:flex-row sm:items-center">
                        <select
                          aria-label={`Status for ${booking.bookingCode}`}
                          value={bookingStatuses[booking.id] ?? booking.status}
                          onChange={(e) =>
                            setBookingStatuses((prev) => ({
                              ...prev,
                              [booking.id]: e.target.value as BookingStatus,
                            }))
                          }
                          className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                        >
                          <option value="queued">Queued (Review 18:00–20:00)</option>
                          <option value="confirmed">Confirmed</option>
                          <option value="completed">Completed</option>
                        </select>
                        <input
                          type="text"
                          value={
                            bookingReplies[booking.id] ?? booking.adminReply ?? ''
                          }
                          onChange={(e) =>
                            setBookingReplies((prev) => ({
                              ...prev,
                              [booking.id]: e.target.value,
                            }))
                          }
                          placeholder="Write reply for client (delivered to their account)..."
                          className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveBooking(booking)}
                          className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Save &amp; Reply
                        </button>
                      </div>
                    </div>
                  );})}
                </div>
              )}
            </div>
          ) : activeTab === 'members' ? (
            <div className="flex-1 overflow-y-auto p-6">
              {members.length === 0 ? (
                <div
                  data-testid="admin-empty-members"
                  className="rounded-xl border border-zinc-800 bg-[#111114] p-12 text-center space-y-2"
                >
                  <p className="text-sm font-medium text-zinc-200">
                    No registered members yet.
                  </p>
                  <p className="text-xs text-zinc-400">
                    When users open accounts and upload profile photos, you can
                    view their photos here and grant VIP badges.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {members.map((member) => (
                    <div
                      key={member.id}
                      className="flex flex-col justify-between gap-4 rounded-xl border border-zinc-800 bg-[#111114] p-5"
                    >
                      <div className="flex items-center gap-4">
                        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-full border border-zinc-700 bg-zinc-900">
                          {member.avatarUrl ? (
                            <img
                              src={member.avatarUrl}
                              alt={member.displayName}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center font-display text-lg font-bold text-amber-400">
                              {member.displayName.slice(0, 1).toUpperCase()}
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-display text-base font-bold text-zinc-100">
                              {member.displayName}
                            </span>
                            {member.isVip ? (
                              <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                                <Crown className="h-3 w-3" />
                                <span>VIP</span>
                              </span>
                            ) : null}
                          </div>
                          <div className="text-xs text-zinc-400 truncate">
                            @{member.username} · {member.country}
                          </div>
                          <div className="font-mono text-[11px] tabular-nums text-zinc-400">
                            Videos: {member.videosSubmitted} · Bookings:{' '}
                            {member.bookingsCount} · Score: {member.usageScore}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-zinc-800/80 pt-3">
                        <button
                          type="button"
                          onClick={() => void handleToggleVip(member)}
                          className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                            member.isVip
                              ? 'border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
                              : 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
                          }`}
                        >
                          <Crown className="h-3.5 w-3.5" />
                          <span>
                            {member.isVip ? 'Remove VIP Badge' : 'Grant VIP Badge'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMember(member.id)}
                          aria-label={`Delete member ${member.username}`}
                          className="rounded-lg border border-zinc-800 p-2 text-zinc-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : activeTab === 'chat' ? (
            <div className="flex flex-1 overflow-hidden">
              {chats.length === 0 ? (
                <div
                  data-testid="admin-empty-chat"
                  className="flex flex-1 flex-col items-center justify-center p-12 text-center"
                >
                  <MessageSquare className="mb-3 h-8 w-8 text-zinc-600" />
                  <p className="text-sm font-medium text-zinc-200">
                    No client messages yet.
                  </p>
                  <p className="mt-1 max-w-md text-xs text-zinc-400">
                    Real conversations started by visitors in the public chat
                    section will appear here for you to reply directly.
                  </p>
                </div>
              ) : (
                <div className="grid flex-1 grid-cols-1 overflow-hidden md:grid-cols-12">
                  {/* Thread List */}
                  <div className="border-b border-zinc-800 bg-[#0D0D10] overflow-y-auto md:col-span-4 md:border-b-0 md:border-r">
                    {chats.map((thread) => {
                      const lastMsg = thread.messages[thread.messages.length - 1];
                      const selected = thread.id === selectedChatId;
                      const chatName =
                        thread.senderProfile?.displayName || thread.clientName;
                      const chatUsername = thread.senderProfile?.username;
                      return (
                        <button
                          key={thread.id}
                          type="button"
                          onClick={() => void handleSelectChat(thread)}
                          className={`w-full border-b border-zinc-800/80 px-4 py-3.5 text-left transition-colors cursor-pointer ${
                            selected ? 'bg-zinc-900' : 'hover:bg-zinc-900/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-zinc-100 truncate">
                              {chatName}
                            </span>
                            {thread.unreadByOwner > 0 ? (
                              <span className="font-mono text-[11px] font-semibold text-amber-400 shrink-0">
                                {thread.unreadByOwner} new
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 text-[11px] text-zinc-400 truncate">
                            {chatUsername ? `@${chatUsername} · ` : ''}
                            {thread.senderProfile?.country || thread.country}
                          </div>
                          {lastMsg ? (
                            <div className="mt-1.5 truncate text-xs text-zinc-500">
                              {lastMsg.sender === 'owner' ? 'You: ' : ''}
                              {lastMsg.text}
                            </div>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>

                  {/* Active Chat View */}
                  <div className="flex flex-col overflow-hidden md:col-span-8">
                    {activeChat ? (
                      <>
                        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3 bg-[#111114]">
                          <div className="flex items-center gap-3">
                            <div className="h-9 w-9 shrink-0 overflow-hidden rounded-full border border-zinc-700 bg-zinc-900">
                              {activeChat.senderProfile?.avatarUrl ? (
                                <img
                                  src={activeChat.senderProfile.avatarUrl}
                                  alt={activeChat.senderProfile.displayName}
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-xs font-bold text-amber-400">
                                  {(activeChat.senderProfile?.displayName || activeChat.clientName)
                                    .slice(0, 1)
                                    .toUpperCase()}
                                </div>
                              )}
                            </div>
                            <div>
                              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                                <span>
                                  {activeChat.senderProfile?.displayName ||
                                    activeChat.clientName}
                                </span>
                                {activeChat.senderProfile?.isVip ? (
                                  <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                    <Crown className="h-3 w-3" />
                                    <span>VIP</span>
                                  </span>
                                ) : null}
                              </div>
                              <div className="text-xs text-zinc-400">
                                {activeChat.senderProfile?.username
                                  ? `@${activeChat.senderProfile.username} · `
                                  : ''}
                                {activeChat.senderProfile?.country ||
                                  activeChat.country}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDeleteChat(activeChat.id)}
                            aria-label={`Delete chat with ${activeChat.clientName}`}
                            className="rounded-lg border border-zinc-800 p-2 text-zinc-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>

                        <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#09090B]">
                          {activeChat.messages.map((msg) => {
                            const isOwner = msg.sender === 'owner';
                            return (
                              <div
                                key={msg.id}
                                className={`flex flex-col ${
                                  isOwner ? 'items-end' : 'items-start'
                                }`}
                              >
                                <div
                                  className={`max-w-[80%] rounded-xl px-4 py-2.5 text-sm ${
                                    isOwner
                                      ? 'bg-amber-500 text-zinc-950 font-medium'
                                      : 'border border-zinc-800 bg-[#141418] text-zinc-100'
                                  }`}
                                >
                                  <div className="mb-0.5 text-[11px] opacity-75">
                                    {isOwner ? 'You (Owner)' : activeChat.clientName}
                                  </div>
                                  <p className="whitespace-pre-wrap break-words">
                                    {msg.text}
                                  </p>
                                </div>
                                <span className="mt-1 font-mono text-[10px] text-zinc-500">
                                  {new Date(msg.createdAt).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                            );
                          })}
                        </div>

                        <form
                          onSubmit={handleSendReply}
                          className="flex items-center gap-3 border-t border-zinc-800 bg-[#111114] p-4"
                        >
                          <label htmlFor="admin-reply-input" className="sr-only">
                            Reply to client
                          </label>
                          <input
                            id="admin-reply-input"
                            type="text"
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                            placeholder={`Reply to ${activeChat.clientName}...`}
                            className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={isSendingReply || !replyText.trim()}
                            className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>Send Reply</span>
                          </button>
                        </form>
                      </>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          ) : activeTab === 'feedback' ? (
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {feedbackList.length === 0 ? (
                <div
                  data-testid="admin-empty-feedback"
                  className="rounded-xl border border-zinc-800 bg-[#111114] p-12 text-center space-y-2"
                >
                  <Star className="mx-auto h-7 w-7 text-zinc-600" />
                  <p className="text-sm font-medium text-zinc-200">
                    No user ratings or feedback yet.
                  </p>
                  <p className="text-xs text-zinc-400">
                    Ratings and suggestions submitted from the studio feedback form appear privately here.
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#111114] px-5 py-3.5">
                    <div className="text-xs font-semibold text-zinc-200">
                      Private User Feedback &amp; Star Ratings ({feedbackList.length})
                    </div>
                    <div className="flex items-center gap-2 font-mono text-xs font-bold tabular-nums text-amber-300">
                      <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                      <span>
                        Avg:{' '}
                        {(
                          feedbackList.reduce((acc, f) => acc + f.rating, 0) /
                          feedbackList.length
                        ).toFixed(2)}
                        /5
                      </span>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {feedbackList.map((fb) => (
                      <div
                        key={fb.id}
                        data-testid={`admin-feedback-item-${fb.id}`}
                        className="rounded-xl border border-zinc-800 bg-[#111114] p-4 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono font-bold text-amber-300">
                              <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                              <span>{fb.rating}/5</span>
                            </span>
                            <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-zinc-200">
                              {fb.category}
                            </span>
                            <span className="font-semibold text-zinc-100">
                              {fb.authorName}
                            </span>
                            <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                              {new Date(fb.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDeleteFeedback(fb.id)}
                            aria-label={`Delete feedback from ${fb.authorName}`}
                            className="rounded-lg border border-zinc-800 p-1.5 text-zinc-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <p className="text-sm leading-relaxed text-zinc-200 whitespace-pre-wrap break-words">
                          {fb.comment}
                        </p>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
