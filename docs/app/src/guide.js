import { seedState } from './data.js';
import { saveState, addKeywordCards, loadState, STATE_VERSION, STORAGE_KEY } from './state.js';
import { pickKeywordPack } from './core.js';
import { mergeStudyPack } from './merge.js';

const $ = (id) => document.getElementById(id);

function dateKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function setStatus(text, error = false) {
  const el = $('guide-import-status');
  el.textContent = text;
  el.classList.toggle('is-error', error);
}

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('is-visible');
  window.setTimeout(() => el.classList.remove('is-visible'), 3000);
}

let keywordPack = null;
try {
  const res = await fetch(new URL('../data/weekly-keywords.json', import.meta.url), { cache: 'no-store' });
  if (res.ok) keywordPack = pickKeywordPack((await res.json()).packs || [], dateKey());
} catch { /* optional */ }

$('guide-import').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || parsed.version !== STATE_VERSION || !parsed.cycle ||
        !Array.isArray(parsed.tasks) || !Array.isArray(parsed.cards)) {
      throw new Error('不是有效的ReinforcedExam 强化考试智能体学习包（缺少 cycle / tasks / cards）');
    }
    let localState = null;
    try {
      const rawLocal = window.localStorage.getItem(STORAGE_KEY);
      if (rawLocal) {
        const probe = JSON.parse(rawLocal);
        if (probe?.version === STATE_VERSION) localState = loadState(window.localStorage, seedState, keywordPack, Date.now());
      }
    } catch { localState = null; }
    const state = localState
      ? mergeStudyPack(localState, parsed, keywordPack)
      : addKeywordCards(parsed, keywordPack);
    saveState(window.localStorage, state);
    setStatus(`已导入「${parsed.cycle.weekLabel || '本周'}」并保留本机成长值、复习记录与专注记录。点下面的按钮打开用户端。`);
    toast('学习包已导入本机用户端');
  } catch (error) {
    setStatus(`导入失败：${error.message}`, true);
    toast('学习包导入失败');
  } finally {
    event.target.value = '';
  }
});
