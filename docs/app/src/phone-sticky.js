/* Pure helpers for syncing a study pack with the reTerminal Sticky. */

import { normalizePractice, reviewPracticeIssue } from './phone-core.js';
import { setTaskDone } from './state.js';

export const STICKY_KEY = 'shifen:phone-sticky:v1';

function finiteInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function clip(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

export function emptyStickyState() {
  return {
    version: 1, lastProcessedSeq: 0, syncStamp: 0,
    lastPackId: '', lastSyncedAt: 0, lastResultCount: 0,
  };
}

export function normalizeStickyState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyStickyState();
  return {
    version: 1,
    lastProcessedSeq: finiteInt(raw.lastProcessedSeq),
    syncStamp: finiteInt(raw.syncStamp),
    lastPackId: clip(raw.lastPackId, 120),
    lastSyncedAt: finiteInt(raw.lastSyncedAt),
    lastResultCount: finiteInt(raw.lastResultCount),
  };
}

export function loadStickyState(storage) {
  try {
    return normalizeStickyState(JSON.parse(storage?.getItem(STICKY_KEY) || ''));
  } catch {
    return emptyStickyState();
  }
}

export function saveStickyState(storage, sticky) {
  try {
    storage?.setItem(STICKY_KEY, JSON.stringify(normalizeStickyState(sticky)));
    return true;
  } catch {
    return false;
  }
}

export function issueRevision(issue) {
  const memory = issue?.memory || {};
  return `${finiteInt(memory.stage)}:${Array.isArray(memory.history) ? memory.history.length : 0}:${finiteInt(memory.lastReviewed)}`;
}

export function buildStickyPack(state, practice, { now = Date.now(), stamp = 0 } = {}) {
  const cycle = state?.cycle || {};
  const report = cycle.examReport || {};
  const opportunity = cycle.opportunity || {};
  const issues = (normalizePractice(practice).issues || [])
    .filter((i) => i.status === 'open' && Number.isFinite(i.memory?.nextDue) && i.memory.nextDue <= now)
    .sort((a, b) => a.memory.nextDue - b.memory.nextDue || String(a.id).localeCompare(String(b.id)))
    .slice(0, 30)
    .map((i) => ({
      id: clip(i.id, 80), title: clip(i.title, 60), subject: i.subject === 'politics' ? 'politics' : 'chinese',
      evidence: clip(i.evidence, 140), advice: clip(i.advice, 200),
      checkQuestion: clip(i.checkQuestion, 220), checkAnswer: clip(i.checkAnswer, 300),
      revision: issueRevision(i), stage: finiteInt(i.memory?.stage),
      nextDue: finiteInt(i.memory?.nextDue),
    }));
  return {
    schemaVersion: 1,
    packId: `${clip(cycle.id, 80) || 'cycle'}-${finiteInt(stamp)}`,
    generatedAt: now,
    exam: {
      cycleId: clip(cycle.id, 80),
      title: clip(cycle.examTitle || cycle.weekLabel || cycle.testName || '本周周测', 80),
      date: clip(cycle.testDate, 20),
      headline: clip(cycle.headline, 180),
      praise: clip(cycle.praise, 300),
      scores: (Array.isArray(cycle.scores) ? cycle.scores : []).slice(0, 4).map((s) => ({
        name: clip(s.name, 16), score: Number(s.score) || 0, full: Number(s.full) || 0, estimated: Boolean(s.estimated),
      })),
      opportunity: {
        title: clip(opportunity.title, 100), why: clip(opportunity.why, 220),
        evidence: clip(opportunity.evidence, 100), potential: clip(opportunity.potential, 100),
      },
    },
    tasks: (Array.isArray(state?.tasks) ? state.tasks : []).slice(0, 6).map((t) => ({
      id: clip(t.id, 80), title: clip(t.title, 80), detail: clip(t.detail, 220), why: clip(t.why, 140),
      minutes: Math.max(1, Math.min(180, finiteInt(t.minutes, 15))),
      tier: t.tier === 'main' ? 'main' : 'side', done: Boolean(t.done),
    })),
    trainingPlan: (Array.isArray(report.trainingPlan) ? report.trainingPlan : []).slice(0, 8).map((d, i) => ({
      day: Math.max(1, Math.min(14, finiteInt(d.day, i + 1))), title: clip(d.title, 60),
      detail: clip(d.detail, 220), minutes: Math.max(1, Math.min(180, finiteInt(d.minutes, 15))),
      check: clip(d.check, 160),
    })),
    reviewPoints: (Array.isArray(cycle.reviewPoints) ? cycle.reviewPoints : []).slice(0, 4).map((p) => ({
      id: clip(p.id, 80), subject: p.subject === 'politics' ? 'politics' : 'chinese',
      title: clip(p.title, 80), goal: clip(p.goal, 180), tag: clip(p.tag, 60),
    })),
    issues,
  };
}

/**
 * Apply Sticky result events safely. Call with the cursor from before the fetch
 * as `afterSeq`; events already handled in an earlier sync become stale.
 */
export function applyStickyEvents(state, practice, events, now = Date.now(), afterSeq = 0) {
  let nextState = state;
  let nextPractice = normalizePractice(practice);
  const applied = [];
  const skipped = [];
  let lastSeq = finiteInt(afterSeq);
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object' || !Number.isFinite(Number(event.seq))) {
      skipped.push({ seq: event?.seq, reason: 'invalid-event' });
      continue;
    }
    const seq = Math.max(0, Math.floor(Number(event.seq)));
    lastSeq = Math.max(lastSeq, seq);
    if (seq <= afterSeq) {
      skipped.push({ seq, reason: 'stale-seq' });
      continue;
    }
    if (event.kind === 'review') {
      const index = nextPractice.issues.findIndex((i) => i.id === event.issueId);
      if (index < 0) { skipped.push({ seq, reason: 'missing-issue' }); continue; }
      const issue = nextPractice.issues[index];
      if (issue.status === 'resolved') { skipped.push({ seq, reason: 'resolved-issue' }); continue; }
      if (!['good', 'hard', 'again'].includes(event.rating)) { skipped.push({ seq, reason: 'invalid-rating' }); continue; }
      if (issueRevision(issue) !== String(event.baseRevision ?? '')) {
        skipped.push({ seq, reason: 'revision-mismatch' }); continue;
      }
      nextPractice = reviewPracticeIssue(nextPractice, event.issueId, event.rating, now);
      applied.push({ seq, kind: 'review', id: event.issueId });
    } else if (event.kind === 'task') {
      const task = (nextState.tasks || []).find((t) => t.id === event.taskId);
      if (!task) { skipped.push({ seq, reason: 'missing-task' }); continue; }
      if (Boolean(task.done) !== Boolean(event.baseDone)) {
        skipped.push({ seq, reason: 'task-conflict' }); continue;
      }
      nextState = setTaskDone(nextState, event.taskId, Boolean(event.done));
      applied.push({ seq, kind: 'task', id: event.taskId });
    } else {
      skipped.push({ seq, reason: 'unknown-kind' });
    }
  }
  return { state: nextState, practice: nextPractice, applied, skipped, lastSeq };
}

export function advanceSyncCursor(sticky, events, now = Date.now()) {
  const next = normalizeStickyState(sticky);
  let maxSeq = next.lastProcessedSeq;
  for (const event of Array.isArray(events) ? events : []) {
    const seq = Number(event?.seq);
    if (Number.isFinite(seq)) maxSeq = Math.max(maxSeq, Math.floor(seq));
  }
  return {
    ...next, lastProcessedSeq: maxSeq,
    lastResultCount: Array.isArray(events) ? events.length : 0,
    lastSyncedAt: now,
  };
}
