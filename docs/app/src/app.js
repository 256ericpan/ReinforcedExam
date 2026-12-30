/* ReinforcedExam 强化考试智能体 — app wiring: boot, hash navigation, state updates, timers, dialogs. */

import { seedState } from './data.js';
import {
  REVIEW_INTERVALS,
  pickKeywordPack,
  reviewAfter,
  getGrowth,
  getLevel,
  countClosedPoints,
  sortTasks,
  formatClock,
  remainingSeconds,
} from './core.js';
import {
  loadState,
  saveState,
  setTaskDone,
  buildInitialState,
  STORAGE_KEY,
} from './state.js';
import {
  renderCurrent,
  renderTasks,
  renderPractice,
  renderFocus,
  renderXp,
  esc,
} from './views.js';

const PAGE_NAMES = {
  progress: '今日战报',
  tasks: '热血战令',
  practice: '应援特训',
  focus: '燃烧专注',
};
const TABS = Object.keys(PAGE_NAMES);
const VALID_FILTERS = new Set(['all', 'politics', 'chinese', 'current']);
const FAST = new URLSearchParams(location.search).get('fast') === '1';

const MODES = FAST
  ? [{ label: '3 秒', seconds: 3 }, { label: '5 秒', seconds: 5 }, { label: '8 秒', seconds: 8 }]
  : [{ label: '15 分钟', seconds: 900 }, { label: '25 分钟', seconds: 1500 }, { label: '40 分钟', seconds: 2400 }];

const ui = {
  tab: 'progress',
  practiceFilter: 'all',
  revealedCardId: null,
  highlightPointId: null,
};

let state = null;
let packs = [];
let currentPack = null;
let pendingFinish = null;
let toastTimer = 0;

function makeTimer(modes) {
  const chosen = modes[1];
  return {
    modes,
    duration: chosen.seconds,
    remaining: chosen.seconds,
    running: false,
    endAt: 0,
    timerId: null,
    taskId: null,
  };
}

let timer = makeTimer(MODES);

const $ = (id) => document.getElementById(id);

function persist() {
  saveState(window.localStorage, state);
}

function localDateKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function tabFromHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  return TABS.includes(raw) ? raw : 'progress';
}

function getActiveFocusTaskId() {
  const undone = sortTasks(state.tasks.filter((t) => !t.done));
  if (state.focusTaskId && undone.some((t) => t.id === state.focusTaskId)) return state.focusTaskId;
  return undone[0]?.id || null;
}

function syncTitle() {
  document.title = timer.running
    ? `${formatClock(timer.remaining)} · 专注中 · ReinforcedExam 强化考试智能体`
    : `${PAGE_NAMES[ui.tab]} · ReinforcedExam 强化考试智能体`;
}

function updateNav() {
  document.querySelectorAll('.tab').forEach((btn) => {
    if (btn.dataset.tab === ui.tab) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
}

function render({ keepScroll = false } = {}) {
  const y = window.scrollY;
  const main = $('main');
  if (ui.tab === 'progress') main.innerHTML = renderCurrent(state);
  else if (ui.tab === 'tasks') main.innerHTML = renderTasks(state, ui);
  else if (ui.tab === 'practice') main.innerHTML = renderPractice(state, ui, currentPack, Date.now());
  else main.innerHTML = renderFocus(state, timer);

  $('xp-pill').innerHTML = renderXp(state);
  updateNav();
  syncTitle();
  if (keepScroll) window.scrollTo(0, y);
}

function goTab(tab) {
  if (!TABS.includes(tab)) return;
  const changed = ui.tab !== tab;
  ui.tab = tab;
  if (changed) ui.revealedCardId = null;
  try {
    if (location.hash !== `#/${tab}`) history.replaceState(null, '', `#/${tab}`);
  } catch { /* history is best-effort only */ }
  render();
  if (changed) window.scrollTo(0, 0);
}

function showToast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('is-visible'), 3300);
}

function toggleTask(taskId) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;
  const wasDone = task.done;
  const beforeGrowth = getGrowth(state);
  const beforeLevel = getLevel(beforeGrowth).level;
  const beforeClosed = countClosedPoints(state);
  state = setTaskDone(state, taskId, !wasDone);
  if (!wasDone && state.focusTaskId === taskId) {
    state.focusTaskId = getActiveFocusTaskId();
  }
  persist();
  const afterGrowth = getGrowth(state);
  const afterLevel = getLevel(afterGrowth).level;
  let message;
  if (!wasDone) {
    const closed = countClosedPoints(state) - beforeClosed;
    message = `拿下「${task.title}」 · +${afterGrowth - beforeGrowth} 成长值`;
    if (closed > 0) message += `，还闭环了 ${closed} 个要点！`;
    if (afterLevel > beforeLevel) message += ` 升到 Lv.${afterLevel}！`;
  } else {
    message = '好，这件事重新放回待办。';
  }
  render({ keepScroll: true });
  showToast(message);
}

function startFocusFor(taskId) {
  if (timer.running) {
    goTab('focus');
    showToast('这一轮专注还在进行，先把眼前这道题做完。');
    return;
  }
  if (timer.remaining !== timer.duration) resetTimer();
  state.focusTaskId = taskId;
  persist();
  goTab('focus');
}

function gradeCard(cardId, grade) {
  const card = state.cards.find((c) => c.id === cardId);
  if (!card) return;
  const now = Date.now();
  const review = reviewAfter(state.reviews[cardId], grade, now);
  state = { ...state, reviews: { ...state.reviews, [cardId]: review } };
  persist();
  ui.revealedCardId = null;
  let message;
  if (grade === 'good') message = `拿下了！！下一次复习：${REVIEW_INTERVALS[review.level]} 天后。`;
  else if (grade === 'hard') message = '还差把火，明天再见。';
  else message = '不会，先记下：5 分钟后再来。';
  render({ keepScroll: true });
  showToast(message);
}

function statusFor(t) {
  if (t.running) return '专注中';
  if (t.remaining <= 0) return '完成';
  if (t.remaining < t.duration) return '已暂停';
  return '准备好了吗';
}

function updateTimerDisplay() {
  const timeEl = $('timer-time');
  if (timeEl) {
    timeEl.textContent = formatClock(timer.remaining);
    const ring = $('timer-ring');
    const progress = timer.duration > 0 ? Math.max(0, Math.min(1, 1 - timer.remaining / timer.duration)) : 1;
    if (ring) ring.style.setProperty('--progress', progress.toFixed(3));
    const stateEl = $('timer-state');
    if (stateEl) stateEl.textContent = statusFor(timer);
  }
  syncTitle();
}

function stopTick() {
  if (timer.timerId) {
    window.clearInterval(timer.timerId);
    timer.timerId = null;
  }
}

function tick() {
  if (!timer.running) return;
  const rem = remainingSeconds(timer.endAt, Date.now());
  if (rem === timer.remaining) return;
  timer.remaining = rem;
  if (rem <= 0) {
    timer.remaining = 0;
    timer.running = false;
    stopTick();
    finishTimer();
    return;
  }
  updateTimerDisplay();
}

function startTimer() {
  if (timer.running) return;
  if (timer.remaining <= 0) timer.remaining = timer.duration;
  timer.endAt = Date.now() + timer.remaining * 1000;
  timer.running = true;
  timer.taskId = getActiveFocusTaskId();
  if (!timer.timerId) timer.timerId = window.setInterval(tick, 250);
  render();
}

function pauseTimer() {
  if (!timer.running) return;
  timer.remaining = remainingSeconds(timer.endAt, Date.now());
  timer.running = false;
  stopTick();
  render();
}

function resetTimer() {
  timer.running = false;
  stopTick();
  timer.remaining = timer.duration;
  timer.endAt = 0;
  timer.taskId = null;
}

function durationLabel(seconds) {
  return timer.modes.find((m) => m.seconds === seconds)?.label || `${Math.round(seconds / 60)} 分钟`;
}

function finishTimer() {
  const task = state.tasks.find((t) => t.id === timer.taskId) || null;
  pendingFinish = {
    seconds: timer.duration,
    taskId: timer.taskId || null,
    taskTitle: task?.title || null,
    taskReward: task?.reward || 0,
    taskDone: Boolean(task?.done),
  };

  $('finish-copy').textContent = `你刚刚专注了${durationLabel(pendingFinish.seconds)}。这一轮结束，先给自己点个赞。`;
  if (task) {
    $('finish-task').innerHTML = `<strong>${esc(task.title)}</strong><span>${
      task.done
        ? '这件事已经勾选过了；这轮专注仍会记录。'
        : `${task.minutes} 分钟的任务 · 完成 +${task.reward} 成长值`
    }</span>`;
  } else {
    $('finish-task').innerHTML = '<strong>自由专注</strong><span>记录这段专注，不自动勾选任务。</span>';
  }
  const taskBtn = $('finish-task-btn');
  taskBtn.hidden = !task || Boolean(task.done);
  taskBtn.textContent = task ? `完成任务，+${task.reward} 成长值` : '完成任务，领成长值';
  render({ keepScroll: true });
  $('finish-dialog').showModal();
}

function applyFinish(completeTask) {
  const p = pendingFinish;
  if (!p) return;
  pendingFinish = null;
  const dialog = $('finish-dialog');
  if (dialog.open) dialog.close();
  const now = Date.now();
  const beforeGrowth = getGrowth(state);
  const beforeClosed = countClosedPoints(state);
  const beforeLevel = getLevel(beforeGrowth).level;
  const task = p.taskId ? state.tasks.find((t) => t.id === p.taskId) : null;
  state = {
    ...state,
    focusSessions: [
      ...(state.focusSessions || []),
      {
        id: `focus-${now}-${Math.random().toString(36).slice(2, 6)}`,
        finishedAt: now,
        seconds: p.seconds,
        taskId: p.taskId,
        taskTitle: p.taskTitle || '自由专注',
      },
    ],
  };
  let completedNow = false;
  if (completeTask && p.taskId && task && !task.done) {
    state = setTaskDone(state, p.taskId, true);
    completedNow = true;
  }
  persist();
  const afterGrowth = getGrowth(state);
  const afterLevel = getLevel(afterGrowth).level;
  let message;
  if (completedNow) {
    message = `任务完成！+${afterGrowth - beforeGrowth} 成长值`;
    const closed = countClosedPoints(state) - beforeClosed;
    if (closed > 0) message += `，还闭环了 ${closed} 个要点！`;
    if (afterLevel > beforeLevel) message += ` 升到 Lv.${afterLevel}！`;
  } else if (completeTask && task?.done) {
    message = '这件事已经完成了，专注记录也留下啦。';
  } else {
    message = '这轮专注已记录。积少成多，下一轮见。';
  }
  resetTimer();
  render({ keepScroll: true });
  showToast(message);
}

function openResetDialog() {
  $('reset-dialog').showModal();
}

function handleClick(event) {
  const tabButton = event.target.closest?.('[data-tab]');
  if (tabButton) {
    goTab(tabButton.dataset.tab);
    return;
  }
  const el = event.target.closest?.('[data-action]');
  if (!el) return;
  const action = el.dataset.action;

  if (action === 'go-opportunity') {
    ui.highlightPointId = el.dataset.point || null;
    goTab('tasks');
    showToast('先拿下主线任务，再回来看看这道题。');
  } else if (action === 'go-practice') {
    const f = el.dataset.filter;
    ui.practiceFilter = VALID_FILTERS.has(f) ? f : 'all';
    ui.revealedCardId = null;
    goTab('practice');
  } else if (action === 'toggle-task') {
    toggleTask(el.dataset.task);
  } else if (action === 'start-focus') {
    startFocusFor(el.dataset.task);
  } else if (action === 'practice-filter') {
    ui.practiceFilter = el.dataset.filter;
    ui.revealedCardId = null;
    render({ keepScroll: true });
  } else if (action === 'reveal-card') {
    ui.revealedCardId = ui.revealedCardId === el.dataset.card ? null : el.dataset.card;
    render({ keepScroll: true });
  } else if (action === 'grade-card') {
    gradeCard(el.dataset.card, el.dataset.grade);
  } else if (action === 'reset-demo-view') {
    ui.practiceFilter = 'all';
    ui.revealedCardId = null;
    render({ keepScroll: true });
  } else if (action === 'timer-toggle') {
    if (timer.running) pauseTimer();
    else startTimer();
  } else if (action === 'timer-reset') {
    resetTimer();
    render({ keepScroll: true });
  } else if (action === 'timer-mode') {
    if (timer.running) return;
    if (timer.remaining !== timer.duration) {
      showToast('先重置这一轮，再切换时长。');
      return;
    }
    const next = Number(el.dataset.seconds);
    if (timer.modes.some((m) => m.seconds === next)) {
      timer.duration = next;
      timer.remaining = next;
      render({ keepScroll: true });
    }
  } else if (action === 'open-reset') {
    openResetDialog();
  } else if (action === 'finish-task') {
    applyFinish(true);
  } else if (action === 'finish-only') {
    applyFinish(false);
  }
}

function handleChange(event) {
  if (event.target?.id === 'focus-task') {
    state.focusTaskId = event.target.value || null;
    persist();
    render({ keepScroll: true });
  }
}

function setupEvents() {
  document.addEventListener('click', handleClick);
  document.addEventListener('change', handleChange);

  $('reset-dialog').addEventListener('close', (event) => {
    const dialog = event.currentTarget;
    const choice = dialog.returnValue;
    dialog.returnValue = '';
    if (choice !== 'confirm') return;
    state = buildInitialState(seedState, currentPack, Date.now());
    saveState(window.localStorage, state);
    resetTimer();
    ui.practiceFilter = 'all';
    ui.revealedCardId = null;
    ui.highlightPointId = null;
    render();
    showToast('已回到最初的示例周测。');
    window.scrollTo(0, 0);
  });

  $('finish-dialog').addEventListener('close', () => {
    // Esc / back gesture closes the modal without a button click: record-only.
    if (pendingFinish) applyFinish(false);
  });

  window.addEventListener('hashchange', () => {
    const next = tabFromHash();
    if (next === ui.tab) return;
    ui.tab = next;
    ui.revealedCardId = null;
    render();
    window.scrollTo(0, 0);
  });

  // Another phone tab (周测本 / 管理端) may update the same local record.
  // Re-read it so this document (including the iframe subpage) is not stale.
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY || !state) return;
    state = loadState(window.localStorage, seedState, currentPack, Date.now());
    render({ keepScroll: true });
  });
}

function showLoadError(error) {
  console.error(error);
  $('main').innerHTML = `
    <section class="screen">
      <header class="screen-head">
        <p class="eyebrow">加载失败</p>
        <h1 id="screen-title">没有读到本周时政数据</h1>
        <p class="screen-sub">请确认是通过 <code>npm start</code> 启动的本机地址打开，而不是直接双击 HTML 文件。</p>
      </header>
      <div class="deck-empty"><p>数据文件：<code>data/weekly-keywords.json</code></p></div>
    </section>`;
  $('xp-pill').innerHTML = '';
}

async function boot() {
  try {
    let data = globalThis.__SHIFEN_INLINE__?.weekly;
    if (!data) {
      const res = await fetch(new URL('../data/weekly-keywords.json', import.meta.url), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
    }
    packs = Array.isArray(data.packs) ? data.packs : [];
  } catch (err) {
    showLoadError(err);
    return;
  }
  currentPack = pickKeywordPack(packs, localDateKey(new Date()));
  state = loadState(window.localStorage, seedState, currentPack, Date.now());
  persist();
  ui.tab = tabFromHash();
  setupEvents();
  render();
  if (timer.running) updateTimerDisplay();
}

boot();
