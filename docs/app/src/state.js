import { buildKeywordCards } from './core.js';

export const STATE_VERSION = 1;
export const STORAGE_KEY = 'shifen:state:v1';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Build the first-run state from static seed data + the active weekly pack.
 * Seeds a light focus history so the timer page is not empty on first open.
 */
export function buildInitialState(seed, keywordPack, now) {
  const state = clone(seed);
  state.version = STATE_VERSION;
  state.cards = [...buildKeywordCards(keywordPack), ...(state.cards || [])];
  state.reviews = state.reviews || {};
  state.focusSessions = [
    {
      id: 'seed-focus-1',
      finishedAt: now - 20 * 60 * 1000,
      seconds: 1500,
      taskTitle: '语文：句段作用题重写',
    },
    {
      id: 'seed-focus-2',
      finishedAt: now - 55 * 60 * 1000,
      seconds: 1500,
      taskTitle: '周测错题订正',
    },
    {
      id: 'seed-focus-3',
      finishedAt: now - 26 * 60 * 60 * 1000,
      seconds: 900,
      taskTitle: '默写错字复习',
    },
  ];
  state.focusTaskId = (state.tasks || []).find((t) => !t.done)?.id || null;
  return state;
}

/**
 * Add cards for a weekly keyword pack. Existing ids are left alone so a new
 * week never resets review progress, and reloading the same pack is a no-op.
 */
export function addKeywordCards(state, keywordPack) {
  const incoming = buildKeywordCards(keywordPack);
  if (!incoming.length) return state;
  const cards = Array.isArray(state.cards) ? state.cards : [];
  const existing = new Set(cards.map((c) => c.id));
  const fresh = incoming.filter((c) => !existing.has(c.id));
  if (!fresh.length) return state;
  return { ...state, cards: [...fresh, ...cards] };
}

export function setTaskDone(state, taskId, done) {
  const index = (state.tasks || []).findIndex((t) => t.id === taskId);
  if (index < 0) return state;
  const tasks = state.tasks.slice();
  tasks[index] = { ...tasks[index], done: Boolean(done) };
  return { ...state, tasks };
}

export function loadState(storage, seed, keywordPack, now) {
  let saved = null;
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch {
    saved = null;
  }
  const usable = saved &&
    saved.version === STATE_VERSION &&
    Array.isArray(saved.tasks) &&
    Array.isArray(saved.cards) &&
    saved.cycle;
  let state = usable ? saved : buildInitialState(seed, keywordPack, now);
  if (usable) state = addKeywordCards(state, keywordPack);
  return state;
}

export function saveState(storage, state) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
