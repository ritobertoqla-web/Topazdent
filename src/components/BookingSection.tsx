import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, Crown, LogIn } from 'lucide-react';
import type { UserProfilePublic, VideoBooking } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';

interface BookingSectionProps {
  t: TranslationBundle;
  currentUser: UserProfilePublic | null;
  userToken: string;
  onOpenAccount: () => void;
  onBooked: () => void;
}

export function BookingSection({
  t,
  currentUser,
  userToken,
  onOpenAccount,
  onBooked,
}: BookingSectionProps) {
  const [videoTitle, setVideoTitle] = useState('');
  const [resolutionNote, setResolutionNote] = useState('8K UHD');
  const [sharpenPercent, setSharpenPercent] = useState(65);
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [createdBooking, setCreatedBooking] = useState<VideoBooking | null>(
    null,
  );
  const [myBookings, setMyBookings] = useState<VideoBooking[]>([]);

  const fetchMyBookings = useCallback(async () => {
    if (!userToken) {
      setMyBookings([]);
      return;
    }
    try {
      const res = await fetch('/api/my/bookings', {
        headers: { Authorization: `Bearer ${userToken}` },
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = await res.json();
      setMyBookings(data.bookings || []);
    } catch {
      // Silent retry
    }
  }, [userToken]);

  useEffect(() => {
    void fetchMyBookings();
    if (!userToken) return;
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchMyBookings();
      }
    }, 12_000);
    return () => window.clearInterval(poll);
  }, [fetchMyBookings, userToken]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');

    if (!currentUser || !userToken) {
      onOpenAccount();
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({
          videoTitle: videoTitle.trim(),
          resolutionNote,
          sharpenPercent,
          notes: notes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not create reservation.');
      }
      setCreatedBooking(data.booking);
      setVideoTitle('');
      setNotes('');
      await fetchMyBookings();
      onBooked();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Reservation failed.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section id="reserve-video" className="border-b border-zinc-800/80 bg-[#09090B]">
      <div className="mx-auto max-w-6xl px-6 py-16">
        <div className="mb-8 flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div className="max-w-2xl space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-400">
              <CalendarClock className="h-4 w-4" />
              <span>{t.reserveBadge}</span>
            </div>
            <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
              {t.reserveTitle}
            </h2>
            <p className="text-sm leading-relaxed text-zinc-400">
              {t.reserveSubtitle}
            </p>
          </div>
        </div>

        {!currentUser || !userToken ? (
          <div className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-zinc-800 bg-[#111114] p-8 md:flex-row md:items-center">
            <div className="space-y-2 max-w-xl">
              <h3 className="font-display text-lg font-bold text-zinc-100">
                {t.signInToContinueTitle}
              </h3>
              <p className="text-sm text-zinc-400">
                {t.signInToContinueSub}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAccount}
              className="flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-3 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="h-4 w-4" />
              <span>{t.signInNowBtn}</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="lg:col-span-7">
              {createdBooking ? (
                <div
                  data-testid="booking-receipt"
                  className="rounded-2xl border border-emerald-500/30 bg-[#111114] p-7 space-y-4"
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-emerald-400">
                    <CheckCircle2 className="h-5 w-5" />
                    <span>{t.reserveSuccessTitle}</span>
                  </div>
                  <p className="text-xs text-zinc-400">
                    Your booking (<span className="text-zinc-200 font-medium">{createdBooking.videoTitle}</span>) is saved directly to your account. The specialist reviews and replies between 18:00 and 20:00.
                  </p>
                  <button
                    type="button"
                    onClick={() => setCreatedBooking(null)}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                  >
                    Make Another Reservation
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={handleSubmit}
                  className="rounded-2xl border border-zinc-800 bg-[#111114] p-6 space-y-4"
                >
                  <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-xs">
                    <div className="h-8 w-8 shrink-0 overflow-hidden rounded-full border border-zinc-700 bg-zinc-900">
                      {currentUser.avatarUrl ? (
                        <img
                          src={currentUser.avatarUrl}
                          alt={currentUser.displayName}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center font-bold text-amber-400">
                          {currentUser.displayName.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="text-zinc-400">{t.sendingAsLabel}: </span>
                      <span className="font-semibold text-zinc-100">
                        {currentUser.displayName}
                      </span>{' '}
                      <span className="text-zinc-500">(@{currentUser.username})</span>
                    </div>
                    {currentUser.isVip ? (
                      <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                        <Crown className="h-3 w-3" />
                        <span>VIP</span>
                      </span>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="booking-title-input"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Video Subject / Clip Name
                    </label>
                    <input
                      id="booking-title-input"
                      type="text"
                      value={videoTitle}
                      onChange={(e) => setVideoTitle(e.target.value)}
                      placeholder="e.g. Match highlights 8K clip"
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="booking-res-select"
                        className="block text-xs font-medium text-zinc-300"
                      >
                        Source / Target Resolution
                      </label>
                      <select
                        id="booking-res-select"
                        value={resolutionNote}
                        onChange={(e) => setResolutionNote(e.target.value)}
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                      >
                        <option value="8K UHD">8K UHD (7680×4320)</option>
                        <option value="4K UHD">4K UHD (3840×2160)</option>
                        <option value="1080p FHD">1080p FHD</option>
                        <option value="RAW / ProRes">RAW / ProRes</option>
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <label
                          htmlFor="booking-sharpen-range"
                          className="font-medium text-zinc-300"
                        >
                          Sharpen %
                        </label>
                        <span className="font-mono font-semibold tabular-nums text-amber-400">
                          {sharpenPercent}%
                        </span>
                      </div>
                      <input
                        id="booking-sharpen-range"
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={sharpenPercent}
                        onChange={(e) => setSharpenPercent(Number(e.target.value))}
                        className="mt-2 h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="booking-notes-input"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      {t.submitNotesLabel}
                    </label>
                    <textarea
                      id="booking-notes-input"
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Details for the 18:00 — 20:00 specialist review..."
                      className="w-full resize-none rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
                    />
                  </div>

                  {errorMsg ? (
                    <div
                      role="alert"
                      className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
                    >
                      {errorMsg}
                    </div>
                  ) : null}

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full rounded-lg bg-amber-500 px-5 py-3 text-sm font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {isSubmitting ? 'Saving...' : t.reserveButton}
                  </button>
                </form>
              )}
            </div>

            <div className="space-y-4 rounded-2xl border border-zinc-800 bg-[#111114] p-6 lg:col-span-5">
              <h3 className="font-display text-base font-bold text-zinc-100">
                {t.myReservationsTitle}
              </h3>

              {myBookings.length === 0 ? (
                <div className="rounded-xl border border-zinc-800/80 bg-zinc-950 p-5 text-xs leading-relaxed text-zinc-400">
                  {t.myReservationsEmpty}
                </div>
              ) : (
                <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
                  {myBookings.map((bk) => (
                    <div
                      key={bk.id}
                      className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-zinc-100 truncate">
                          {bk.videoTitle}
                        </span>
                        <span className="font-mono uppercase text-amber-400 shrink-0">
                          {bk.status}
                        </span>
                      </div>
                      <div className="text-zinc-400">
                        {bk.resolutionNote} · Sharpen {bk.sharpenPercent}% ·{' '}
                        {new Date(bk.createdAt).toLocaleDateString()}
                      </div>
                      {bk.adminReply ? (
                        <div className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-200">
                          Owner Reply: {bk.adminReply}
                        </div>
                      ) : (
                        <div className="text-zinc-500">
                          Queued for specialist reply between 18:00 and 20:00.
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
