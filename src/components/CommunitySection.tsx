import { Crown, Trophy, Users } from 'lucide-react';
import type { UserProfilePublic } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';

interface CommunitySectionProps {
  t: TranslationBundle;
  vips: UserProfilePublic[];
  leaderboard: UserProfilePublic[];
  onOpenPublicChat?: () => void;
}

export function CommunitySection({
  t,
  vips,
  leaderboard,
  onOpenPublicChat,
}: CommunitySectionProps) {
  return (
    <section id="community" className="border-b border-zinc-800/80 bg-[#09090B]">
      <div className="mx-auto max-w-6xl px-6 py-16 space-y-14">
        {/* VIP Members Showcase (Selected by Admin) */}
        <div className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                <Crown className="h-4 w-4" />
                <span>{t.vipBadgeLabel}</span>
              </div>
              <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
                {t.vipTitle}
              </h2>
              <p className="text-sm text-zinc-400">{t.vipSubtitle}</p>
            </div>

            {onOpenPublicChat ? (
              <button
                type="button"
                onClick={onOpenPublicChat}
                className="flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Users className="h-4 w-4" />
                <span>{t.navPublicChat}</span>
              </button>
            ) : null}
          </div>

          {vips.length === 0 ? (
            <div
              data-testid="public-vip-empty"
              className="rounded-2xl border border-zinc-800 bg-[#111114] p-8 text-center text-sm text-zinc-400"
            >
              {t.vipEmpty}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {vips.map((member) => (
                <div
                  key={member.id}
                  className="flex items-center gap-4 rounded-2xl border border-amber-500/30 bg-[#111114] p-5"
                >
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-full border border-amber-400/50 bg-zinc-900">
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
                    <div className="flex items-center gap-2">
                      <span className="truncate font-display text-base font-bold text-zinc-100">
                        {member.displayName}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300 shrink-0">
                        <Crown className="h-3 w-3" />
                        <span>VIP</span>
                      </span>
                    </div>
                    <div className="text-xs text-zinc-400 truncate">
                      @{member.username} · {member.country}
                    </div>
                    <div className="font-mono text-[11px] tabular-nums text-zinc-500">
                      {member.videosSubmitted} videos · {member.bookingsCount}{' '}
                      bookings
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Public Usage Leaderboard */}
        <div className="space-y-6">
          <div className="max-w-2xl space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
              <Trophy className="h-4 w-4" />
              <span>Ranking</span>
            </div>
            <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
              {t.leaderboardTitle}
            </h2>
            <p className="text-sm text-zinc-400">{t.leaderboardSubtitle}</p>
          </div>

          {leaderboard.length === 0 ? (
            <div
              data-testid="public-leaderboard-empty"
              className="rounded-2xl border border-zinc-800 bg-[#111114] p-8 text-center text-sm text-zinc-400"
            >
              {t.leaderboardEmpty}
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-[#111114]">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-zinc-800 bg-[#0D0D10] text-xs text-zinc-400">
                    <tr>
                      <th className="px-5 py-3.5 font-medium">Rank</th>
                      <th className="px-5 py-3.5 font-medium">Member</th>
                      <th className="px-5 py-3.5 font-medium">Location</th>
                      <th className="px-5 py-3.5 text-right font-medium">
                        Videos
                      </th>
                      <th className="px-5 py-3.5 text-right font-medium">
                        Bookings
                      </th>
                      <th className="px-5 py-3.5 text-right font-medium">
                        Usage Score
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70">
                    {leaderboard.map((user, idx) => (
                      <tr
                        key={user.id}
                        className="hover:bg-zinc-900/40 transition-colors"
                      >
                        <td className="px-5 py-3.5 font-mono text-sm font-bold tabular-nums text-amber-400">
                          #{idx + 1}
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            <div className="h-8 w-8 shrink-0 overflow-hidden rounded-full border border-zinc-700 bg-zinc-900">
                              {user.avatarUrl ? (
                                <img
                                  src={user.avatarUrl}
                                  alt={user.displayName}
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-xs font-bold text-amber-400">
                                  {user.displayName.slice(0, 1).toUpperCase()}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-zinc-100">
                                {user.displayName}
                              </span>
                              {user.isVip ? (
                                <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                  <Crown className="h-3 w-3" />
                                  <span>VIP</span>
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-xs text-zinc-400">
                          {user.country}
                        </td>
                        <td className="px-5 py-3.5 text-right font-mono tabular-nums text-zinc-300">
                          {user.videosSubmitted}
                        </td>
                        <td className="px-5 py-3.5 text-right font-mono tabular-nums text-zinc-300">
                          {user.bookingsCount}
                        </td>
                        <td className="px-5 py-3.5 text-right font-mono font-bold tabular-nums text-amber-400">
                          {user.usageScore}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
