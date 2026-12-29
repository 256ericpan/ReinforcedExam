/* 手机管理端：DeepSeek 诊断 + 本地记忆 + 学习包导入导出。 */

import { seedState } from './data.js';
import {
  pickKeywordPack,
  getGrowth,
  getLevel,
  getPointStatuses,
} from './core.js';
import {
  loadState,
  saveState,
  addKeywordCards,
  STATE_VERSION,
} from './state.js';
import {
  buildDiagnosisMessages,
  parseDiagnosisResponse,
  applyDiagnosis,
  deepSeekChatUrl,
} from './ai.js';
import { esc } from './views.js';
import { normalizeSettings, SETTINGS_KEY } from './phone-core.js';

const $ = (id) => document.getElementById(id);

let state = null;
let packs = [];
let currentPack = null;
let toastTimer = 0;

function defaultSettings() {
  return normalizeSettings();
}

function readSettingsForm() {
  return {
    apiKey: $('api-key').value.trim(),
    model: $('model').value.trim() || 'deepseek-flash',
    baseUrl: 'https://api.deepseek.com',
  };
}

function loadSettings() {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaultSettings();
    const saved = JSON.parse(raw);
    // Pinned official endpoint; also migrates the retired deepseek-chat alias.
    return normalizeSettings(saved);
  } catch {
    return defaultSettings();
  }
}

function saveSettings(settings) {
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function fillSettingsForm(settings) {
  $('api-key').value = settings.apiKey || '';
  $('model').value = settings.model || 'deepseek-flash';
  $('base-url').value = 'https://api.deepseek.com';
}

function localDateIso(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function localDateKey(d = new Date()) {
  return localDateIso(d);
}

function fillFormFromState() {
  const cycle = state.cycle || {};
  const base = cycle.weekLabel || '本周';
  $('test-name').value = base.endsWith('周测') ? base : `${base}周测`;
  $('test-date').value = localDateIso(new Date());
  const byId = Object.fromEntries((cycle.scores || []).map((s) => [s.id, s]));
  $('politics-score').value = byId.politics?.score ?? '';
  $('politics-full').value = byId.politics?.full ?? 50;
  $('chinese-score').value = byId.chinese?.score ?? '';
  $('chinese-full').value = byId.chinese?.full ?? 120;
}

function setStatus(id, text, isError = false) {
  const el = $(id);
  el.textContent = text;
  el.classList.toggle('is-error', isError);
}

function showToast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('is-visible'), 3300);
}

function renderMemory() {
  const growth = getGrowth(state);
  const level = getLevel(growth).level;
  const points = getPointStatuses(state);
  const closed = points.filter((p) => p.closed).length;
  const done = state.tasks.filter((t) => t.done).length;
  const reviewed = Object.keys(state.reviews || {}).length;
  $('memory-stats').innerHTML = `
    <div class="mem-stat"><strong>Lv.${level}</strong><span>勇者等级</span></div>
    <div class="mem-stat"><strong>${growth}</strong><span>成长值</span></div>
    <div class="mem-stat"><strong>${closed}/${points.length}</strong><span>要点闭环</span></div>
    <div class="mem-stat"><strong>${done}/${state.tasks.length}</strong><span>任务完成</span></div>`;
  $('last-updated').textContent = `${state.cycle?.weekLabel || '本周'} · 已存本机`;
  return { growth, closed, points, done, reviewed };
}

async function callDeepSeek(cfg, messages, { json = false, maxTokens = 1200 } = {}) {
  if (!cfg.apiKey) throw new Error('还没有填写 DeepSeek API Key');
  const url = deepSeekChatUrl(cfg.baseUrl);
  const body = {
    model: cfg.model || 'deepseek-flash',
    messages,
    temperature: 0.2,
    max_tokens: maxTokens,
    stream: false,
    // deepseek-flash defaults to thinking mode; reasoning tokens share the
    // output budget and can leave the JSON content blank or truncated.
    thinking: { type: 'disabled' },
  };
  if (json) body.response_format = { type: 'json_object' };
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw new Error(`无法连接 DeepSeek（检查网络或 Base URL）：${error.message}`);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const msg = data?.error?.message || data?.message || `DeepSeek 请求失败 (HTTP ${response.status})`;
    throw new Error(msg);
  }
  const choice = data?.choices?.[0];
  if (choice?.finish_reason === 'length') throw new Error('DeepSeek 的 JSON 输出被长度上限截断了，请重试。');
  const content = choice?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('DeepSeek 没有返回可用的 JSON 内容，请重试。');
  }
  return content;
}

function renderAiResult() {
  const cycle = state.cycle;
  const el = $('ai-result');
  el.hidden = false;
  el.innerHTML = `
    <p class="eyebrow eyebrow-tight">新学习包已生成</p>
    <h3>${esc(cycle.headline)}</h3>
    <p>${esc(cycle.praise)}</p>
    <ul>
      <li>最大提升机会：${esc(cycle.opportunity?.title || '待确认')}</li>
      <li>复习要点：${cycle.reviewPoints.length} 个</li>
      <li>提分动作：${state.tasks.length} 个 · 记忆卡：${state.cards.length} 张（含本周时政）</li>
    </ul>
    <small>已写入本机记忆。下一步点上面的「导出学习包 .json」，交给电脑中转。</small>`;
}

async function handleSettingsSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const settings = readSettingsForm();
  saveSettings(settings);
  setStatus('settings-status', '已保存到本机。API Key 不会写进项目文件。');
  showToast('DeepSeek 设置已保存到本机');
}

async function handleTestConnection() {
  const cfg = readSettingsForm();
  if (!cfg.apiKey) {
    setStatus('settings-status', '请先填写 DeepSeek API Key。', true);
    $('api-key').focus();
    return;
  }
  const button = $('test-connection');
  button.disabled = true;
  setStatus('settings-status', '正在连接 DeepSeek…');
  try {
    saveSettings(cfg);
    const answer = await callDeepSeek(cfg, [
      { role: 'user', content: '只回复四个字：连接成功' },
    ], { maxTokens: 12 });
    setStatus('settings-status', `连接成功：${answer.trim().slice(0, 80)}`);
  } catch (error) {
    setStatus('settings-status', `连接失败：${error.message}`, true);
  } finally {
    button.disabled = false;
  }
}

function diagnosisInput() {
  const fd = new FormData($('diagnose-form'));
  return {
    testName: String(fd.get('testName') || '').trim(),
    testDate: String(fd.get('testDate') || ''),
    politicsScore: Number(fd.get('politicsScore')),
    politicsFull: Number(fd.get('politicsFull')),
    chineseScore: Number(fd.get('chineseScore')),
    chineseFull: Number(fd.get('chineseFull')),
    examText: String(fd.get('examText') || '').trim(),
    answerText: String(fd.get('answerText') || '').trim(),
  };
}

function validateDiagnosisInput(input) {
  if (!input.testName) return '请填写周测名称。';
  if (!input.testDate) return '请选择周测日期。';
  if (!Number.isFinite(input.politicsScore) || !Number.isFinite(input.politicsFull) || input.politicsScore < 0 || input.politicsScore > input.politicsFull) return '请检查道法得分与满分。';
  if (!Number.isFinite(input.chineseScore) || !Number.isFinite(input.chineseFull) || input.chineseScore < 0 || input.chineseScore > input.chineseFull) return '请检查语文得分与满分。';
  if (!input.examText) return '请粘贴原卷的题目、设问。';
  if (!input.answerText) return '请粘贴孩子答题卡上的作答或扣分。';
  return '';
}

async function handleDiagnoseSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const input = diagnosisInput();
  const problem = validateDiagnosisInput(input);
  if (problem) {
    setStatus('ai-status', problem, true);
    return;
  }
  const cfg = readSettingsForm();
  if (!cfg.apiKey) {
    setStatus('ai-status', '还没有 DeepSeek API Key。请先在下面填写并保存。', true);
    $('api-key').focus();
    return;
  }
  saveSettings(cfg);

  const button = $('diagnose-btn');
  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = 'DeepSeek 正在看卷子…';
  setStatus('ai-status', '已把卷子交给 DeepSeek，通常需要 10–40 秒。别关页面。');
  try {
    const messages = buildDiagnosisMessages(input);
    const content = await callDeepSeek(cfg, messages, { json: true, maxTokens: 4096 });
    const diagnosis = parseDiagnosisResponse(content);
    const next = applyDiagnosis(state, diagnosis, input, currentPack, Date.now());
    state = next;
    saveState(window.localStorage, state);
    renderMemory();
    renderAiResult();
    setStatus('ai-status', '诊断完成，本机记忆已更新。记得导出学习包。');
    showToast('DeepSeek 诊断完成，学习包已更新');
  } catch (error) {
    console.error(error);
    setStatus('ai-status', `诊断失败：${error.message}`, true);
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
  }
}

function exportPack() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `shifen-study-pack-${localDateIso(new Date())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast('学习包已导出，可交给电脑中转写入 Ace-1S');
}

async function handleImportPack(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || parsed.version !== STATE_VERSION || !parsed.cycle ||
        !Array.isArray(parsed.tasks) || !Array.isArray(parsed.cards)) {
      throw new Error('不是有效的ReinforcedExam 强化考试智能体学习包（缺少 cycle / tasks / cards）');
    }
    state = addKeywordCards(parsed, currentPack);
    saveState(window.localStorage, state);
    renderMemory();
    fillFormFromState();
    showToast('学习包已导入本机记忆。');
    $('ai-result').hidden = true;
    setStatus('ai-status', '已导入学习包。');
  } catch (error) {
    setStatus('ai-status', `导入失败：${error.message}`, true);
    showToast('学习包导入失败');
  } finally {
    event.target.value = '';
  }
}

function setupEvents() {
  $('settings-form').addEventListener('submit', handleSettingsSubmit);
  $('test-connection').addEventListener('click', handleTestConnection);
  $('diagnose-form').addEventListener('submit', handleDiagnoseSubmit);
  document.querySelector('[data-action="export-pack"]').addEventListener('click', exportPack);
  $('import-pack').addEventListener('change', handleImportPack);
}

async function boot() {
  try {
    const res = await fetch(new URL('../data/weekly-keywords.json', import.meta.url), { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      packs = Array.isArray(data.packs) ? data.packs : [];
    }
  } catch {
    packs = [];
  }
  currentPack = pickKeywordPack(packs, localDateKey(new Date()));
  state = loadState(window.localStorage, seedState, currentPack, Date.now());
  saveState(window.localStorage, state);
  fillSettingsForm(loadSettings());
  fillFormFromState();
  renderMemory();
  setupEvents();
  if (state.cycle?.headline) $('ai-result').hidden = true;
}

boot();
