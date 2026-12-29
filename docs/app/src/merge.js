/* Cross-device / cross-week merge.
 *
 * Phone admin data is content; the child's ticks, SRS history, focus minutes
 * and earned growth belong to the user device.  Importing a study pack must
 * never wipe that local progress. */

import { buildKeywordCards, getGrowth } from './core.js';

export function mergeStudyPack(localState, incomingState, keywordPack) {
  if (!incomingState || !incomingState.cycle || !Array.isArray(incomingState.tasks) || !Array.isArray(incomingState.cards)) {
    throw new Error('不是有效的ReinforcedExam 强化考试智能体学习包');
  }
  const local = localState || {};
  const demo = Boolean(local.cycle?.isDemo);
  const localCards = Array.isArray(local.cards) ? local.cards : [];
  const incomingCards = incomingState.cards;
  const keywordCards = buildKeywordCards(keywordPack);
  const sameCycle = Boolean(local.cycle?.id) && local.cycle.id === incomingState.cycle.id;

  if (sameCycle) {
    // Same loop imported again: keep local ticks/reviews/focus. Only add cards
    // that local has not seen yet (e.g. admin added a new memory card).
    const seen = new Set(localCards.map((c) => c.id));
    const extras = [];
    for (const card of [...incomingCards, ...keywordCards]) {
      if (card && !seen.has(card.id)) {
        seen.add(card.id);
        extras.push(card);
      }
    }
    return extras.length ? { ...local, cards: [...localCards, ...extras] } : local;
  }

  // The built-in demo seed is not the child's real progress. On the first
  // real/AI cycle, leave it behind; after that, progress is never reset.
  const keepLocal = !demo;
  const previousGrowth = keepLocal ? getGrowth(local) : Number(incomingState.baseGrowth ?? 30);
  const incomingTasks = incomingState.tasks.map((t) => ({ ...t }));
  const incomingTaskIds = new Set(incomingTasks.map((t) => t.id));
  const carried = (keepLocal ? (local.tasks || []) : [])
    .filter((t) => !t.done && !incomingTaskIds.has(t.id))
    .slice(0, 5)
    .map((t, i) => ({
      ...t,
      pointId: null,
      priority: incomingTasks.length + i + 1,
      tier: 'side',
      done: false,
      carried: true,
    }));
  const tasks = [...incomingTasks, ...carried];

  const seen = new Set();
  const cards = [];
  for (const card of [...keywordCards, ...incomingCards, ...(keepLocal ? localCards : [])]) {
    if (card && !seen.has(card.id)) {
      seen.add(card.id);
      cards.push(card);
    }
  }

  return {
    ...incomingState,
    version: incomingState.version || local.version || 1,
    baseGrowth: previousGrowth,
    cycle: incomingState.cycle,
    tasks,
    cards,
    reviews: keepLocal ? { ...(local.reviews || {}) } : {},
    focusSessions: keepLocal ? [...(local.focusSessions || [])] : [],
    focusTaskId: tasks.find((t) => !t.done)?.id || null,
  };
}
