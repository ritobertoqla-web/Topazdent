import { useState } from 'react';
import { CheckCircle2, MessageSquarePlus, Send, Star } from 'lucide-react';
import type { TranslationBundle } from '../utils/i18n';

interface FeedbackSectionProps {
  t: TranslationBundle;
  defaultAuthorName?: string;
}

const FEEDBACK_CATEGORIES = ['Quality & Clarity', 'HDR & Colors', 'Reels & Speed', 'Suggestion'];

export function FeedbackSection({ t, defaultAuthorName = '' }: FeedbackSectionProps) {
  const [rating, setRating] = useState(5);
  const [category, setCategory] = useState(FEEDBACK_CATEGORIES[0]);
  const [authorName, setAuthorName] = useState(defaultAuthorName);
  const [comment, setComment] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sentOk, setSentOk] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    setSentOk(false);
    if (comment.trim().length < 2) {
      setErrorMsg('Please write at least 2 characters before submitting.');
      return;
    }
    setIsSending(true);
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rating,
          category,
          authorName: authorName.trim() || 'Visitor',
          comment: comment.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not submit feedback.');
      }
      setSentOk(true);
      setComment('');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to send feedback.',
      );
    } finally {
      setIsSending(false);
    }
  }

  return (
    <section
      id="feedback"
      data-testid="feedback-section"
      className="border-b border-zinc-800/80 bg-[#09090B]"
    >
      <div className="mx-auto max-w-6xl px-6 py-14">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-5">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-400">
              <MessageSquarePlus className="h-4 w-4 shrink-0" />
              <span>Direct Owner Feedback · Zero Login</span>
            </div>
            <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
              {t.feedbackTitle}
            </h2>
            <p className="text-sm leading-relaxed text-zinc-400">
              {t.feedbackSubtitle}
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="space-y-4 rounded-2xl border border-zinc-800 bg-[#111114] p-6 lg:col-span-7"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-zinc-200">
                  {t.feedbackRatingLabel}
                </div>
                <div className="flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      data-testid={`feedback-star-${star}`}
                      aria-label={`Rate ${star} stars`}
                      onClick={() => setRating(star)}
                      className="rounded-md p-1 transition-colors hover:bg-zinc-900 cursor-pointer"
                    >
                      <Star
                        className={`h-5 w-5 ${
                          star <= rating
                            ? 'fill-amber-400 text-amber-400'
                            : 'text-zinc-600'
                        }`}
                      />
                    </button>
                  ))}
                  <span className="ms-2 font-mono text-xs font-semibold tabular-nums text-amber-300">
                    {rating}/5
                  </span>
                </div>
              </div>

              <div className="min-w-[180px] space-y-1.5">
                <label
                  htmlFor="feedback-category"
                  className="block text-xs font-semibold text-zinc-200"
                >
                  {t.feedbackCategoryLabel}
                </label>
                <select
                  id="feedback-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                >
                  {FEEDBACK_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="feedback-author-name"
                className="block text-xs font-medium text-zinc-300"
              >
                {t.feedbackNameLabel}
              </label>
              <input
                id="feedback-author-name"
                type="text"
                maxLength={60}
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                placeholder={t.feedbackNameLabel}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="feedback-comment"
                className="block text-xs font-medium text-zinc-300"
              >
                {t.feedbackCommentLabel}
              </label>
              <textarea
                id="feedback-comment"
                data-testid="feedback-comment-input"
                rows={3}
                maxLength={1000}
                required
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder={t.feedbackCommentPlaceholder}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 p-3 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
              />
            </div>

            {errorMsg ? (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200"
              >
                {errorMsg}
              </div>
            ) : null}

            {sentOk ? (
              <div
                data-testid="feedback-success-banner"
                className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-medium text-emerald-300"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{t.feedbackThanks}</span>
              </div>
            ) : null}

            <div className="flex justify-end">
              <button
                type="submit"
                data-testid="feedback-submit-btn"
                disabled={isSending}
                className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{t.feedbackSubmitBtn}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
