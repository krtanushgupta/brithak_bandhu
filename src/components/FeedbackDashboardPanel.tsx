import React, { useMemo, useState } from 'react';
import { CheckCircle2, Loader2, MessageSquareHeart, Send, Star, TrendingUp } from 'lucide-react';
import { AgnesMascot, useAgnesHoverContext } from './agnes';
import { createFeedbackEntry } from '../services/firestoreService';
import { computeFeedbackAnalytics, FEEDBACK_CATEGORIES } from '../utils/feedbackAnalytics';
import { validateFeedbackSubmission } from '../utils/smartFormValidation';
import type {
  AccountRole,
  DemoPersonaId,
  FeedbackCategory,
  FeedbackEntryRecord,
  ProjectRecord,
} from '../types';

interface FeedbackDashboardPanelProps {
  uid: string;
  authorName: string;
  authorRole: AccountRole;
  authorPersona: DemoPersonaId;
  projects?: Pick<ProjectRecord, 'id' | 'name' | 'siteCode'>[];
  entries: FeedbackEntryRecord[];
  onSubmitted: () => Promise<void>;
  theme?: 'dark' | 'light';
}

export function FeedbackDashboardPanel({
  uid,
  authorName,
  authorRole,
  authorPersona,
  projects = [],
  entries,
  onSubmitted,
  theme = 'dark',
}: FeedbackDashboardPanelProps) {
  const hoverCtx = useAgnesHoverContext();
  const isLight = theme === 'light';

  const [rating, setRating] = useState<number>(5);
  const [hoveredStar, setHoveredStar] = useState<number | null>(null);
  const [category, setCategory] = useState<FeedbackCategory>('Wage Fairness');
  const [projectId, setProjectId] = useState<string>(projects[0]?.id || '');
  const [comment, setComment] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  const analytics = useMemo(() => computeFeedbackAnalytics(entries), [entries]);
  const validation = useMemo(
    () => validateFeedbackSubmission(rating, comment),
    [rating, comment],
  );

  const handleRatingSelect = (stars: number) => {
    setRating(stars);
    const nextCheck = validateFeedbackSubmission(stars, comment);
    hoverCtx?.setValidationReaction({
      fieldId: 'feedback-rating',
      state: stars <= 2 ? 'warning' : nextCheck.agnesState,
      message:
        stars <= 2
          ? `Selected ${stars}/5 stars — Agnes switches to alert mood so site leads prioritize your concern.`
          : `Selected ${stars}/5 stars — add a brief note to persist your rating.`,
    });
  };

  const handleCommentChange = (nextVal: string) => {
    setComment(nextVal);
    const check = validateFeedbackSubmission(rating, nextVal);
    if (nextVal.trim().length > 0) {
      hoverCtx?.setValidationReaction({
        fieldId: 'feedback-comment',
        state: check.agnesState,
        message: check.message,
      });
    } else {
      hoverCtx?.clearValidationReaction('feedback-comment');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateFeedbackSubmission(rating, comment);
    if (!check.valid) {
      setStatusBanner({ type: 'err', text: check.message });
      hoverCtx?.setValidationReaction({
        fieldId: 'feedback-submit',
        state: check.agnesState,
        message: check.message,
      });
      return;
    }

    setSubmitting(true);
    setStatusBanner(null);
    try {
      const selectedProj = projects.find((p) => p.id === projectId);
      await createFeedbackEntry({
        authorUid: uid,
        authorName,
        authorRole,
        authorPersona,
        projectId: selectedProj?.id || '',
        projectName: selectedProj?.name || '',
        category,
        rating,
        comment: comment.trim(),
      });
      setComment('');
      setStatusBanner({
        type: 'ok',
        text: `Saved ${rating}-star ${category} feedback to Firestore. Agnes mood updated.`,
      });
      hoverCtx?.setValidationReaction({
        fieldId: 'feedback-submit',
        state: rating <= 2 ? 'warning' : 'success',
        message:
          rating <= 2
            ? 'Feedback saved and flagged for human site follow-up.'
            : 'Feedback persisted to Firestore and rating averages updated.',
      });
      await onSubmitted();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save feedback right now.';
      setStatusBanner({ type: 'err', text: msg });
      hoverCtx?.setValidationReaction({
        fieldId: 'feedback-submit',
        state: 'error',
        message: msg,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const cardClass = isLight
    ? 'bg-white/90 border border-zinc-900/10 shadow-xs text-zinc-900'
    : 'bb-glass-dark-elevated border border-white/[0.11] text-zinc-100';

  const mutedText = isLight ? 'text-zinc-600' : 'text-zinc-400';
  const headingText = isLight ? 'text-zinc-950' : 'text-white';
  const inputClass = isLight
    ? 'bb-glass-light-input text-[#141417] placeholder:text-zinc-400'
    : 'bb-glass-dark-input text-white placeholder:text-zinc-500';

  return (
    <div className="space-y-6">
      {/* Top Row: Rating-Driven Mascot Mood & Live KPI Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div
          onMouseEnter={() =>
            hoverCtx?.scheduleHoverExplanation({
              id: 'feedback-mascot-mood',
              title: `Agnes Mood: ${analytics.mood.label}`,
              detail: analytics.mood.explanation,
              state: analytics.mood.state,
            })
          }
          onMouseLeave={() => hoverCtx?.clearHoverExplanation('feedback-mascot-mood')}
          className={`rounded-2xl p-5 flex items-center gap-4 ${cardClass}`}
        >
          <AgnesMascot
            state={analytics.mood.state}
            size="lg"
            theme={theme}
            interactive={false}
          />
          <div className="min-w-0 space-y-1">
            <div
              className={`text-[11px] font-mono uppercase tracking-wider ${
                isLight ? 'text-red-700' : 'text-red-400'
              }`}
            >
              Rating-Driven Mood
            </div>
            <h2 className={`font-display text-lg font-bold leading-snug ${headingText}`}>
              {analytics.mood.label}
            </h2>
            <p className={`text-xs leading-relaxed ${mutedText}`}>{analytics.mood.explanation}</p>
          </div>
        </div>

        <div
          onMouseEnter={() =>
            hoverCtx?.scheduleHoverExplanation({
              id: 'feedback-avg-score',
              title: 'Aggregated Site Rating',
              detail:
                'Calculated live from persisted Firestore /feedbackEntries records. Scores >= 4.2 set Agnes to High Site Trust; scores < 3.0 trigger Attention Needed.',
              state: analytics.mood.state,
            })
          }
          onMouseLeave={() => hoverCtx?.clearHoverExplanation('feedback-avg-score')}
          className={`rounded-2xl p-5 flex flex-col justify-between ${cardClass}`}
        >
          <div className="flex items-center justify-between">
            <span className={`text-xs font-medium ${mutedText}`}>Average Rating</span>
            <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className={`font-display text-3xl font-extrabold tabular-nums ${headingText}`}>
              {analytics.totalCount > 0 ? analytics.averageRating.toFixed(1) : '—'}
            </span>
            <span className={`text-xs font-mono ${mutedText}`}>/ 5.0</span>
          </div>
          <div className={`mt-2 text-xs ${mutedText}`}>
            Based on <span className={`font-semibold ${headingText}`}>{analytics.totalCount}</span>{' '}
            persisted submission{analytics.totalCount === 1 ? '' : 's'}
          </div>
        </div>

        <div
          onMouseEnter={() =>
            hoverCtx?.scheduleHoverExplanation({
              id: 'feedback-trust-pulse',
              title: 'Positive Trust & Low-Rating Watch',
              detail:
                'Tracks percentage of 4–5 star ratings alongside any 1–2 star submissions that require human site follow-up.',
              state: analytics.lowRatingCount > 0 ? 'warning' : 'success',
            })
          }
          onMouseLeave={() => hoverCtx?.clearHoverExplanation('feedback-trust-pulse')}
          className={`rounded-2xl p-5 flex flex-col justify-between ${cardClass}`}
        >
          <div className="flex items-center justify-between">
            <span className={`text-xs font-medium ${mutedText}`}>Positive Sentiment</span>
            <TrendingUp className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className={`font-display text-3xl font-extrabold tabular-nums ${headingText}`}>
              {analytics.totalCount > 0 ? `${analytics.positiveRatePercent}%` : '—'}
            </span>
            <span className={`text-xs ${mutedText}`}>4–5 stars</span>
          </div>
          <div className={`mt-2 text-xs ${mutedText}`}>
            Low ratings (≤2★):{' '}
            <span
              className={`font-semibold ${
                analytics.lowRatingCount > 0 ? 'text-amber-500' : headingText
              }`}
            >
              {analytics.lowRatingCount}
            </span>
          </div>
        </div>
      </div>

      {/* Main Split: Submit Feedback Form + Distribution / Category Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Feedback Submission Form */}
        <form onSubmit={handleSubmit} className={`lg:col-span-5 rounded-2xl p-5 space-y-4 ${cardClass}`}>
          <div className="flex items-center gap-2">
            <MessageSquareHeart className={`w-4 h-4 ${isLight ? 'text-red-700' : 'text-red-400'}`} />
            <h3 className={`font-display text-base font-bold ${headingText}`}>
              Submit Site &amp; Agnes Feedback
            </h3>
          </div>

          {statusBanner && (
            <div
              role="status"
              className={`p-3 rounded-xl text-xs border ${
                statusBanner.type === 'ok'
                  ? isLight
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                  : isLight
                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              }`}
            >
              {statusBanner.text}
            </div>
          )}

          {/* Star Selector */}
          <div className="space-y-1.5">
            <label className={`block text-xs font-semibold ${mutedText}`}>
              Overall Experience Rating
            </label>
            <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Star rating">
              {[1, 2, 3, 4, 5].map((star) => {
                const active = (hoveredStar ?? rating) >= star;
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => handleRatingSelect(star)}
                    onMouseEnter={() => setHoveredStar(star)}
                    onMouseLeave={() => setHoveredStar(null)}
                    aria-label={`${star} star${star === 1 ? '' : 's'}`}
                    aria-checked={rating === star}
                    role="radio"
                    className="p-1.5 rounded-lg transition-transform hover:scale-110 cursor-pointer"
                  >
                    <Star
                      className={`w-6 h-6 transition-colors ${
                        active
                          ? 'text-amber-400 fill-amber-400'
                          : isLight
                            ? 'text-zinc-300'
                            : 'text-zinc-600'
                      }`}
                    />
                  </button>
                );
              })}
              <span className={`ml-2 text-xs font-mono font-semibold ${headingText}`}>
                {rating} / 5
              </span>
            </div>
          </div>

          {/* Category + Site */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className={`block text-xs font-semibold ${mutedText}`}>Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
                className={`w-full rounded-xl px-3 py-2 text-xs ${inputClass}`}
              >
                {FEEDBACK_CATEGORIES.map((cat) => (
                  <option
                    key={cat}
                    value={cat}
                    className={isLight ? 'bg-white text-zinc-900' : 'bg-[#121218] text-white'}
                  >
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {projects.length > 0 && (
              <div className="space-y-1">
                <label className={`block text-xs font-semibold ${mutedText}`}>Site (Optional)</label>
                <select
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className={`w-full rounded-xl px-3 py-2 text-xs ${inputClass}`}
                >
                  <option
                    value=""
                    className={isLight ? 'bg-white text-zinc-900' : 'bg-[#121218] text-white'}
                  >
                    All / General Workspace
                  </option>
                  {projects.map((p) => (
                    <option
                      key={p.id}
                      value={p.id}
                      className={isLight ? 'bg-white text-zinc-900' : 'bg-[#121218] text-white'}
                    >
                      {p.siteCode} · {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Comment with Real-Time Smart Validation */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className={`block text-xs font-semibold ${mutedText}`}>
                Feedback Note (5–600 chars)
              </label>
              <span className={`text-[11px] font-mono ${mutedText}`}>{comment.length}/600</span>
            </div>
            <textarea
              rows={3}
              maxLength={600}
              value={comment}
              onChange={(e) => handleCommentChange(e.target.value)}
              onBlur={() => hoverCtx?.clearValidationReaction('feedback-comment')}
              placeholder="Share what worked well or what needs fixing on site (wages, shift OTP, safety, or Agnes guidance)..."
              className={`w-full rounded-xl px-3.5 py-2.5 text-xs leading-relaxed resize-none ${inputClass}`}
            />
            {validation.message && (
              <p
                className={`text-[11px] ${
                  validation.severity === 'error'
                    ? 'text-rose-500'
                    : validation.severity === 'warning'
                      ? 'text-amber-500'
                      : validation.severity === 'valid'
                        ? 'text-emerald-500'
                        : mutedText
                }`}
              >
                {validation.message}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting || !validation.valid}
            className={`w-full min-h-[42px] px-4 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              isLight
                ? 'bg-red-700 hover:bg-red-800 text-white'
                : 'bg-red-600 hover:bg-red-500 text-white'
            }`}
          >
            {submitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Saving Rating...</span>
              </>
            ) : (
              <>
                <Send className="w-3.5 h-3.5" />
                <span>Save Feedback &amp; Update Agnes Mood</span>
              </>
            )}
          </button>
        </form>

        {/* Star Distribution & Category Averages */}
        <div className={`lg:col-span-7 rounded-2xl p-5 space-y-5 ${cardClass}`}>
          <div>
            <h3 className={`font-display text-base font-bold ${headingText}`}>
              Rating Distribution &amp; Category Health
            </h3>
            <p className={`text-xs mt-0.5 ${mutedText}`}>
              Live calculations from your Firestore feedback ledger.
            </p>
          </div>

          <div className="space-y-2.5">
            {analytics.distribution.map((row) => (
              <div key={row.stars} className="flex items-center gap-3 text-xs">
                <span className={`w-12 font-mono font-semibold ${headingText}`}>
                  {row.stars} ★
                </span>
                <div
                  className={`flex-1 h-2.5 rounded-full overflow-hidden ${
                    isLight ? 'bg-zinc-200' : 'bg-white/10'
                  }`}
                >
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      row.stars >= 4
                        ? 'bg-emerald-500'
                        : row.stars === 3
                          ? 'bg-amber-400'
                          : 'bg-rose-500'
                    }`}
                    style={{ width: `${row.percent}%` }}
                  />
                </div>
                <span className={`w-16 text-right font-mono tabular-nums ${mutedText}`}>
                  {row.count} ({row.percent}%)
                </span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-2 border-t border-current/10">
            {analytics.categoryBreakdown.map((item) => (
              <div
                key={item.category}
                className={`rounded-xl p-3 border ${
                  isLight
                    ? 'bg-zinc-50 border-zinc-900/10'
                    : 'bg-white/[0.03] border-white/[0.08]'
                }`}
              >
                <div className={`text-[11px] font-medium truncate ${mutedText}`}>
                  {item.category}
                </div>
                <div className="mt-1 flex items-baseline justify-between">
                  <span className={`font-display text-base font-bold tabular-nums ${headingText}`}>
                    {item.count > 0 ? `${item.average.toFixed(1)} ★` : '—'}
                  </span>
                  <span className={`text-[10px] font-mono ${mutedText}`}>{item.count} log(s)</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Persisted Feedback History */}
      <div className={`rounded-2xl p-5 space-y-3 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <h3 className={`font-display text-base font-bold ${headingText}`}>
            Persisted Feedback History ({entries.length})
          </h3>
          <span className={`text-[11px] font-mono ${mutedText}`}>Firestore · /feedbackEntries</span>
        </div>

        {entries.length === 0 ? (
          <div className={`py-6 text-center text-xs ${mutedText}`}>
            No ratings recorded yet. Submit a 1–5 star rating above to see Agnes recalculate site
            sentiment and adjust her mascot mood live.
          </div>
        ) : (
          <div className="space-y-2.5">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 ${
                  isLight
                    ? 'bg-zinc-50/80 border-zinc-900/10'
                    : 'bg-white/[0.03] border-white/[0.08]'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-amber-500">
                      {'★'.repeat(entry.rating)}
                      {'☆'.repeat(Math.max(0, 5 - entry.rating))}
                    </span>
                    <span className={`font-semibold ${headingText}`}>{entry.category}</span>
                    <span className={`text-[11px] ${mutedText}`}>
                      · {entry.authorName} ({entry.authorPersona.replace('_', ' ')})
                    </span>
                    {entry.projectName && (
                      <span className={`text-[11px] ${mutedText}`}>· {entry.projectName}</span>
                    )}
                  </div>
                  <p className={`text-xs leading-relaxed ${isLight ? 'text-zinc-700' : 'text-zinc-300'}`}>
                    {entry.comment}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-500 shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Saved
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
