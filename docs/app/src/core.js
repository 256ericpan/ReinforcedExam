/* Pure, framework-free logic for ReinforcedExam 强化考试智能体. All functions here are deterministic
 * and safe to unit test with Node's built-in test runner. */

export const DAY_MS = 86_400_000;
export const REVIEW_INTERVALS = [0, 1, 3, 7, 14, 30];
export const XP_PER_LEVEL = 30;
const AGAIN_DELAY_MS = 5 * 60 * 1000;

export function blankReview() {
  return {
    level: 0,
    dueAt: 0,
    streak: 0,
    lapses: 0,
    lastGrade: null,
    lastReviewedAt: 0,
  };
}

/**
 * Apply one self-graded review result.
 * grade: 'again' (不会) | 'hard' (有点模糊) | 'good' (会了)
 */
export function reviewAfter(prev, grade, now) {
  const base = prev ? { ...prev } : blankReview();
  if (grade === 'again') {
    return {
      ...base,
      level: 0,
      dueAt: now + AGAIN_DELAY_MS,
      streak: 0,
      lapses: (base.lapses || 0) + 1,
      lastGrade: grade,
      lastReviewedAt: now,
    };
  }
  if (grade === 'hard') {
    return {
      ...base,
      level: Math.max(1, base.level || 0),
      dueAt: now + DAY_MS,
      streak: 0,
      lastGrade: grade,
      lastReviewedAt: now,
    };
  }
  if (grade === 'good') {
    const level = Math.min(REVIEW_INTERVALS.length - 1, (base.level || 0) + 1);
    return {
      ...base,
      level,
      dueAt: now + REVIEW_INTERVALS[level] * DAY_MS,
      streak: (base.streak || 0) + 1,
      lastGrade: grade,
      lastReviewedAt: now,
    };
  }
  throw new Error(`Unknown review grade: ${grade}`);
}

export function isDue(review, now) {
  return !review || !review.dueAt || review.dueAt <= now;
}

export function buildKeywordCards(pack) {
  if (!pack) return [];
  return pack.keywords.map((k) => ({
    id: `kw:${pack.id}:${k.id}`,
    kind: 'current-affairs',
    subject: 'politics',
    subjectLabel: '道法',
    tag: '道法 · 时政',
    title: k.term,
    front: k.question,
    back: k.answer,
    explanation: k.summary,
    links: k.links || [],
    sourceLabel: k.source?.label || '本周时政',
    sourceUrl: k.source?.url || '',
    packId: pack.id,
    packLabel: pack.label,
    period: pack.period,
  }));
}

/** Latest weekly pack already released on or before todayIso (YYYY-MM-DD). */
export function pickKeywordPack(packs, todayIso) {
  return (packs || [])
    .filter((p) => p && (!p.publishedOn || p.publishedOn <= todayIso))
    .sort((a, b) => (b.publishedOn || '').localeCompare(a.publishedOn || ''))[0] || null;
}

/** Undone tasks first, then by ascending priority. Does not mutate the input. */
export function sortTasks(tasks) {
  return [...tasks].sort((a, b) => {
    const d = Number(Boolean(a.done)) - Number(Boolean(b.done));
    if (d) return d;
    return (a.priority || 0) - (b.priority || 0) || String(a.id).localeCompare(String(b.id));
  });
}

/** Derive whether each review point is closed from its linked tasks. */
export function getPointStatuses(state) {
  const points = state.cycle?.reviewPoints || [];
  return points.map((point) => {
    const linked = (state.tasks || []).filter((t) => t.pointId === point.id);
    const doneCount = linked.filter((t) => t.done).length;
    return {
      ...point,
      total: linked.length,
      doneCount,
      closed: linked.length > 0 && doneCount === linked.length,
    };
  });
}

export function countClosedPoints(state) {
  return getPointStatuses(state).filter((p) => p.closed).length;
}

export function getGrowth(state) {
  return (state.baseGrowth || 0) +
    (state.tasks || []).reduce((sum, t) => sum + (t.done ? (t.reward || 0) : 0), 0);
}

export function getLevel(xp) {
  const safe = Math.max(0, Number(xp) || 0);
  const level = Math.floor(safe / XP_PER_LEVEL) + 1;
  const into = safe % XP_PER_LEVEL;
  return { level, into, toNext: XP_PER_LEVEL - into };
}

export function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function remainingSeconds(endAt, now) {
  return Math.max(0, Math.ceil((endAt - now) / 1000));
}

/** Focus totals for today and for the current Monday-based calendar week. */
export function getFocusStats(state, now) {
  const d = new Date(now);
  const todayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const mondayOffset = (d.getDay() + 6) % 7;
  const weekStartDate = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  weekStartDate.setDate(weekStartDate.getDate() - mondayOffset);
  const weekStart = weekStartDate.getTime();
  const sessions = state.focusSessions || [];
  const today = sessions.filter((s) => s.finishedAt >= todayStart && s.finishedAt < todayStart + DAY_MS);
  const week = sessions.filter((s) => s.finishedAt >= weekStart && s.finishedAt < weekStart + 7 * DAY_MS);
  const mins = (list) => Math.round(list.reduce((n, s) => n + (s.seconds || 0), 0) / 60);
  return {
    todayCount: today.length,
    todayMinutes: mins(today),
    weekCount: week.length,
    weekMinutes: mins(week),
  };
}
