import type { AgnesState } from '../components/agnes/types';
import type { FeedbackCategory, FeedbackEntryRecord } from '../types';

export const FEEDBACK_CATEGORIES: FeedbackCategory[] = [
  'Wage Fairness',
  'Site Safety',
  'OTP & Check-In',
  'Agnes AI Helpfulness',
  'Contractor Coordination',
];

export interface FeedbackDistributionRow {
  stars: 1 | 2 | 3 | 4 | 5;
  count: number;
  percent: number;
}

export interface FeedbackCategorySummary {
  category: FeedbackCategory;
  count: number;
  average: number;
}

export interface FeedbackMascotMood {
  state: AgnesState;
  label: string;
  explanation: string;
}

export interface FeedbackAnalyticsSummary {
  totalCount: number;
  averageRating: number;
  positiveRatePercent: number;
  lowRatingCount: number;
  distribution: FeedbackDistributionRow[];
  categoryBreakdown: FeedbackCategorySummary[];
  mood: FeedbackMascotMood;
}

export function deriveFeedbackMascotMood(
  totalCount: number,
  averageRating: number,
  lowRatingCount: number,
): FeedbackMascotMood {
  if (totalCount === 0) {
    return {
      state: 'idle',
      label: 'Awaiting Site Feedback',
      explanation: 'Submit a site or Agnes rating to activate live sentiment mood tracking.',
    };
  }
  if (averageRating < 2.0) {
    return {
      state: 'error',
      label: 'Sad · Critical Sentiment Alert',
      explanation: `Average rating is ${averageRating.toFixed(1)}/5 with ${lowRatingCount} low rating(s). Human site review recommended (ratings never auto-penalize workers).`,
    };
  }
  if (averageRating < 3.0) {
    return {
      state: 'warning',
      label: 'Sad · Attention Needed',
      explanation: `Average rating is ${averageRating.toFixed(1)}/5. Review wage fairness, shift OTP flow, or site coordination notes.`,
    };
  }
  if (averageRating < 4.0) {
    return {
      state: 'greeting',
      label: 'Neutral · Steady Progress',
      explanation: `Average rating is ${averageRating.toFixed(1)}/5 across ${totalCount} submission(s). Check lower-scoring categories for quick wins.`,
    };
  }
  return {
    state: 'success',
    label: 'Happy · High Site Trust',
    explanation: `Strong ${averageRating.toFixed(1)}/5 average across ${totalCount} verified feedback submission(s).`,
  };
}

export function computeFeedbackAnalytics(
  entries: Pick<FeedbackEntryRecord, 'rating' | 'category'>[],
): FeedbackAnalyticsSummary {
  const totalCount = entries.length;
  const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const catTotals = new Map<FeedbackCategory, { sum: number; count: number }>();

  let sum = 0;
  let positiveCount = 0;
  let lowRatingCount = 0;

  for (const entry of entries) {
    const star = Math.min(5, Math.max(1, Math.round(entry.rating)));
    counts[star] = (counts[star] || 0) + 1;
    sum += star;
    if (star >= 4) positiveCount += 1;
    if (star <= 2) lowRatingCount += 1;

    const existing = catTotals.get(entry.category) || { sum: 0, count: 0 };
    existing.sum += star;
    existing.count += 1;
    catTotals.set(entry.category, existing);
  }

  const averageRating = totalCount > 0 ? Math.round((sum / totalCount) * 10) / 10 : 0;
  const positiveRatePercent = totalCount > 0 ? Math.round((positiveCount / totalCount) * 100) : 0;

  const distribution: FeedbackDistributionRow[] = ([5, 4, 3, 2, 1] as const).map((stars) => ({
    stars,
    count: counts[stars] || 0,
    percent: totalCount > 0 ? Math.round(((counts[stars] || 0) / totalCount) * 100) : 0,
  }));

  const categoryBreakdown: FeedbackCategorySummary[] = FEEDBACK_CATEGORIES.map((category) => {
    const stats = catTotals.get(category);
    return {
      category,
      count: stats?.count || 0,
      average: stats && stats.count > 0 ? Math.round((stats.sum / stats.count) * 10) / 10 : 0,
    };
  });

  const mood = deriveFeedbackMascotMood(totalCount, averageRating, lowRatingCount);

  return {
    totalCount,
    averageRating,
    positiveRatePercent,
    lowRatingCount,
    distribution,
    categoryBreakdown,
    mood,
  };
}
