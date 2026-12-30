/* ReinforcedExam 强化考试智能体 · 周测本（Android PWA）— the phone is the whole workbench. */

import { seedState } from './data.js';
import { getGrowth, getLevel, getPointStatuses, pickKeywordPack } from './core.js';
import { loadState, saveState, setTaskDone, STORAGE_KEY } from './state.js';
import {
  buildVisionDiagnosisMessages,
  parseDiagnosisResponse,
  applyDiagnosis,
  deepSeekChatUrl,
} from './ai.js';
import {
  normalizeSettings,
  SETTINGS_KEY,
  HISTORY_KEY,
  buildBackup,
  backupFileName,
  validateBackup,
  summaryFromState,
  upsertCycleHistory,
  loadHistory,
  saveHistory,
  buildKnowledgePrompt,
  normalizeGraphAssessment,
  buildMasteryOverview,
  buildSelfTestMessages,
  normalizeExamExtraction,
  normalizeScoreEstimate,
  normalizeExamReport,
  buildTodayMinimum,
  loadPractice,
  savePractice,
  addIssuesFromReport,
  reviewPracticeIssue,
  resolvePracticeIssue,
  emptyPractice,
  EBBINGHAUS_MINUTES,
} from './phone-core.js';
import {
  emptyStickyState, normalizeStickyState, loadStickyState, saveStickyState,
  buildStickyPack, applyStickyEvents, advanceSyncCursor,
} from './phone-sticky.js';

const $ = (id) => document.getElementById(id);
const VIEWS = ['capture', 'record', 'practice', 'learn', 'archive', 'backup'];
const MAX_PHOTOS = 12;
const MAX_SIDE = 1600;
const JPEG_QUALITY = 0.8;
const STANDALONE = Boolean(globalThis.__SHIFEN_STANDALONE__);
const AUTO_INPUT_IDS = ['test-name', 'politics-score', 'politics-full', 'chinese-score', 'chinese-full'];
const DIRTY_LISTEN_IDS = [...AUTO_INPUT_IDS, 'test-date'];

let state = null;
let history = [];
let settings = normalizeSettings();
let graph = null;
let packs = [];
let currentPack = null;
let activeView = 'capture';
let photos = [];
let photoSeq = 0;
let photoQueue = Promise.resolve();
let photoPending = 0;
let photoGeneration = 0;
let photoFailures = 0;
let busy = false;
let diagnoseAbort = null;
let learnStale = true;
let deferredInstallPrompt = null;
let selftestNode = null;
let selftestQuestions = [];
let dirtyFields = new Set();
let practice = emptyPractice();
let memoryIssue = null;
let archiveRecordKey = null;
let reanalyzeAbort = null;
let stickyState = emptyStickyState();
let stickyBusy = false;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function localDateIso(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function dateTimeLabel(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function setStatus(id, text, isError = false) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-error', Boolean(isError));
}

/* ---------- boot ---------- */

async function loadJson(url, fallback) {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return fallback;
    return await res.json();
  } catch {
    return fallback;
  }
}

function loadStoredSettings() {
  try {
    return normalizeSettings(JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || '{}'));
  } catch {
    return normalizeSettings();
  }
}

function persistSettings() {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      apiKey: settings.apiKey,
      model: settings.model,
      baseUrl: settings.baseUrl,
    }));
    return true;
  } catch {
    return false;
  }
}

function commitState(nextState, nextHistory, nextPractice, nextSticky) {
  const prevState = state;
  const prevHistory = history;
  if (!saveState(window.localStorage, nextState)) return false;
  if (!saveHistory(window.localStorage, nextHistory)) {
    // localStorage.setItem is atomic per key. Restore the old state so memory
    // never advertises a save that did not reach disk.
    saveState(window.localStorage, prevState);
    return false;
  }
  if (nextPractice !== undefined && !savePractice(window.localStorage, nextPractice)) {
    saveState(window.localStorage, prevState);
    saveHistory(window.localStorage, prevHistory);
    return false;
  }
  if (nextSticky !== undefined && !saveStickyState(window.localStorage, nextSticky)) {
    saveState(window.localStorage, prevState);
    saveHistory(window.localStorage, prevHistory);
    if (nextPractice !== undefined) savePractice(window.localStorage, practice);
    return false;
  }
  state = nextState;
  history = nextHistory;
  if (nextPractice !== undefined) practice = nextPractice;
  if (nextSticky !== undefined) stickyState = normalizeStickyState(nextSticky);
  return true;
}

function fillDiagnoseFormFromState() {
  if (!state) return;
  const cycle = state.cycle || {};
  const base = String(cycle.weekLabel || '').trim();
  $('test-name').value = base
    ? (base.endsWith('周测') ? base : `${base}周测`)
    : `${new Date().getMonth() + 1}月周测`;
  $('test-date').value = localDateIso(new Date());
  const byId = Object.fromEntries((cycle.scores || []).map((s) => [s.id, s]));
  $('politics-score').value = byId.politics?.score ?? '';
  $('politics-full').value = byId.politics?.full ?? 50;
  $('chinese-score').value = byId.chinese?.score ?? '';
  $('chinese-full').value = byId.chinese?.full ?? 120;
  dirtyFields.clear();
}

function fillSettingsForm() {
  $('api-key').value = settings.apiKey || '';
  $('api-key').type = 'password';
  $('toggle-key').setAttribute('aria-pressed', 'false');
  $('toggle-key').textContent = '显示';
  $('model').value = settings.model || 'deepseek-flash';
  $('base-url').value = 'https://api.deepseek.com';
}

async function boot() {
  setupEvents();
  registerServiceWorker();
  setupInstall();

  const inline = globalThis.__SHIFEN_INLINE__;
  const [graphData, weekly] = inline?.graph && inline?.weekly
    ? [inline.graph, inline.weekly]
    : await Promise.all([
      loadJson(new URL('../data/curriculum-graph.json', import.meta.url), { nodes: [] }),
      loadJson(new URL('../data/weekly-keywords.json', import.meta.url), { packs: [] }),
    ]);
  graph = graphData && Array.isArray(graphData.nodes) ? graphData : { nodes: [] };
  packs = Array.isArray(weekly?.packs) ? weekly.packs : [];
  currentPack = pickKeywordPack(packs, localDateIso(new Date()));

  state = loadState(window.localStorage, seedState, currentPack, Date.now());
  saveState(window.localStorage, state);
  history = loadHistory(window.localStorage);
  practice = loadPractice(window.localStorage);
  stickyState = loadStickyState(window.localStorage);
  if (state.cycle && state.cycle.isDemo !== true) {
    history = upsertCycleHistory(history, state, Date.now());
    saveHistory(window.localStorage, history);
  }
  settings = loadStoredSettings();
  persistSettings(); // pins the official origin and migrates deepseek-chat on old phones

  fillDiagnoseFormFromState();
  fillSettingsForm();
  renderStateViews();

  const initial = location.hash.replace(/^#/, '');
  switchView(VIEWS.includes(initial) ? initial : 'capture', true);
}

/* ---------- view switching and syncing ---------- */

function syncStateFromStorage() {
  state = loadState(window.localStorage, seedState, currentPack, Date.now());
  history = loadHistory(window.localStorage);
  if (state.cycle && state.cycle.isDemo !== true) {
    history = upsertCycleHistory(history, state, Date.now());
    saveHistory(window.localStorage, history);
  }
}

function switchView(name, initial = false) {
  if (!VIEWS.includes(name)) name = 'capture';
  activeView = name;
  for (const panel of document.querySelectorAll('.phone-view')) {
    panel.hidden = panel.dataset.view !== name;
  }
  for (const tab of document.querySelectorAll('.phone-nav-btn')) {
    const on = tab.dataset.viewTarget === name;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
  }

  if (name === 'record' || name === 'archive') {
    syncStateFromStorage();
    renderStateViews();
  }
  if (name === 'practice') {
    practice = loadPractice(window.localStorage);
    renderPractice();
  }
  if (name === 'learn' && learnStale) {
    loadLearnFrame();
    learnStale = false;
  }
  if (name === 'learn') window.requestAnimationFrame(fitLearnFrame);
  if (!initial) {
    window.history.replaceState(null, '', `${location.pathname}${location.search}#${name}`);
    window.scrollTo(0, 0);
  }
}

function loadLearnFrame() {
  const frame = $('learn-frame');
  const studentHtml = globalThis.__SHIFEN_STUDENT_HTML__;
  if (typeof studentHtml === 'string' && studentHtml) {
    frame.removeAttribute('src');
    frame.srcdoc = studentHtml;
  } else {
    frame.src = `./index.html?from=phone-${Date.now()}`;
  }
}

function fitLearnFrame() {
  if (activeView !== 'learn') return;
  const frame = $('learn-frame');
  const nav = document.querySelector('.phone-nav');
  if (!frame || !nav) return;
  const frameTop = frame.getBoundingClientRect().top;
  const navTop = nav.getBoundingClientRect().top;
  // Keep the iframe's own bottom tabs above our fixed bottom navigation so
  // both the student page and the hand back to 拍卷 remain tappable.
  const height = Math.max(280, Math.floor(navTop - frameTop - 12));
  frame.style.height = `${height}px`;
}

function setupEvents() {
  for (const tab of document.querySelectorAll('.phone-nav-btn')) {
    tab.addEventListener('click', () => switchView(tab.dataset.viewTarget));
    tab.addEventListener('keydown', (event) => {
      const tabs = [...document.querySelectorAll('.phone-nav-btn')];
      const i = tabs.indexOf(tab);
      let next = -1;
      if (event.key === 'ArrowRight') next = (i + 1) % tabs.length;
      if (event.key === 'ArrowLeft') next = (i + tabs.length - 1) % tabs.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = tabs.length - 1;
      if (next >= 0) {
        event.preventDefault();
        tabs[next].focus();
        switchView(tabs[next].dataset.viewTarget);
      }
    });
  }

  $('camera-input').addEventListener('change', handlePhotoInput);
  $('album-input').addEventListener('change', handlePhotoInput);
  for (const id of DIRTY_LISTEN_IDS) {
    $(id).addEventListener('input', () => dirtyFields.add(id));
  }
  $('photo-list').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-remove-photo]');
    if (!button) return;
    photos = photos.filter((p) => String(p.id) !== button.dataset.removePhoto);
    renderPhotos();
    setStatus('photo-status', '照片已移除。');
  });
  $('diagnose-form').addEventListener('submit', handleDiagnoseSubmit);
  $('diagnose-cancel').addEventListener('click', () => diagnoseAbort?.abort());
  $('result-record-btn').addEventListener('click', () => switchView('record'));
  $('result-report-btn').addEventListener('click', () => {
    if (state?.cycle?.id) openArchiveRecord(state.cycle.id);
  });
  $('focus-action-btn').addEventListener('click', activateTodayMinimum);
  $('sticky-sync-btn').addEventListener('click', runStickySync);
  $('task-list').addEventListener('change', handleTaskToggle);
  $('view-practice').addEventListener('click', handlePracticeClick);
  $('archive-list').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-open-archive]');
    if (!button) return;
    try {
      openArchiveRecord(button.dataset.openArchive);
    } catch (error) {
      window.alert(`打开这份试卷失败：${error?.message || error}`);
    }
  });
  $('graph-nodes').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-selftest-node]');
    if (button) startGraphSelfTest(button.dataset.selftestNode);
  });
  $('settings-form').addEventListener('submit', handleSettingsSubmit);
  $('test-connection').addEventListener('click', handleTestConnection);
  $('toggle-key').addEventListener('click', () => {
    const input = $('api-key');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('toggle-key').setAttribute('aria-pressed', String(show));
    $('toggle-key').textContent = show ? '隐藏' : '显示';
    $('toggle-key').setAttribute('aria-label', show ? '隐藏 API Key' : '显示 API Key');
  });

  $('backup-share-btn').addEventListener('click', handleShareBackup);
  $('backup-download-btn').addEventListener('click', handleDownloadBackup);
  $('restore-input').addEventListener('change', handleRestore);
  $('install-btn').addEventListener('click', handleInstallClick);
  $('install-help-btn').addEventListener('click', () => {
    const help = $('install-help');
    help.hidden = !help.hidden;
  });
  $('selftest-x').addEventListener('click', closeSelfTest);
  $('selftest-dialog').addEventListener('close', () => { selftestNode = null; selftestQuestions = []; });
  $('selftest-pass').addEventListener('click', () => finishSelfTest(true));
  $('selftest-fail').addEventListener('click', () => finishSelfTest(false));
  $('archive-dialog-x').addEventListener('click', () => $('archive-dialog').close());
  $('archive-dialog-body').addEventListener('click', (event) => {
    if (event.target.closest('#archive-reanalyze')) openReanalyzeDialog();
    if (event.target.closest('#archive-delete')) deleteArchiveRecord();
  });
  $('reanalyze-preset').addEventListener('change', applyReanalyzePreset);
  $('reanalyze-run').addEventListener('click', handleReanalyzeSubmit);
  $('reanalyze-cancel').addEventListener('click', () => {
    if (reanalyzeAbort) reanalyzeAbort.abort();
    else $('reanalyze-dialog').close();
  });
  $('reanalyze-x').addEventListener('click', () => {
    if (reanalyzeAbort) reanalyzeAbort.abort();
    else $('reanalyze-dialog').close();
  });
  $('memory-dialog-x').addEventListener('click', () => $('memory-dialog').close());
  $('memory-good').addEventListener('click', () => rateMemory('good'));
  $('memory-hard').addEventListener('click', () => rateMemory('hard'));
  $('memory-again').addEventListener('click', () => rateMemory('again'));
  $('memory-dialog').addEventListener('close', () => { memoryIssue = null; });

  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY || event.key === HISTORY_KEY || event.key === null) {
      syncStateFromStorage();
      renderStateViews();
    }
  });
  window.addEventListener('resize', () => {
    if (activeView === 'learn') fitLearnFrame();
  });
}

/* ---------- photo capture / compression ---------- */

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('这张照片无法读取，换一张 JPG/PNG 再试。'));
    };
    image.src = objectUrl;
  });
}

async function compressPhoto(file) {
  const image = await loadImage(file);
  const naturalW = image.naturalWidth || image.width;
  const naturalH = image.naturalHeight || image.height;
  if (!naturalW || !naturalH) throw new Error('这张照片尺寸异常。');
  const scale = Math.min(1, MAX_SIDE / Math.max(naturalW, naturalH));
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('这个浏览器不支持图片压缩，请换 Chrome 打开。');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  if (!/^data:image\/jpeg;base64,/.test(dataUrl)) throw new Error('这张照片转 JPEG 失败。');
  return {
    id: ++photoSeq,
    dataUrl,
    name: String(file.name || `照片${photoSeq}`).slice(-80),
    width,
    height,
    bytes: Math.round(dataUrl.length * 0.75),
    capturedAt: Number.isFinite(file.lastModified) && file.lastModified > 0 ? file.lastModified : Date.now(),
  };
}

async function handlePhotoInput(event) {
  const input = event.currentTarget;
  const files = [...(input.files || [])];
  input.value = '';
  if (busy) {
    setStatus('photo-status', '正在诊断，等这次完成后再换照片。', true);
    return;
  }
  queuePhotoFiles(files);
}

function queuePhotoFiles(files) {
  if (!files.length) return;
  if (photoPending === 0) photoFailures = 0;
  const gen = photoGeneration;
  photoPending += files.length;
  setStatus('photo-status', `正在压缩 ${photoPending} 张照片…`);
  photoQueue = photoQueue
    .then(() => compressPhotoBatch(files, gen))
    .catch((error) => {
      console.error(error);
      setStatus('photo-status', error.message || '照片处理失败。', true);
    });
}

async function compressPhotoBatch(files, gen) {
  let failed = 0;
  for (const file of files) {
    if (gen !== photoGeneration) {
      photoPending = Math.max(0, photoPending - 1);
      continue;
    }
    if (photos.length >= MAX_PHOTOS) {
      failed++;
      photoFailures++;
      photoPending = Math.max(0, photoPending - 1);
      continue;
    }
    let compressed;
    try {
      compressed = await compressPhoto(file);
    } catch (error) {
      failed++;
      photoFailures++;
      photoPending = Math.max(0, photoPending - 1);
      if (gen === photoGeneration) {
        setStatus('photo-status', error.message || '照片处理失败。', true);
      }
      continue;
    }
    photoPending = Math.max(0, photoPending - 1);
    if (gen !== photoGeneration) continue;
    if (photos.length >= MAX_PHOTOS) {
      failed++;
      photoFailures++;
      continue;
    }
    const firstPhoto = photos.length === 0;
    photos.push(compressed);
    if (firstPhoto) {
      // 日期按拍照日期，而不是周测卷面日期；名称与分数先留空，等 DeepSeek 从照片识别。
      const taken = new Date(compressed.capturedAt);
      if (!Number.isNaN(taken.getTime())) $('test-date').value = localDateIso(taken);
      dirtyFields.delete('test-date');
      for (const id of AUTO_INPUT_IDS) {
        if (!dirtyFields.has(id)) $(id).value = '';
      }
    }
    renderPhotos();
    if (gen === photoGeneration) {
      if (photoPending > 0) {
        setStatus('photo-status', `已选 ${photos.length} 张，正在压缩剩余 ${photoPending} 张…`);
      }
    }
  }
  if (gen !== photoGeneration) return;
  if (photoPending > 0) {
    setStatus('photo-status', `已选 ${photos.length} 张，正在压缩剩余 ${photoPending} 张…`);
  } else if (failed > 0 || photoFailures > 0) {
    const count = Math.max(failed, photoFailures);
    setStatus('photo-status', `已选 ${photos.length} 张；有 ${count} 张照片无法读取，换一张再试。`, true);
  } else if (photos.length >= MAX_PHOTOS) {
      setStatus('photo-status', `最多 ${MAX_PHOTOS} 张，已经放满；可以移除一张再换。`);
  } else if (photos.length > 0) {
    setStatus('photo-status', `已选 ${photos.length} 张照片；准备好了，就点“让 DeepSeek 帮我看看”。`);
  } else {
    setStatus('photo-status', '还没有可用的照片。');
  }
}

function renderPhotos() {
  $('photo-count').textContent = `${photos.length} / ${MAX_PHOTOS} 张`;
  $('photo-list').innerHTML = photos.map((p, index) => `
    <li class="photo-item">
      <img src="${p.dataUrl}" alt="第 ${index + 1} 张照片：${esc(p.name)}">
      <button class="photo-remove" type="button" data-remove-photo="${p.id}"
              aria-label="移除第 ${index + 1} 张照片">×</button>
    </li>`).join('');
}

/* ---------- rendering state ---------- */

function renderHero() {
  const cycle = state.cycle || {};
  $('hero-week').textContent = cycle.weekLabel ? `本周应援手记 · ${cycle.weekLabel}` : 'ReinforcedExam · 应援团周测本';
  $('hero-headline').textContent = cycle.headline ? `今天也为你应援！${cycle.headline}` : '今天也为你应援！先看清已经做到的，再走好下一小步。';
  $('hero-praise').textContent = cycle.praise ? `应援团留言：${cycle.praise}` : '不用急着否定自己。先看看，这张卷子里你已经做对了什么。';
  const growth = getGrowth(state) || 0;
  const level = getLevel(growth).level;
  const tasks = Array.isArray(state.tasks) ? state.tasks : [];
  const done = tasks.filter((t) => t.done).length;
  const parts = [];
  parts.push(`<span class="phone-hero-stat"><b>Lv.${esc(level)}</b> · 成长 ${esc(growth)}</span>`);
  parts.push(`<span class="phone-hero-stat">本周任务 <b>${esc(done)}/${esc(tasks.length)}</b></span>`);
  if (state.cycle?.scores?.length) {
    parts.push(`<span class="phone-hero-stat">${state.cycle.scores.map((s) => `${esc(s.name)} <b>${s.estimated ? '≈' : ''}${esc(s.score)}</b>`).join(' · ')}${state.cycle.scores.some((s) => s.estimated) ? ' · AI 估分' : ''}</span>`);
  }
  $('hero-stats').innerHTML = parts.join('');
}

function mainTask() {
  const tasks = Array.isArray(state.tasks) ? state.tasks : [];
  return tasks.find((t) => !t.done && t.tier === 'main')
    || tasks.find((t) => !t.done)
    || null;
}

function activateTodayMinimum() {
  const action = buildTodayMinimum({ state, practice, now: Date.now() });
  if (action.kind === 'memory') {
    openMemoryDialog(action.actionId);
    return;
  }
  if (action.kind === 'selftest') {
    startGraphSelfTest(action.actionId);
    return;
  }
  if (action.kind === 'capture') {
    switchView('capture');
    return;
  }
  if (action.kind === 'done') {
    switchView('practice');
    return;
  }
  if (action.kind === 'task') {
    const task = (state.tasks || []).find((t) => t.id === action.actionId);
    if (!task || task.done) return;
    const next = setTaskDone(state, task.id, true);
    const nextHistory = upsertCycleHistory(history, next, Date.now());
    if (!commitState(next, nextHistory)) {
      setStatus('focus-status', '保存失败：本机存储空间不足，任务状态没有改变。', true);
      return;
    }
    learnStale = true;
    renderStateViews();
    const reward = Number(task.reward) || 10;
    const message = `已记下完成：${task.title || '今天的主线任务'}。成长值 +${reward}，今天可以收工了。`;
    setStatus('focus-status', message);
    setStatus('graph-status', message);
  }
}

function renderRecord() {
  const tasks = Array.isArray(state.tasks) ? state.tasks : [];
  const growth = getGrowth(state) || 0;
  const level = getLevel(growth).level;
  const points = getPointStatuses(state) || [];
  const closed = points.filter((p) => p.closed).length;
  const reviews = state.reviews || {};
  const reviewed = Object.keys(reviews).length;
  const sessions = Array.isArray(state.focusSessions) ? state.focusSessions : [];
  const focusSeconds = sessions.reduce((sum, s) => sum + (Number(s.seconds) || 0), 0);
  const focusMinutes = Math.round(focusSeconds / 60);
  const done = tasks.filter((t) => t.done).length;

  $('record-stats').innerHTML = `
    <div class="phone-metric"><strong>Lv.${esc(level)}</strong><span>成长等级</span></div>
    <div class="phone-metric"><strong>${esc(done)}/${esc(tasks.length)}</strong><span>本周任务</span></div>
    <div class="phone-metric"><strong>${esc(closed)}/${esc(points.length)}</strong><span>要点闭环</span></div>
    <div class="phone-metric"><strong>${esc(focusMinutes)}<small>m</small></strong><span>专注时间</span></div>`;

  const minimum = buildTodayMinimum({ state, practice, now: Date.now() });
  $('focus-eyebrow').textContent = minimum.eyebrow;
  $('focus-task-title').textContent = minimum.title;
  $('focus-task-detail').textContent = minimum.detail;
  $('focus-task-why').textContent = minimum.why;
  const minimumButton = $('focus-action-btn');
  minimumButton.hidden = false;
  minimumButton.textContent = minimum.cta;
  minimumButton.dataset.minimumKind = minimum.kind;
  minimumButton.dataset.minimumId = minimum.actionId;
  minimumButton.setAttribute('aria-label', `${minimum.cta.replace(' →', '')}：${minimum.title}`);

  $('task-progress').textContent = `已完成 ${done} / ${tasks.length}`;
  if (!tasks.length) {
    $('task-list').innerHTML = '<li><p class="phone-empty">这周还没有排任务。先拍一张最近的卷子，我们从那里慢慢看。</p></li>';
  } else {
    $('task-list').innerHTML = tasks.map((t) => `
      <li class="task-item ${t.done ? 'is-done' : ''}">
        <label>
          <input type="checkbox" data-task-id="${esc(t.id)}" ${t.done ? 'checked' : ''}>
          <span class="task-copy">
            <span class="task-title">${t.tier === 'main' ? '<span class="task-badge">本周主线</span>' : ''}${esc(t.title || '完成一项小练习')}</span>
            <span class="task-meta">${esc(t.detail || '')} · ${taskMinutes(t)} 分钟 · +${taskReward(t)} 成长</span>
          </span>
        </label>
      </li>`).join('');
  }

  $('learning-record-copy').textContent = `已完成任务 ${done}/${tasks.length} · 卡片复习 ${reviewed} 条 · 番茄 ${sessions.length} 次、专注 ${focusMinutes} 分钟。做过的每一步都留在这里，不用靠想起来证明。`;
  renderGraph();
  renderTrainingPlan();
}

function renderTrainingPlan() {
  const plan = state.cycle?.examReport?.trainingPlan || [];
  const card = $('training-card');
  if (!plan.length) {
    card.hidden = true;
    $('training-plan-list').innerHTML = '';
    return;
  }
  card.hidden = false;
  $('training-plan-list').innerHTML = plan.map((d) => `
    <li class="plan-item">
      <span class="plan-day">第<br>${esc(d.day)}天</span>
      <div class="plan-body">
        <span class="plan-title">${esc(d.title || '训练')}</span>
        ${d.detail ? `<span class="plan-detail">${esc(d.detail)}</span>` : ''}
      ${d.check ? `<span class="plan-check">检查：${esc(d.check)} · ${esc(d.minutes || 15)} 分钟</span>` : `<span class="plan-check">${esc(d.minutes || 15)} 分钟</span>`}
      </div>
    </li>`).join('');
}

function taskMinutes(task) { return Number(task.minutes) || 15; }
function taskReward(task) { return Number(task.reward) || 10; }

function renderMasteryBoard(mastery) {
  const c = mastery.counts || {};
  $('mastery-counts').innerHTML = `
    <span class="mastery-count is-mastered"><b>${esc(c.mastered || 0)}</b> 确定会</span>
    <span class="mastery-count is-weak"><b>${esc(c.weak || 0)}</b> 不会</span>
    <span class="mastery-count is-untested"><b>${esc(c.untested || 0)}</b> 待测</span>`;
  $('mastery-board').innerHTML = ['chinese', 'politics'].map((subject) => {
    const items = mastery.items.filter((item) => item.subject === subject);
    if (!items.length) return '';
    const count = mastery.bySubject?.[subject] || {};
    const label = subject === 'chinese' ? '语文' : '道法';
    const blocks = [
      ['mastered', '确定会'],
      ['weak', '不会'],
      ['untested', '待测'],
    ].map(([status, statusLabel]) => {
      const group = items.filter((item) => item.status === status);
      if (!group.length) return '';
      const rows = group.map((item) => `
        <li class="mastery-row is-${status}" data-mastery-status="${status}">
          <span class="mastery-state-pill">${statusLabel}</span>
          <span class="mastery-row-copy"><strong>${esc(item.title)}</strong>${status !== 'untested' && (item.evidence || item.selfTest)
            ? `<small>${esc(item.evidence || '')}${item.selfTest ? `${item.evidence ? ' · ' : ''}自测${item.selfTest.passed ? '通过' : '未通过'}` : ''}</small>` : ''}</span>
        </li>`).join('');
      return `<div class="mastery-state-group is-${status}">
        <div class="mastery-state-head"><span>${statusLabel}</span><b>${group.length}</b></div>
        <ul class="mastery-rows">${rows}</ul>
      </div>`;
    }).join('');
    return `<section class="mastery-group" data-mastery-subject="${subject}">
      <h4>${label}<span>确定会 ${esc(count.mastered || 0)} · 不会 ${esc(count.weak || 0)} · 待测 ${esc(count.untested || 0)}</span></h4>
      ${blocks}
    </section>`;
  }).join('');
}

function renderGraph() {
  const ga = state.cycle?.graphAssessment;
  const hasData = Boolean(ga && ((ga.checks || []).length || (ga.questions || []).length));
  $('graph-empty').hidden = hasData;
  $('graph-panel').hidden = !hasData;
  if (!hasData) {
    $('graph-kicker').textContent = ga ? '本轮没有图谱数据' : '等待诊断';
    if (ga) {
      $('graph-empty').textContent = '这次 DeepSeek 没有返回可用的逐题分类。可以重新诊断一次；旧记录没有被改动。';
    } else {
      $('graph-empty').textContent = '还没有图谱扫描。拍一张试卷让 DeepSeek 查看，系统会自动统计题号、学科、错因和知识点。';
    }
    return;
  }

  const by = ga.bySubject || {};
  $('graph-kicker').textContent = `${ga.totalQuestions || 0} 题 · 失分 ${ga.totalLost || 0}`;
  const summaryBits = [];
  if (by.politics?.lost) summaryBits.push(`<span>道法失分 <b>−${esc(by.politics.lost)}</b></span>`);
  if (by.chinese?.lost) summaryBits.push(`<span>语文失分 <b>−${esc(by.chinese.lost)}</b></span>`);
  if (by.other?.lost) summaryBits.push(`<span>其他失分 <b>−${esc(by.other.lost)}</b></span>`);
  const errorTypes = Object.entries(ga.errorTypes || {}).sort((a, b) => b[1] - a[1]);
  if (errorTypes[0]) summaryBits.push(`<span>最常出错：${esc(errorTypes[0][0])} ×${errorTypes[0][1]}</span>`);
    $('graph-summary').innerHTML = summaryBits.join('') || '<span>本轮没有锁定失分数字</span>';
  renderMasteryBoard(buildMasteryOverview(graph || { nodes: [] }, ga));

  const nodes = (ga.topNodes || []).slice(0, 4);
  $('graph-nodes').innerHTML = nodes.map((n) => `
    <li class="graph-node">
      <span class="graph-node-tag">${esc(n.subjectLabel || '')} · ${esc(n.cluster || '')}${n.hits > 1 ? ` · 命中 ${esc(n.hits)} 次` : ''}</span>
      <div class="graph-node-top">
        <span class="graph-node-title">${esc(n.title || n.nodeId || '')}</span>
        ${Number(n.lost) > 0 ? `<span class="graph-node-lost">−${esc(n.lost)} 分</span>` : ''}
      </div>
      ${n.reason ? `<p class="graph-node-reason">${esc(n.reason)}</p>` : ''}
      ${n.evidence ? `<p class="graph-node-evidence">证据：${esc(n.evidence)}</p>` : ''}
      ${n.selfTest ? `<p class="graph-selftest-tag">${n.selfTest.passed ? '自测通过 · 等下次周测复验' : '自测还没过 · 回到复习要点再做一次'}</p>` : ''}
      <button class="phone-btn phone-btn--quiet graph-self-btn" type="button" data-selftest-node="${esc(n.nodeId)}">${n.selfTest?.passed ? '再测一次' : '1 分钟自测'}</button>
    </li>`).join('');
    if (!nodes.length) $('graph-nodes').innerHTML = '<li class="phone-empty">有逐题统计，但还没锁定考点节点。</li>';

  const questions = ga.questions || [];
  $('question-details').hidden = !questions.length;
  if (questions.length) {
    $('question-summary').textContent = `逐题分类统计 · ${questions.length} 题 · 合计失分 ${ga.totalLost || 0}`;
    const conf = { high: '高把握', medium: '中把握', low: '待确认' };
    $('question-list').innerHTML = questions.map((q) => `
      <li><strong>${esc(q.number)}</strong> · ${esc(q.subjectLabel)}${q.type ? ` · ${esc(q.type)}` : ''}
        ${Number(q.lost) > 0 ? ` · 失 ${esc(q.lost)} 分` : ''}
        ${q.maxScore ? `（满分 ${esc(q.maxScore)}）` : ''}
        <small>${q.errorType ? `错因：${esc(q.errorType)} · ` : ''}${conf[q.confidence] || conf.medium}</small>
      </li>`).join('');
  }
}

function renderArchive() {
  const list = $('archive-list');
  const empty = $('archive-empty');
  if (!history.length) {
    empty.hidden = false;
    list.innerHTML = '';
    return;
  }
  empty.hidden = true;
  list.innerHTML = history.map((r) => {
    const title = r.examTitle || r.weekLabel || r.testName || '周测';
    const dateLabel = r.examDate || r.testDateLabel || r.weekLabel || '';
    const scores = (r.scores || []).map((s) => `${esc(s.name)} ${s.estimated ? '≈' : ''}${esc(s.score)}/${esc(s.full)}`).join(' · ');
    const ga = r.graph || null;
    const topGraph = ga?.topNodes?.slice(0, 3).map((n) => `<li>${esc(n.title)}（失 ${esc(n.lost)} 分）</li>`).join('') || '';
    return `
      <article class="archive-card">
        <div class="archive-top"><span>${esc(dateLabel)}</span><span>${esc(dateTimeLabel(r.savedAt))}</span></div>
        <h3>${esc(title)}</h3>
        <p class="archive-headline">${esc(r.headline || '')}</p>
        <div class="archive-facts">
          ${scores ? `<span class="archive-fact">${scores}</span>` : ''}
          <span class="archive-fact">任务 ${esc(r.taskDone || 0)}/${esc(r.taskTotal || 0)}</span>
          <span class="archive-fact">成长 ${esc(r.growth || 0)}</span>
          ${ga ? `<span class="archive-fact">失分扫描 ${esc(ga.totalQuestions || 0)} 题 · −${esc(ga.totalLost || 0)}</span>` : ''}
        </div>
        <div class="archive-actions">
          <button class="phone-btn phone-btn--primary" type="button" data-open-archive="${esc(r.cycleId || r.savedAt)}">打开试卷详细分析 →</button>
        </div>
        <details class="phone-details archive-summary-details">
          <summary>展开摘要（最大机会、图谱热区）</summary>
          <div class="archive-more">
            ${r.praise ? `<p>${esc(r.praise)}</p>` : ''}
            ${r.opportunity?.title ? `<p><strong>最大提升机会：</strong>${esc(r.opportunity.title)}${r.opportunity.evidence ? `（${esc(r.opportunity.evidence)}）` : ''}</p>` : ''}
            ${topGraph ? `<p><strong>图谱热区：</strong></p><ul>${topGraph}</ul>` : ''}
            <p>卡片复习 ${esc(r.reviewedCards || 0)} 条 · 番茄 ${esc(r.focusSessions || 0)} 次 · ${esc(Math.round((r.focusSeconds || 0) / 60))} 分钟</p>
          </div>
        </details>
      </article>`;
  }).join('');
}

const PHOTO_DB = 'shifen-phone-photos-v1';

function openPhotoDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('no indexedDB')); return; }
    const request = window.indexedDB.open(PHOTO_DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('exams')) request.result.createObjectStore('exams');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveExamPhotos(cycleId, list) {
  if (!cycleId || !list?.length) return;
  try {
    const db = await openPhotoDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('exams', 'readwrite');
      tx.objectStore('exams').put({
        cycleId, savedAt: Date.now(),
        photos: list.map((p) => ({ dataUrl: p.dataUrl, width: p.width, height: p.height, name: p.name })),
      }, cycleId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Archive photos are a local bonus; the report text is already saved.
  }
}

async function loadExamPhotos(cycleId) {
  if (!cycleId) return [];
  try {
    const db = await openPhotoDb();
    const result = await new Promise((resolve, reject) => {
      const tx = db.transaction('exams', 'readonly');
      const request = tx.objectStore('exams').get(cycleId);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return Array.isArray(result?.photos) ? result.photos.filter((p) => typeof p.dataUrl === 'string'
      && p.dataUrl.startsWith('data:image/jpeg;base64,')) : [];
  } catch {
    return [];
  }
}

async function deleteExamPhotos(cycleId) {
  if (!cycleId) return;
  try {
    const db = await openPhotoDb();
    await new Promise((resolve) => {
      const tx = db.transaction('exams', 'readwrite');
      tx.objectStore('exams').delete(cycleId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
    db.close();
  } catch {
    // A missing photo cache must not block deleting the archive record itself.
  }
}

function reportSubList(title, items) {
  const list = (Array.isArray(items) ? items : []).filter((s) => typeof s === 'string' && s.trim());
  if (!list.length) return '';
  return `<div class="report-sub"><h4>${esc(title)}</h4><ul>${list.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>`;
}

function openArchiveRecord(key) {
  const record = history.find((r) => (r.cycleId || r.savedAt) === key || r.cycleId === key);
  if (!record) return;
  archiveRecordKey = record.cycleId || record.savedAt || key;
  const title = record.examTitle || record.weekLabel || record.testName || '试卷';
  const date = record.examDate || record.testDateLabel || '';
  $('archive-dialog-title').textContent = date ? `${title} · ${date}` : title;
  $('archive-dialog-meta').textContent = `已录入的试卷 · 保存于 ${dateTimeLabel(record.savedAt)}`;
  const out = [];
  out.push('<div class="report-block" id="archive-dialog-photos"><p class="phone-hint">正在读取本地保存的试卷照片…</p></div>');
  if (Array.isArray(record.scores) && record.scores.length) {
    out.push(`<div class="report-scores">${record.scores.map((s) => `<span class="report-chip">${esc(s.name)} ${s.estimated ? '≈' : ''}${esc(s.score)}/${esc(s.full)}${s.estimated ? ' · AI 估分' : ''}</span>`).join('')}</div>`);
  }
  if (record.headline) out.push(`<section class="report-block"><h3>${esc(record.headline)}</h3>${record.praise ? `<p class="phone-copy">${esc(record.praise)}</p>` : ''}</section>`);
  const report = record.report;
  if (report) {
    if (report.summary) out.push(`<section class="report-block"><p class="phone-eyebrow">整张卷详细分析</p><h3>总体诊断</h3><p class="phone-copy">${esc(report.summary)}</p></section>`);
    for (const s of report.sections || []) {
      out.push(`<div class="report-sub"><h4>${esc(s.name || '板块')}</h4><p>${esc(s.analysis || '')}</p>${s.advice ? `<p><strong>建议：</strong>${esc(s.advice)}</p>` : ''}</div>`);
    }
    if (report.questionNotes?.length) {
      out.push(`<details class="phone-details"><summary>逐题详细分析 · ${report.questionNotes.length} 题</summary><ol class="question-list">${report.questionNotes.map((q) => `<li><strong>${esc(q.number)}${q.type ? ` · ${esc(q.type)}` : ''}</strong><p>${esc(q.analysis || '')}</p>${q.advice ? `<p>建议：${esc(q.advice)}</p>` : ''}</li>`).join('')}</ol></details>`);
    }
    const arg = report.argumentation || {};
    if (arg.overview || arg.problems?.length || arg.advice?.length) {
      out.push(`<section class="report-block"><p class="phone-eyebrow">重点</p><h3>论述题专项分析</h3>${arg.overview ? `<p class="phone-copy">${esc(arg.overview)}</p>` : ''}${reportSubList('问题', arg.problems)}${reportSubList('怎么练', arg.advice)}</section>`);
    }
    const essay = report.essay || {};
    if (essay.overview || essay.strengths?.length || essay.problems?.length || essay.advice?.length || essay.rewrite) {
      out.push(`<section class="report-block"><p class="phone-eyebrow">重点</p><h3>作文专项分析</h3>${essay.overview ? `<p class="phone-copy">${esc(essay.overview)}</p>` : ''}${reportSubList('已写好', essay.strengths)}${reportSubList('待改', essay.problems)}${reportSubList('怎么改', essay.advice)}${essay.rewrite ? `<div class="report-sub"><h4>改写示例</h4><p>${esc(essay.rewrite)}</p></div>` : ''}</section>`);
    }
    if (report.trainingPlan?.length) {
      out.push(`<section class="report-block"><p class="phone-eyebrow">后续训练计划</p><h3>接下来几天</h3><ol class="plan-list">${report.trainingPlan.map((d) => `<li class="plan-item"><span class="plan-day">第<br>${esc(d.day)}天</span><div class="plan-body"><span class="plan-title">${esc(d.title || '训练')}</span>${d.detail ? `<span class="plan-detail">${esc(d.detail)}</span>` : ''}<span class="plan-check">确认：${esc(d.check || '完成后打勾')} · ${esc(d.minutes || 15)} 分钟</span></div></li>`).join('')}</ol></section>`);
    }
  } else {
    if (record.opportunity?.title) out.push(`<section class="report-block"><p class="phone-eyebrow">最大提升机会</p><h3>${esc(record.opportunity.title)}</h3><p class="phone-copy">${esc(record.opportunity.evidence || '')}</p></section>`);
    out.push('<div class="report-block"><p class="phone-empty">这份记录来自旧版本，还没有详细试卷分析；分数、任务和图谱摘要仍可查看。</p></div>');
  }
  const issueRows = practice.issues.filter((i) => i.sourceCycleId === record.cycleId);
  if (issueRows.length) {
    out.push(`<section class="report-block"><p class="phone-eyebrow">问题记录</p><h3>这张卷发现的问题</h3><ul class="question-list">${issueRows.map((i) => `<li>${i.status === 'resolved' ? '✓ ' : '○ '}${esc(i.title)}${i.evidence ? ` · ${esc(i.evidence)}` : ''}</li>`).join('')}</ul></section>`);
  }
  out.push('<div class="report-actions"><button class="phone-btn phone-btn--primary" id="archive-reanalyze" type="button">用新 prompt 重新分析</button><button class="phone-btn phone-btn--quiet" id="archive-delete" type="button">删除这份档案</button></div>');
  $('archive-dialog-body').innerHTML = out.join('');
  $('archive-dialog').showModal();
  if (record.cycleId) {
    loadExamPhotos(record.cycleId).then((photos) => {
      const box = $('archive-dialog-photos');
      if (!box) return;
      if (!photos.length) {
        box.innerHTML = '<p class="phone-hint">这份试卷没有本地照片（照片不进入备份；旧记录或首次保存前无缩略图）。</p>';
        return;
      }
      box.innerHTML = `<p class="phone-hint">保存的试卷照片 · ${photos.length} 张（仅存在本机）</p><div class="report-photos">${photos.map((p, i) => `<figure class="report-photo"><img src="${p.dataUrl}" alt="第 ${i + 1} 张试卷照片" loading="lazy"><figcaption>第 ${i + 1} 张</figcaption></figure>`).join('')}</div>`;
    });
  }
}

const REANALYZE_PRESETS = {
  essay: '这次重点分析作文：按审题立意、选材、结构、语言逐段指出具体问题；给一个可以直接采用的升格提纲、开头与结尾改写，以及 3 天的作文训练。其他板块简要带过，但仍按原 JSON 完整结构输出。',
  argument: '这次重点分析论述类文本和论述题：梳理每道论述题的论点、论据、论证关系和答题结构，指出我的答案缺哪一步，并给出可重新作答的提纲和 3 天训练。其他板块简要带过，但仍按原 JSON 完整结构输出。',
  basic: '这次重点分析基础题：逐题检查默写错字、文言实词、文言翻译和名著常识，找出最可惜的失分点，给出每天 15 分钟的记忆与纠错安排。论述和作文只做简短提醒，但仍按原 JSON 完整结构输出。',
  sprint: '这次改成提分冲刺：从卷面里只选一个最快能拿回分数的机会，把训练计划压缩成每天不超过 20 分钟、5 天内可检查的动作。分析要更短、更直接，但仍按原 JSON 完整结构输出。',
};

function applyReanalyzePreset() {
  const value = $('reanalyze-preset').value;
  if (value === 'custom') {
    $('reanalyze-prompt').value = '';
    $('reanalyze-prompt').focus();
    return;
  }
  $('reanalyze-prompt').value = REANALYZE_PRESETS[value] || '';
}

function openReanalyzeDialog() {
  const record = history.find((r) => (r.cycleId || r.savedAt) === archiveRecordKey || r.cycleId === archiveRecordKey);
  if (!record) return;
  $('reanalyze-meta').textContent = `${record.examTitle || record.weekLabel || record.testName || '试卷'}${record.examDate ? ` · ${record.examDate}` : ''}`;
  $('reanalyze-preset').value = '';
  $('reanalyze-prompt').value = '';
  setStatus('reanalyze-status', '');
  $('archive-dialog').close();
  $('reanalyze-dialog').showModal();
}

function metaFromRecord(record) {
  const scores = Array.isArray(record?.scores) ? record.scores : [];
  const politics = scores.find((s) => /道法/.test(String(s?.name || '')));
  const chinese = scores.find((s) => /语文/.test(String(s?.name || '')));
  const subjects = [];
  if (politics) subjects.push('politics');
  if (chinese) subjects.push('chinese');
  if (!subjects.length) subjects.push('chinese');
  const saved = String(record?.savedAt || '');
  const testDate = /^\d{4}-\d{2}-\d{2}$/.test(String(record?.examDate || '')) ? record.examDate : saved.slice(0, 10);
  return {
    testName: record?.examTitle || record?.weekLabel || record?.testName || '试卷',
    testDate,
    subjects,
    politicsScore: politics ? politics.score : null,
    politicsFull: politics ? politics.full : null,
    chineseScore: chinese ? chinese.score : null,
    chineseFull: chinese ? chinese.full : null,
    estimated: new Set(scores.filter((s) => s?.estimated).map((s) => (/道法/.test(String(s.name)) ? 'politics' : 'chinese'))),
  };
}

async function handleReanalyzeSubmit() {
  if (reanalyzeAbort) return;
  const key = archiveRecordKey;
  const record = history.find((r) => (r.cycleId || r.savedAt) === key || r.cycleId === key);
  if (!record) {
    setStatus('reanalyze-status', '找不到这份档案，可能已经被删除。', true);
    return;
  }
  if (!settings.apiKey) {
    setStatus('reanalyze-status', '还没有填写 DeepSeek API Key。请先到「备份」页保存。', true);
    return;
  }
  const extraPrompt = $('reanalyze-prompt').value.trim().slice(0, 1200);
  $('reanalyze-run').disabled = true;
  reanalyzeAbort = new AbortController();
  const signal = reanalyzeAbort.signal;
  try {
    setStatus('reanalyze-status', '正在读取本机保存的试卷照片…');
    const images = await loadExamPhotos(record.cycleId);
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    if (!images.length) {
      throw new Error('这份档案没有本机保存的试卷照片，无法沿用原卷重新分析。请重新拍照诊断。');
    }
    const meta = metaFromRecord(record);
    const messages = buildVisionDiagnosisMessages({
      testName: meta.testName, testDate: meta.testDate,
      politicsScore: meta.politicsScore, politicsFull: meta.politicsFull,
      chineseScore: meta.chineseScore, chineseFull: meta.chineseFull,
      examText: '', answerText: '',
    }, images.map((p) => p.dataUrl));
    if (graph?.nodes?.length) {
      const graphText = buildKnowledgePrompt(graph);
      if (Array.isArray(messages[1].content)) {
        const textBlock = messages[1].content.find((block) => block.type === 'text');
        if (textBlock) textBlock.text += `\n\n${graphText}`;
      }
    }
    if (Array.isArray(messages[1].content)) {
      const textBlock = messages[1].content.find((block) => block.type === 'text');
      if (textBlock) {
        textBlock.text += `\n\n【本次重新分析的特殊要求】\n${extraPrompt || '请重新独立审查这份试卷，仍然按原 JSON 结构输出完整结果。'}\n请根据同一批试卷和答题卡照片重新分析，不要照抄旧报告。`;
      }
    }
    setStatus('reanalyze-status', '正在用新 prompt 重新分析… 通常要几十秒，可以取消。');
    let diagnosis = null;
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt === 1) setStatus('reanalyze-status', '模型返回的 JSON 不完整，正在自动重试一次…');
      try {
        const content = await callDeepSeek(settings, messages, { json: true, maxTokens: 8192, signal });
        diagnosis = parseDiagnosisResponse(content);
        lastError = null;
        break;
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        const retryable = /JSON|没有返回|截断|内容/.test(String(error?.message || ''));
        if (attempt === 0 && retryable) { lastError = error; continue; }
        throw error;
      }
    }
    if (!diagnosis) throw lastError || new Error('DeepSeek 没有返回可用分析。');
    const now = Date.now();
    let next = applyDiagnosis(state, diagnosis, meta, currentPack, now);
    next = {
      ...next,
      cycle: {
        ...next.cycle,
        id: record.cycleId || next.cycle.id,
        graphAssessment: normalizeGraphAssessment(diagnosis, graph || { nodes: [] }),
        examReport: normalizeExamReport(diagnosis.examReport),
        examTitle: meta.testName,
        testDate: meta.testDate,
        photoCount: record.photoCount || images.length,
        diagnosisModel: settings.model,
        reanalysisPrompt: extraPrompt,
        reanalyzedAt: new Date(now).toISOString(),
      },
    };
    next = {
      ...next,
      cycle: {
        ...next.cycle,
        scores: next.cycle.scores.filter((s) => meta.subjects.includes(s.id))
          .map((s) => (meta.estimated.has(s.id) ? { ...s, estimated: true } : s)),
      },
    };
    if (next.cycle.scores.some((s) => s.estimated)) next.cycle.scoreSource = 'ai-estimate';
    const newSummary = summaryFromState(next, now);
    const index = history.findIndex((r) => (r.cycleId || r.savedAt) === key || r.cycleId === key);
    const nextHistory = history.slice();
    if (index >= 0) nextHistory.splice(index, 1, newSummary);
    else nextHistory.unshift(newSummary);
    nextHistory.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
    nextHistory.splice(30);
    const nextPractice = addIssuesFromReport(practice, next.cycle.examReport, { testName: meta.testName, testDate: meta.testDate }, next.cycle.id, now);
    const current = state?.cycle?.id === record.cycleId && record.cycleId;
    if (current) {
      if (!commitState(next, nextHistory, nextPractice)) throw new Error('本机存储空间不足，重新分析结果没保存。');
      learnStale = true;
    } else {
      if (!saveHistory(window.localStorage, nextHistory)) throw new Error('本机存储空间不足，重新分析结果没保存。');
      if (!savePractice(window.localStorage, nextPractice)) {
        saveHistory(window.localStorage, history);
        throw new Error('本机存储空间不足，重新分析结果没保存。');
      }
      history = nextHistory;
      practice = nextPractice;
    }
    archiveRecordKey = newSummary.cycleId || key;
    renderStateViews();
    $('reanalyze-dialog').close();
    openArchiveRecord(archiveRecordKey);
    $('archive-dialog-meta').textContent += ' · 已用新 prompt 重新分析';
  } catch (error) {
    if (error?.name === 'AbortError') setStatus('reanalyze-status', '已取消重新分析，这份档案没有变化。');
    else if (error instanceof TypeError) setStatus('reanalyze-status', `连接 DeepSeek 失败：${error.message || '检查网络'}`, true);
    else setStatus('reanalyze-status', `重新分析失败：${error.message || error}`, true);
  } finally {
    reanalyzeAbort = null;
    $('reanalyze-run').disabled = false;
  }
}

async function deleteArchiveRecord() {
  const key = archiveRecordKey;
  const index = history.findIndex((r) => (r.cycleId || r.savedAt) === key || r.cycleId === key);
  if (index < 0) return;
  const record = history[index];
  const title = record.examTitle || record.weekLabel || record.testName || '这份档案';
  if (!window.confirm(`删除「${title}」这份档案？会删除它的报告和本机照片；练习问题本里的记录保留。`)) return;
  const nextHistory = history.filter((_, i) => i !== index);
  const current = Boolean(record.cycleId) && state?.cycle?.id === record.cycleId;
  if (current) {
    const nextState = { ...state, cycle: { ...state.cycle, archived: true } };
    if (!commitState(nextState, nextHistory)) {
      setStatus('photo-status', '删除失败：本机存储空间不足。', true);
      return;
    }
  } else {
    if (!saveHistory(window.localStorage, nextHistory)) {
      setStatus('photo-status', '删除失败：本机存储空间不足。', true);
      return;
    }
    history = nextHistory;
  }
  if (record.cycleId) deleteExamPhotos(record.cycleId);
  $('archive-dialog').close();
  renderStateViews();
}

function renderPractice() {
  const now = Date.now();
  const issues = practice.issues || [];
  const open = issues.filter((i) => i.status !== 'resolved');
  const resolved = issues.filter((i) => i.status === 'resolved');
  const due = open.filter((i) => (i.memory?.nextDue || 0) <= now);
  const confirmations = issues.reduce((n, i) => n + (i.memory?.history?.length || 0), 0);
  $('practice-stats').innerHTML = `
    <div class="phone-metric"><strong>${open.length}</strong><span>待巩固</span></div>
    <div class="phone-metric"><strong>${resolved.length}</strong><span>已掌握</span></div>
    <div class="phone-metric"><strong>${due.length}</strong><span>今天到期</span></div>
    <div class="phone-metric"><strong>${confirmations}</strong><span>复习次数</span></div>`;
  $('practice-due-count').textContent = `${due.length} 条到期`;
  $('practice-open-count').textContent = `${open.length} 条待巩固`;

  const item = (issue, mode) => {
    const subject = issue.subject === 'politics' ? '道法' : '语文';
    const meta = [subject, issue.sourceTitle, issue.sourceDate].filter(Boolean).join(' · ');
    const stage = Math.max(0, Number(issue.memory?.stage) || 0);
    const stageLabel = mode === 'resolved' ? '已掌握' : mode === 'due' ? '今天到期' : `记忆 ${Math.min(stage, EBBINGHAUS_MINUTES.length)}/${EBBINGHAUS_MINUTES.length}`;
    const when = mode === 'resolved'
      ? (issue.resolvedAt ? `记牢于 ${dateTimeLabel(issue.resolvedAt)}` : '已掌握')
      : mode === 'due'
      ? `已复习 ${stage} 次 · 今天到期`
      : `已复习 ${stage} 次 · 下次 ${dateTimeLabel(issue.memory?.nextDue)}`;
    const actions = mode === 'resolved' ? '' : `
      <div class="issue-actions">
    <button class="phone-btn phone-btn--primary" type="button" data-review-issue="${esc(issue.id)}">${mode === 'due' ? '现在复习' : '提前复习'}</button>
    <button class="phone-btn phone-btn--quiet" type="button" data-resolve-issue="${esc(issue.id)}">标记已掌握</button>
      </div>`;
    return `
      <li class="issue-item ${mode === 'resolved' ? 'is-resolved' : ''}">
        <div class="issue-top">
          <div><span class="issue-title">${esc(issue.title)}</span><span class="issue-sub">${esc(meta)}</span></div>
          <span class="issue-stage ${mode === 'due' ? 'is-due' : ''}">${esc(stageLabel)}</span>
        </div>
        ${issue.evidence ? `<p class="issue-evidence">卷面证据：${esc(issue.evidence)}</p>` : ''}
        ${issue.advice ? `<p class="issue-advice">练法：${esc(issue.advice)}</p>` : ''}
        <p class="phone-hint">${esc(when)}</p>
        ${actions}
      </li>`;
  };

  $('practice-due-empty').hidden = due.length > 0;
  $('practice-due-list').innerHTML = due.map((i) => item(i, 'due')).join('');
  $('practice-open-empty').hidden = open.length > 0;
  $('practice-open-list').innerHTML = open.map((i) => item(i, (i.memory?.nextDue || 0) <= now ? 'due' : 'open')).join('');
  $('practice-resolved-empty').hidden = resolved.length > 0;
  $('practice-resolved-list').innerHTML = resolved.map((i) => item(i, 'resolved')).join('');
}

function handlePracticeClick(event) {
  const review = event.target.closest('button[data-review-issue]');
  if (review) {
    openMemoryDialog(review.dataset.reviewIssue);
    return;
  }
  const resolve = event.target.closest('button[data-resolve-issue]');
  if (resolve) {
    const next = resolvePracticeIssue(practice, resolve.dataset.resolveIssue, Date.now(), true);
    if (!savePractice(window.localStorage, next)) {
      setStatus('practice-status', '保存失败：本机存储空间不足。', true);
      return;
    }
    practice = next;
    renderStateViews();
    setStatus('practice-status', '已标记为掌握。之后还会按间隔回来帮你巩固。');
  }
}

function openMemoryDialog(id) {
  const issue = practice.issues.find((i) => i.id === id);
  if (!issue) return;
  memoryIssue = issue;
  $('memory-dialog-title').textContent = issue.title;
  $('memory-meta').textContent = `${issue.subject === 'politics' ? '道法' : '语文'} · ${issue.sourceTitle || '试卷'} ${issue.sourceDate || ''} · 已复习 ${issue.memory?.stage || 0} 次`;
  $('memory-question').textContent = issue.checkQuestion || `不看答案，说出“${issue.title}”的解题关键。`;
  $('memory-answer').textContent = issue.checkAnswer || issue.advice || issue.evidence || '回看这份试卷的订正处。';
  $('memory-advice').textContent = issue.advice && issue.advice !== issue.checkAnswer ? `提醒：${issue.advice}` : '';
  setStatus('memory-status', '先自己回答，再展开参考答案。');
  $('memory-dialog').showModal();
}

function rateMemory(rating) {
  if (!memoryIssue) return;
  const title = memoryIssue.title;
  const issueId = memoryIssue.id;
  const next = reviewPracticeIssue(practice, issueId, rating, Date.now());
  if (!savePractice(window.localStorage, next)) {
    setStatus('memory-status', '保存失败：本机存储空间不足。', true);
    return;
  }
  practice = next;
  const updated = practice.issues.find((i) => i.id === issueId);
  renderStateViews();
  $('memory-dialog').close();
  const message = updated?.status === 'resolved'
    ? `「${title}」已经记牢了。你认真复习过的每一步，都算数。`
    : rating === 'good'
      ? `「${title}」记住了。下次复习：${dateTimeLabel(updated?.memory?.nextDue)}。`
      : rating === 'hard'
        ? `「${title}」还有点模糊，下次再看：${dateTimeLabel(updated?.memory?.nextDue)}。`
        : `「${title}」忘了也没关系，记忆本来就会走散。回到第 0 阶段，5 分钟后再见一次。`;
  setStatus('practice-status', message);
  setStatus('focus-status', message);
}

const STICKY_BASE = 'http://192.168.4.1';

function renderStickySync() {
  const label = $('sticky-state-label');
  if (!label) return;
  label.textContent = stickyBusy ? '同步中…' : stickyState.lastSyncedAt ? '已同步' : '尚未同步';
  $('sticky-last-sync').textContent = stickyState.lastSyncedAt
    ? `上次同步：${dateTimeLabel(stickyState.lastSyncedAt)} · 收到 ${stickyState.lastResultCount} 条记录${stickyState.lastPackId ? ` · 学习包 ${stickyState.lastPackId}` : ''}`
    : '还没有同步记录。';
}

async function stickyFetch(path, { method = 'GET', body, timeoutMs = 8000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${STICKY_BASE}${path}`, {
      method, signal: controller.signal, credentials: 'omit',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await response.json(); } catch { /* reported below */ }
    if (!response.ok) {
      throw new Error(data?.error ? `Sticky 返回：${data.error}` : `Sticky 请求失败（HTTP ${response.status}）`);
    }
    if (!data || typeof data !== 'object') throw new Error('Sticky 返回的不是有效 JSON。');
    if (data.ok === false) throw new Error(`Sticky 返回：${data.error || '设备说同步失败'}`);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function runStickySync() {
  if (stickyBusy) return;
  stickyBusy = true;
  $('sticky-sync-btn').disabled = true;
  renderStickySync();
  try {
    setStatus('sticky-sync-status', '正在从 Sticky 拉取记忆确认结果…');
    const result = await stickyFetch('/api/results');
    const events = Array.isArray(result.events) ? result.events : [];
    const merged = applyStickyEvents(state, practice, events, Date.now(), stickyState.lastProcessedSeq);
    const now = Date.now();
    const afterPull = advanceSyncCursor(stickyState, events, now);
    const nextHistory = merged.applied.length ? upsertCycleHistory(history, merged.state, now) : history;
    if (!commitState(merged.state, nextHistory, merged.practice, afterPull)) {
      throw new Error('本机存储空间不足，Sticky 同步结果没保存。');
    }
    if (events.length && afterPull.lastProcessedSeq > 0) {
      setStatus('sticky-sync-status', '练习记录已合并，正在向 Sticky 确认…');
      await stickyFetch('/api/results/ack', { method: 'POST', body: { uptoSeq: afterPull.lastProcessedSeq } });
    }
    const stamp = stickyState.syncStamp + 1;
    const pack = buildStickyPack(state, practice, { now: Date.now(), stamp });
    setStatus('sticky-sync-status', '正在把本周学习包发给 Sticky…');
    await stickyFetch('/api/pack', { method: 'POST', body: pack, timeoutMs: 12000 });
    const doneSticky = {
      ...stickyState, syncStamp: stamp, lastPackId: pack.packId,
      lastSyncedAt: Date.now(), lastResultCount: events.length,
    };
    if (!saveStickyState(window.localStorage, doneSticky)) {
      throw new Error('本机存储空间不足，Sticky 同步状态没保存。');
    }
    stickyState = normalizeStickyState(doneSticky);
    renderStateViews();
    setStatus('sticky-sync-status', `同步完成：Sticky 上现在是「${pack.exam.title}」。收到 ${events.length} 条记录，采用 ${merged.applied.length} 条${merged.skipped.length ? `，跳过 ${merged.skipped.length} 条过期/冲突记录` : ''}。`);
  } catch (error) {
    if (error?.name === 'AbortError') {
      setStatus('sticky-sync-status', '连接 Sticky 超时。确认手机 Wi-Fi 已连到 Shifen-Sticky-XXXX 热点，且终端开着同步页。', true);
    } else if (error instanceof TypeError) {
      setStatus('sticky-sync-status', '连不上 Sticky。先确认手机 Wi-Fi 已连上 Shifen-Sticky-XXXX；如果浏览器提示混合内容/私有网络限制，请改用单文件版 file:// 打开。', true);
    } else {
      setStatus('sticky-sync-status', `同步失败：${error?.message || error}`, true);
    }
  } finally {
    stickyBusy = false;
    $('sticky-sync-btn').disabled = false;
    renderStickySync();
  }
}

function renderStateViews() {
  renderHero();
  renderRecord();
  renderArchive();
  renderPractice();
  renderStickySync();
}

/* ---------- diagnosis ---------- */

function readDiagnosisForm() {
  const numericOrNull = (id) => {
    const raw = $(id).value.trim();
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };
  return {
    testName: $('test-name').value.trim(),
    testDate: $('test-date').value,
    politicsScore: numericOrNull('politics-score'),
    politicsFull: numericOrNull('politics-full'),
    chineseScore: numericOrNull('chinese-score'),
    chineseFull: numericOrNull('chinese-full'),
    examText: $('exam-text').value.trim(),
    answerText: $('answer-text').value.trim(),
  };
}

function validateDiagnosisInput(input) {
  if (photos.length) return ''; // name / scores / date are recognised or supplied below
  if (!input.testName) return '请填写周测名称。';
  if (!input.testDate) return '请选择周测日期。';
  if (!Number.isFinite(input.politicsScore) || !Number.isFinite(input.politicsFull)
      || input.politicsScore < 0 || input.politicsFull < 1 || input.politicsScore > input.politicsFull) {
    return '请检查道法得分与满分。';
  }
  if (!Number.isFinite(input.chineseScore) || !Number.isFinite(input.chineseFull)
      || input.chineseScore < 0 || input.chineseFull < 1 || input.chineseScore > input.chineseFull) {
    return '请检查语文得分与满分。';
  }
  if (!photos.length && !input.examText && !input.answerText) {
    return '请先拍一张试卷/答题卡照片，或在“补充文字”里粘贴原卷题目与作答。';
  }
  return '';
}

function photoDateIso() {
  if (!photos.length) return '';
  const d = new Date(photos[0].capturedAt || NaN);
  return Number.isNaN(d.getTime()) ? '' : localDateIso(d);
}

function defaultExamName(dateIso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso || '');
  return m ? `${Number(m[2])}月${Number(m[3])}日周测` : '本周周测';
}

function validateResolvedMeta(meta) {
  const problems = [];
  if (!meta.testName) problems.push('周测名称');
  if (!meta.testDate) problems.push('周测日期');
  if (!Array.isArray(meta.subjects) || !meta.subjects.length) problems.push('科目');
  for (const subject of Array.isArray(meta.subjects) ? meta.subjects : []) {
    const isPolitics = subject === 'politics';
    const label = isPolitics ? '道法' : '语文';
    const score = isPolitics ? meta.politicsScore : meta.chineseScore;
    const full = isPolitics ? meta.politicsFull : meta.chineseFull;
    if (score == null) problems.push(`${label}得分`);
    else if (!Number.isFinite(full) || full < 1 || score > full) problems.push(`${label}分数`);
  }
  return problems;
}

function fillExamMetaInputs(meta) {
  $('test-name').value = meta.testName || '';
  $('test-date').value = meta.testDate || '';
  $('politics-score').value = meta.politicsScore ?? '';
  $('politics-full').value = meta.politicsFull ?? '';
  $('chinese-score').value = meta.chineseScore ?? '';
  $('chinese-full').value = meta.chineseFull ?? '';
  dirtyFields.clear();
}

function resolveExamMeta(form, diagnosis) {
  const extracted = normalizeExamExtraction(diagnosis?.examInfo);
  const estimate = normalizeScoreEstimate(diagnosis?.scoreEstimate);
  const hasPhotos = photos.length > 0;
  const photoDate = photoDateIso();
  const pick = (id, manualValue, extractedValue) => (
    hasPhotos && !dirtyFields.has(id) ? extractedValue : manualValue
  );
  const subjects = hasPhotos
    ? [...extracted.subjects]
    : ['politics', 'chinese'];
  const meta = {
    testName: pick('test-name', form.testName, extracted.testName) || extracted.testName || '',
    // 日期按拍照日期；只有纯文字诊断才用输入框里的日期。
    testDate: hasPhotos && photoDate ? photoDate : form.testDate,
    subjects,
    estimated: { politics: false, chinese: false },
    politicsScore: null,
    politicsFull: null,
    chineseScore: null,
    chineseFull: null,
    examText: form.examText,
    answerText: form.answerText,
  };
  if (!meta.testName && meta.testDate) meta.testName = defaultExamName(meta.testDate);
  for (const subject of ['politics', 'chinese']) {
    if (!subjects.includes(subject)) continue;
    const isPolitics = subject === 'politics';
    const scoreKey = isPolitics ? 'politicsScore' : 'chineseScore';
    const fullKey = isPolitics ? 'politicsFull' : 'chineseFull';
    const prefix = isPolitics ? 'politics' : 'chinese';
    let score = pick(`${prefix}-score`, form[scoreKey], extracted[scoreKey]);
    let full = pick(`${prefix}-full`, form[fullKey], extracted[fullKey]);
    if (score == null && estimate[scoreKey] != null) {
      // 没有可确认的分数：按照片与答题卡红笔批改重新打分（AI 估分，非学校正式分）。
      score = estimate[scoreKey];
      meta.estimated[subject] = true;
    }
    if (full == null) full = isPolitics ? 50 : 120;
    meta[scoreKey] = score;
    meta[fullKey] = full;
  }
  return { meta, problems: validateResolvedMeta(meta) };
}

function makeVisionMessages(input) {
  const promptInput = {
    ...input,
    testName: input.testName || (photos.length ? '（未填，请从照片里识别）' : ''),
  };
  const messages = buildVisionDiagnosisMessages(promptInput, photos.map((p) => p.dataUrl));
  if (!graph?.nodes?.length) return messages;
  const graphText = buildKnowledgePrompt(graph);
  if (Array.isArray(messages[1].content)) {
    const textBlock = messages[1].content.find((block) => block.type === 'text');
    if (textBlock) textBlock.text += `\n\n${graphText}`;
  } else {
    messages[1].content += `\n\n${graphText}`;
  }
  return messages;
}

async function callDeepSeek(cfg, messages, { json = false, maxTokens = 1200, signal } = {}) {
  if (!cfg.apiKey) throw new Error('还没有填写 DeepSeek API Key');
  const response = await fetch(deepSeekChatUrl(cfg.baseUrl), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model: cfg.model || 'deepseek-flash',
      messages,
      temperature: 0.2,
      max_tokens: maxTokens,
      stream: false,
      // deepseek-flash defaults to thinking mode with high effort. Reasoning
      // tokens share max_tokens with the answer, so JSON output was cut off
      // (or blank) before it reached our parser. These screens want JSON, not
      // chain-of-thought: turn thinking off explicitly.
      thinking: { type: 'disabled' },
      ...(json ? { response_format: { type: 'json_object' } } : {}),
    }),
    signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error?.message || data?.message || `DeepSeek 请求失败 (HTTP ${response.status})`);
  }
  const choice = data?.choices?.[0];
  if (choice?.finish_reason === 'length') {
    throw new Error('DeepSeek 的 JSON 输出被长度上限截断了，请重试。');
  }
  const content = choice?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('DeepSeek 没有返回可用的 JSON 内容，请重试。');
  }
  return content;
}

function setDiagnoseBusy(value) {
  busy = value;
  $('diagnose-btn').disabled = value;
  $('diagnose-cancel').hidden = !value;
}

async function handleDiagnoseSubmit(event) {
  event.preventDefault();
  if (busy) return;
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  if (photoPending > 0) {
    busy = true;
    $('diagnose-btn').disabled = true;
    setStatus('ai-status', '正在等照片压缩完成…');
    try {
      while (photoPending > 0) await photoQueue;
    } catch {
      // The photo batch reports its own failure; validation below decides.
    }
    busy = false;
    $('diagnose-btn').disabled = false;
  }
  const input = readDiagnosisForm();
  const invalid = validateDiagnosisInput(input);
  if (invalid) {
    setStatus('ai-status', invalid, true);
    if (!photos.length && !input.examText && !input.answerText) {
      $('exam-text').closest('details')?.setAttribute('open', '');
      $('exam-text').focus();
    }
    return;
  }
  if (!settings.apiKey) {
    setStatus('ai-status', '还没有填写 DeepSeek API Key。请到「备份」页的“模型连接”里填写并保存。', true);
    return;
  }

  $('ai-result').hidden = true;
  setDiagnoseBusy(true);
  setStatus('ai-status', '正在看图诊断… 通常要几十秒，可以取消。');
  diagnoseAbort = new AbortController();
  try {
    const messages = makeVisionMessages(input);
    let diagnosis = null;
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt === 1) setStatus('ai-status', '模型返回的 JSON 不完整，正在自动重试一次…');
      try {
        const content = await callDeepSeek(settings, messages, {
          json: true,
          maxTokens: 8192,
          signal: diagnoseAbort.signal,
        });
        diagnosis = parseDiagnosisResponse(content);
        lastError = null;
        break;
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        // JSON Output can legitimately produce blank content (the API replaces
        // unrecognised JSON with spaces) or be cut off; one immediate retry is
        // cheap and usually recovers. Network/auth errors are not retried here.
        const retryable = /JSON|没有返回|截断|内容/.test(String(error?.message || ''));
        if (attempt === 0 && retryable) {
          lastError = error;
          continue;
        }
        throw error;
      }
    }
    if (!diagnosis) throw lastError || new Error('DeepSeek 没有返回可用诊断。');
    const now = Date.now();
    const { meta, problems } = resolveExamMeta(input, diagnosis);
    fillExamMetaInputs(meta);
    if (problems.length) {
      setStatus(
        'ai-status',
      `照片识别完成，但还差：${problems.join('、')}。请补到表单里，再点一次“让 DeepSeek 帮我看看”；照片还留着。`,
        true,
      );
      return;
    }
    let next = applyDiagnosis(state, diagnosis, meta, currentPack, now);
    if (meta.subjects.length < 2) {
      next = {
        ...next,
        cycle: { ...next.cycle, scores: next.cycle.scores.filter((s) => meta.subjects.includes(s.id)) },
      };
    }
    if (Object.values(meta.estimated).some(Boolean)) {
      next = {
        ...next,
        cycle: {
          ...next.cycle,
          scores: next.cycle.scores.map((s) => (meta.estimated[s.id] ? { ...s, estimated: true } : s)),
          scoreSource: 'ai-estimate',
        },
      };
    }
    const assessment = normalizeGraphAssessment(diagnosis, graph || { nodes: [] });
    const report = normalizeExamReport(diagnosis.examReport);
    next = {
      ...next,
      cycle: {
        ...next.cycle,
        graphAssessment: assessment,
        examReport: report,
        examTitle: meta.testName,
        testDate: meta.testDate,
        photoCount: photos.length,
        diagnosisModel: settings.model,
      },
    };

    const nextHistory = upsertCycleHistory(
      upsertCycleHistory(history, state, now), next, now,
    );
    const nextPractice = addIssuesFromReport(
      practice, report, { testName: meta.testName, testDate: meta.testDate }, next.cycle.id, now,
    );
    if (!commitState(next, nextHistory, nextPractice)) throw new Error('本机存储空间不足，未能写入本周内容。');
    learnStale = true;
    await saveExamPhotos(next.cycle.id, photos);

    photoGeneration++;
    photoPending = 0;
    photoFailures = 0;
    photos = [];
    renderPhotos();
    setStatus('photo-status', '照片已在本次诊断后从内存清除。');
    const estimatedLabels = meta.subjects
      .filter((id) => meta.estimated[id])
      .map((id) => (id === 'politics' ? '道法' : '语文'));
    setStatus(
      'ai-status',
      estimatedLabels.length
        ? `诊断完成，本周内容已更新；${estimatedLabels.join('、')}分数是 AI 根据照片重新打分（仅参考）。`
        : '诊断完成，本周内容已更新。',
    );
    showResult(assessment, state);
    renderStateViews();
  } catch (error) {
    if (error?.name === 'AbortError') {
      setStatus('ai-status', '已取消，本周内容没有变化。', false);
    } else if (error instanceof TypeError) {
      setStatus('ai-status', `连接 DeepSeek 失败：${error.message || '检查网络'}`, true);
    } else {
      setStatus('ai-status', `诊断失败：${error.message || error}`, true);
    }
  } finally {
    diagnoseAbort = null;
    setDiagnoseBusy(false);
  }
}

function showResult(assessment, nextState) {
  const cycle = nextState.cycle;
  $('ai-result-title').textContent = cycle.headline || '这次，看到你的进步。';
  $('ai-result-praise').textContent = cycle.praise || '';
  const facts = [];
  facts.push(['最大提升机会', cycle.opportunity?.title || '待确认']);
  facts.push(['失分扫描', `${assessment.totalQuestions || 0} 题 · 失分 ${assessment.totalLost || 0}`]);
  facts.push(['复习要点 / 行动', `${cycle.reviewPoints?.length || 0} 个 / ${nextState.tasks?.filter((t) => !t.done).length || 0} 个待做`]);
  const estimatedScores = (cycle.scores || []).filter((s) => s.estimated)
    .map((s) => `${s.name} ≈ ${s.score}/${s.full}`);
  if (estimatedScores.length) facts.push(['AI 重新打分（仅参考）', estimatedScores.join(' · ')]);
  if (assessment.topNodes?.[0]) facts.push(['先补这个考点', assessment.topNodes[0].title]);
  $('ai-result-facts').innerHTML = facts.map(([label, value]) => `
    <div class="phone-result-fact"><span>${esc(label)}</span><b>${esc(value)}</b></div>`).join('');
  $('ai-result').hidden = false;
  $('ai-result').scrollIntoView({ block: 'nearest' });
}

/* ---------- tasks ---------- */

function handleTaskToggle(event) {
  const box = event.target.closest('input[data-task-id]');
  if (!box) return;
  const next = setTaskDone(state, box.dataset.taskId, box.checked);
  const nextHistory = upsertCycleHistory(history, next, Date.now());
  if (!commitState(next, nextHistory)) {
    box.checked = !box.checked;
    setStatus('graph-status', '保存失败：本机存储空间不足，任务状态没有改变。', true);
    return;
  }
  learnStale = true;
  renderStateViews();
  const message = box.checked ? '已记下完成，成长值已加上。' : '已取消完成标记。';
  setStatus('graph-status', message);
  setStatus('focus-status', message);
}

/* ---------- 1-minute curriculum self-check ---------- */

function closeSelfTest() {
  const dialog = $('selftest-dialog');
  if (dialog?.open) dialog.close();
  selftestNode = null;
  selftestQuestions = [];
}

async function startGraphSelfTest(nodeId) {
  const node = (graph?.nodes || []).find((n) => n.id === nodeId);
  if (!node) return;
  const button = [...document.querySelectorAll('button[data-selftest-node]')]
    .find((b) => b.dataset.selftestNode === nodeId);
  const dialog = $('selftest-dialog');
  selftestNode = node;
  selftestQuestions = [];
  $('selftest-title').textContent = node.title;
  $('selftest-meta').textContent = `${node.subject === 'politics' ? '道法' : '语文'} · ${node.cluster || ''} · 只出 2 题`;
  $('selftest-questions').innerHTML = '';
  $('selftest-pass').hidden = true;
  $('selftest-fail').hidden = true;
  if (!settings.apiKey) {
    selftestNode = null;
    $('selftest-meta').textContent = '还没有连接模型';
    $('selftest-questions').innerHTML = '<li>先到「备份」页的「模型连接」里填好 DeepSeek API Key，再回来点「1 分钟自测」。</li>';
    setStatus('selftest-status', '未配置 API Key，暂时不能出题。', true);
    if (!dialog.open) dialog.showModal();
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = '正在出题…';
  }
  $('selftest-questions').innerHTML = '<li class="selftest-loading">正在请 DeepSeek 出题，通常几秒；可以直接关掉这个窗口。</li>';
  setStatus('selftest-status', '正在出题…');
  if (!dialog.open) dialog.showModal();
  setStatus('graph-status', `正在为「${node.title}」出 2 道 1 分钟自测题…`);
  try {
    let questions = [];
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const answer = await callDeepSeek(settings, buildSelfTestMessages(node), {
          json: true,
          maxTokens: 1200,
        });
        if (selftestNode?.id !== nodeId) return;
        const parsed = parseDiagnosisResponse(answer);
        questions = (Array.isArray(parsed.questions) ? parsed.questions : [])
          .filter((q) => q && String(q.stem || '').trim())
          .slice(0, 2)
          .map((q) => ({
            stem: String(q.stem).trim(),
            answer: String(q.answer || '').trim(),
            explain: String(q.explain || '').trim(),
          }));
        if (!questions.length) throw new Error('DeepSeek 没有返回可用的自测题。');
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        const retryable = /JSON|没有返回|截断|内容/.test(String(error?.message || ''));
        if (attempt === 0 && retryable) {
          setStatus('selftest-status', '模型返回的题目格式不完整，正在自动重试一次…');
          continue;
        }
        throw error;
      }
    }
    if (!questions.length) throw lastError || new Error('DeepSeek 没有返回可用的自测题。');
    if (selftestNode?.id !== nodeId || !dialog.open) return;
    selftestQuestions = questions;
    $('selftest-title').textContent = node.title;
    $('selftest-meta').textContent = `${node.subject === 'politics' ? '道法' : '语文'} · ${node.cluster} · 只出 ${questions.length} 题`;
    $('selftest-questions').innerHTML = questions.map((q) => `
      <li>
        <p class="selftest-stem">${esc(q.stem)}</p>
        <details><summary>看参考答案</summary>
          <p>${esc(q.answer || '答案待确认')}</p>
          ${q.explain ? `<p class="phone-hint">${esc(q.explain)}</p>` : ''}
        </details>
    </li>`).join('');
    $('selftest-pass').hidden = false;
    $('selftest-fail').hidden = false;
    setStatus('selftest-status', '先自己口头或草稿作答，再展开答案对照。答对了就记一笔。');
    setStatus('graph-status', '自测题已出，答完记得点“答对了”或“还不会”。');
  } catch (error) {
    if (selftestNode?.id === nodeId && dialog.open) {
      $('selftest-meta').textContent = '这次没有生成题目';
      $('selftest-questions').innerHTML = `<li>${esc(error.message || String(error))}</li>`;
      setStatus('selftest-status', `自测出题失败：${error.message || error}。可以直接关掉，稍后再试。`, true);
      setStatus('graph-status', `自测失败：${error.message || error}`, true);
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = selftestNode?.id === nodeId && selftestQuestions.length ? '再测一次' : '1 分钟自测';
    }
  }
}

function finishSelfTest(passed) {
  if (!selftestNode) return;
  const nodeId = selftestNode.id;
  const stamp = Date.now();
  const ga = state.cycle?.graphAssessment;
  if (!ga) return;
  const mark = (list) => (list || []).map((n) => (n.nodeId === nodeId
    ? { ...n, selfTest: { passed: Boolean(passed), at: stamp, questionCount: selftestQuestions.length } }
    : n));
  const nextState = {
    ...state,
    cycle: {
      ...state.cycle,
      graphAssessment: { ...ga, checks: mark(ga.checks), topNodes: mark(ga.topNodes) },
    },
  };
  const nextHistory = upsertCycleHistory(history, nextState, stamp);
  if (!commitState(nextState, nextHistory)) {
    setStatus('selftest-status', '本机存储空间不足，自测结果没保存。', true);
    return;
  }
  renderStateViews();
  const title = selftestNode.title;
  closeSelfTest();
  setStatus('graph-status', passed
    ? `已记下「${title}」自测通过；下一次周测再验证是否真的拿回分。`
    : `已记下「${title}」还没掌握，回到复习要点后再自测 1 分钟。`);
}

/* ---------- settings + connection ---------- */

function readSettingsForm() {
  return normalizeSettings({
    apiKey: $('api-key').value,
    model: $('model').value.trim() || 'deepseek-flash',
    baseUrl: 'https://api.deepseek.com',
  });
}

function handleSettingsSubmit(event) {
  event.preventDefault();
  if (!event.currentTarget.reportValidity()) return;
  settings = readSettingsForm();
  if (!persistSettings()) {
    setStatus('settings-status', '保存失败：本机存储空间不足。', true);
    return;
  }
  fillSettingsForm();
  setStatus('settings-status', '已保存到本机。API Key 只在这台手机浏览器里，不会写进备份。');
}

async function handleTestConnection() {
  const cfg = readSettingsForm();
  if (!cfg.apiKey) {
    setStatus('settings-status', '请先填写 DeepSeek API Key。', true);
    $('api-key').focus();
    return;
  }
  settings = cfg;
  persistSettings();
  const button = $('test-connection');
  button.disabled = true;
  setStatus('settings-status', '正在连接 DeepSeek…');
  try {
    const answer = await callDeepSeek(cfg, [
      { role: 'user', content: '只回复四个字：连接成功' },
    ], { maxTokens: 12 });
    setStatus('settings-status', `连接成功：${answer.trim().slice(0, 80)}`);
  } catch (error) {
    setStatus('settings-status', `连接失败：${error.message || error}`, true);
  } finally {
    button.disabled = false;
  }
}

/* ---------- backup / restore ---------- */

function makeBackupText() {
  return JSON.stringify(buildBackup({
    state,
    history,
    practice,
    settings,
    now: new Date(),
  }), null, 2);
}

function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function shareBackupWithNativeApp(filename, text) {
  const capacitor = window.Capacitor;
  const plugin = capacitor?.Plugins;
  if (!plugin?.Filesystem || !plugin?.Share || capacitor.isNativePlatform?.() !== true) return false;
  try {
    const written = await plugin.Filesystem.writeFile({
      path: filename,
      data: text,
      directory: 'CACHE',
      encoding: 'utf8',
    });
    await plugin.Share.share({
      title: 'ReinforcedExam 周测本备份',
      text: '选择【百度网盘】或其他位置保存学习记录。',
      files: [written.uri],
      dialogTitle: '保存或分享 JSON 备份',
    });
    return true;
  } catch (error) {
    console.warn('native backup share unavailable', error);
    return false;
  }
}

async function handleShareBackup() {
  try {
    const filename = backupFileName(new Date());
    const text = makeBackupText();
    if (await shareBackupWithNativeApp(filename, text)) {
      setStatus('backup-status', '已打开系统分享：选择【百度网盘】或其他应用保存即可。');
      return;
    }
    const file = new File([text], filename, { type: 'application/json' });
    let canShare = false;
    try {
      canShare = Boolean(navigator.share && navigator.canShare?.({ files: [file] }));
    } catch {
      canShare = false;
    }
    if (canShare) {
      try {
        await navigator.share({
          files: [file],
          title: 'ReinforcedExam 强化考试智能体 · 周测本备份',
          text: '选择【百度网盘】保存这份学习记录备份。',
        });
        setStatus('backup-status', '已打开系统分享：选择【百度网盘】保存即可。');
        return;
      } catch (error) {
        if (error?.name === 'AbortError') {
          setStatus('backup-status', '已取消分享，备份还没有保存。');
          return;
        }
        // Fall through to download; some share targets reject JSON files.
      }
    }
    downloadText(filename, text);
    setStatus('backup-status', '当前浏览器不支持直接分享文件，已下载 JSON 备份。请打开手机“文件管理” → 分享这个 JSON → 百度网盘。');
  } catch (error) {
    setStatus('backup-status', `备份失败：${error.message || error}`, true);
  }
}

async function handleDownloadBackup() {
  try {
    const filename = backupFileName(new Date());
    const text = makeBackupText();
    if (await shareBackupWithNativeApp(filename, text)) {
      setStatus('backup-status', '已打开系统分享：选择保存位置即可。');
      return;
    }
    downloadText(filename, text);
    setStatus('backup-status', '已下载 JSON 备份。可在文件管理里分享到百度网盘保存。');
  } catch (error) {
    setStatus('backup-status', `备份失败：${error.message || error}`, true);
  }
}

async function handleRestore(event) {
  const input = event.currentTarget;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const restored = validateBackup(text);
    if (!window.confirm('从备份恢复会替换当前本周内容和周测档案。确定恢复吗？')) {
      setStatus('backup-status', '已取消恢复，当前记录没有改变。');
      return;
    }
    const nextHistory = upsertCycleHistory(restored.history, restored.state, Date.now());
    if (!commitState(restored.state, nextHistory, restored.practice || emptyPractice())) {
      throw new Error('本机存储空间不足，恢复未写入。');
    }
    settings = { ...settings, model: restored.settings?.model || settings.model };
    persistSettings();
    learnStale = true;
    fillSettingsForm();
    fillDiagnoseFormFromState();
    renderStateViews();
    $('ai-result').hidden = true;
    setStatus('backup-status', '已从备份恢复，本周内容和档案已替换。');
  } catch (error) {
    setStatus('backup-status', `恢复失败：${error.message || error}`, true);
  }
}

/* ---------- PWA installation ---------- */

function registerServiceWorker() {
  if (STANDALONE || !('serviceWorker' in navigator)) return;
  // Module scripts run after parsing; calling register here avoids attaching a
  // load listener after the load event has already fired.
  navigator.serviceWorker.register('./sw.js').catch(() => {
    // HTTP LAN or a browser without a service-worker implementation: page still works.
  });
}

function setupInstall() {
  if (STANDALONE) {
    setupStandaloneUi();
    return;
  }
  const supportsWebInstall = typeof Navigator.prototype.install === 'function';
  if (supportsWebInstall) $('install-btn').hidden = false;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    if (!supportsWebInstall) $('install-btn').hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    $('install-btn').hidden = true;
    setStatus('install-status', '已安装到手机桌面。');
  });
}

function setupStandaloneUi() {
  $('install-btn').hidden = true;
  const card = $('install-title')?.closest('.phone-card');
  const copy = card?.querySelector('.phone-copy');
  if (copy) {
    copy.textContent = '这是单文件离线版：把这份 HTML 保存在手机“文件管理”里，用华为浏览器打开。浏览器菜单里若有「添加到桌面 / 添加书签」，可生成桌面入口（能否显示取决于浏览器）。';
  }
  $('install-help').textContent = '华为浏览器：打开本页 → 右上角菜单 → 添加到桌面 / 添加书签。若找不到，可从文件管理直接打开本 HTML。手机重启不会清掉本机记录；但清浏览器数据、移动或重命名 HTML 后可能找不到记录。请定期点「备份到百度网盘」保存 JSON。';
  const ext = document.querySelector('.phone-learn-bar a');
  if (ext) ext.hidden = true;
}

async function handleInstallClick() {
  const button = $('install-btn');
  if (button.getAttribute('aria-disabled') === 'true') return;
  button.setAttribute('aria-disabled', 'true');
  try {
    if (typeof Navigator.prototype.install === 'function') {
      await navigator.install();
      setStatus('install-status', '安装完成，或已在手机上打开。');
      button.hidden = true;
    } else if (deferredInstallPrompt) {
      const promptEvent = deferredInstallPrompt;
      deferredInstallPrompt = undefined;
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      setStatus('install-status', outcome === 'accepted' ? '安装完成。' : '已取消安装。');
      if (!deferredInstallPrompt) button.hidden = true;
    } else {
      setStatus('install-status', '这个浏览器还没有提供安装按钮；可以在浏览器菜单里选择“安装应用”或“添加到主屏幕”。');
    }
  } catch (error) {
    if (error?.name === 'AbortError') setStatus('install-status', '安装已取消。');
    else setStatus('install-status', '暂时不能安装此页面。', true);
  } finally {
    button.removeAttribute('aria-disabled');
  }
}

// The browser module script is deferred; DOM is ready by the time this runs.
boot().catch((error) => {
  console.error(error);
  setStatus('ai-status', `应用启动失败：${error.message || error}`, true);
});
