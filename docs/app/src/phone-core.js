/* Pure data helpers for the phone PWA: backup, restored data, weekly history. */

import { getGrowth, getLevel, getPointStatuses } from './core.js';
import { STATE_VERSION } from './state.js';

export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';
export const PHONE_BACKUP_APP = 'shifen-phone';
export const PHONE_BACKUP_VERSION = 1;
export const HISTORY_KEY = 'shifen:phone-history:v1';
export const HISTORY_VERSION = 1;
export const SETTINGS_KEY = 'shifen:admin-settings:v1';
export const PRACTICE_KEY = 'shifen:phone-practice:v1';
export const EBBINGHAUS_MINUTES = [0, 5, 30, 720, 1440, 2880, 5760, 10080, 21600, 43200];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function normalizeSettings(saved) {
  const value = saved && typeof saved === 'object' ? saved : {};
  const rawModel = String(value.model || '').trim() || DEFAULT_DEEPSEEK_MODEL;
  return {
    apiKey: String(value.apiKey || '').trim(),
    // The old alias reached its retirement date in 2026. New requests use
    // the image-capable Flash model; other explicitly chosen ids are kept.
    model: rawModel === 'deepseek-chat' ? DEFAULT_DEEPSEEK_MODEL : rawModel,
    baseUrl: 'https://api.deepseek.com',
  };
}

export function buildKnowledgePrompt(graph) {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const lines = [];
  lines.push('【课标知识图谱 · 可引用的考点节点】');
  lines.push('以下 nodeId 来自本机课标知识图谱；只能引用列表里的 id，不确定就不要编。');
  for (const subject of ['politics', 'chinese']) {
    const group = nodes.filter((n) => n.subject === subject);
    if (!group.length) continue;
    lines.push(subject === 'politics' ? '道法：' : '语文：');
    for (const n of group) {
      lines.push(`- ${n.id}｜${n.cluster}｜${n.title}｜常见题型：${(n.exams || []).join('、')}`);
    }
  }
  lines.push(`除上面的诊断 JSON 字段外，请**额外返回且只返回这样两个数组字段**：
"questionStats":[{"number":"16(2)","subject":"道法 或 语文","type":"材料分析题","maxScore":15,"lost":7,"knowledgeIds":["上面的 nodeId"],"errorType":"未引用材料","confidence":"high 或 medium 或 low"}]
"knowledgeChecks":[{"nodeId":"上面的 nodeId","mastery":"weak 或 mastered","lost":7,"hits":1,"evidence":"第16(2)题 8/15 分","reason":"观点后没有引用材料"}]

要求：
- questionStats 只列能从卷面或答题卡确认的失分小题，最多 15 条；无法确认的不要编，分值用数字，不确定用 confidence:"low"。
- knowledgeChecks 分两类有证据的节点：失分节点写 mastery:"weak"（lost>0，写本轮失分合计）；本卷能明确确认做对的节点写 mastery:"mastered"（lost:0，hits≥1，evidence 写题号/得分/正确表现，reason 写为什么确定会）。两类合计最多 10 个；同一节点既有失分又有做对证据只写 weak，并累加 lost 与 hits。
- 只列能确定会／不会、本卷有清楚证据的节点。试卷没考到、看不清、或只是蒙对的不要列出，程序会自动把它们标成“待测”；不确定时宁可不列，不要为了填满图谱硬写。
- 统计是为了下一轮少做无用功：把复盘价值最高的真实失分点排出来，不要为了凑数把卷面全列一遍。
- 题目看不清就省略该数组项，仍然只输出一个 JSON 对象。`);
  return lines.join('\n');
}

function finiteNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeGraphAssessment(diagnosis, graph) {
  const nodeList = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const byId = new Map(nodeList.map((n) => [n.id, n]));
  const labels = { politics: '道法', chinese: '语文' };

  const merged = new Map();
  for (const raw of Array.isArray(diagnosis?.knowledgeChecks) ? diagnosis.knowledgeChecks : []) {
    const node = byId.get(String(raw?.nodeId || ''));
    if (!node) continue;
    const lost = Math.max(0, Math.min(100, finiteNumber(raw.lost)));
    const hits = Math.max(1, Math.min(20, Math.round(finiteNumber(raw.hits, 1))));
    const evidence = String(raw.evidence || '').trim().slice(0, 80);
    const reason = String(raw.reason || '').trim().slice(0, 160);
    const declared = String(raw.mastery || '').trim().toLowerCase();
    const isWeak = lost > 0 || declared === 'weak' || declared === '不会';
    const isMastered = declared === 'mastered' || declared === '确定会';
    // Older replies only listed lost nodes. A zero-lost node without explicit
    // positive evidence must stay untested rather than being called mastered.
    if (!isWeak && !isMastered) continue;
    const mastery = isWeak ? 'weak' : 'mastered';
    const old = merged.get(node.id);
    if (old) {
      old.lost = Math.min(100, old.lost + lost);
      old.hits = Math.min(20, old.hits + hits);
      if (evidence && !old.evidence.includes(evidence)) old.evidence = `${old.evidence ? `${old.evidence}；` : ''}${evidence}`.slice(0, 120);
      if (reason && !old.reason.includes(reason)) old.reason = `${old.reason ? `${old.reason}；` : ''}${reason}`.slice(0, 200);
      old.mastery = old.mastery === 'weak' || mastery === 'weak' || old.lost > 0 ? 'weak' : 'mastered';
    } else {
      merged.set(node.id, {
        nodeId: node.id, title: node.title, cluster: node.cluster,
        subject: node.subject, subjectLabel: labels[node.subject] || '其他',
        lost, hits, evidence, reason, mastery,
      });
    }
  }
  const masteryRank = { weak: 0, mastered: 1 };
  const checks = [...merged.values()].sort((a, b) => (
    masteryRank[a.mastery] - masteryRank[b.mastery] || b.lost - a.lost || b.hits - a.hits
  ));

  const questionStats = (Array.isArray(diagnosis?.questionStats) ? diagnosis.questionStats : [])
    .filter((q) => q && typeof q === 'object')
    .slice(0, 20)
    .map((q) => {
      const rawSubject = String(q.subject || '').trim();
      const subject = /道法|道德|政治/.test(rawSubject) ? 'politics'
        : /语文/.test(rawSubject) ? 'chinese' : 'other';
      return {
        number: String(q.number || '').trim().slice(0, 24) || '待确认',
        subject, subjectLabel: labels[subject] || '其他',
        type: String(q.type || '').trim().slice(0, 30),
        maxScore: Math.max(0, Math.min(200, finiteNumber(q.maxScore))),
        lost: Math.max(0, Math.min(200, finiteNumber(q.lost))),
        knowledgeIds: (Array.isArray(q.knowledgeIds) ? q.knowledgeIds : [])
          .map((id) => String(id)).filter((id) => byId.has(id)).slice(0, 4),
        errorType: String(q.errorType || '').trim().slice(0, 50),
        confidence: ['high', 'medium', 'low'].includes(q.confidence) ? q.confidence : 'medium',
      };
    });

  const bySubject = {
    politics: { questions: 0, lost: 0 },
    chinese: { questions: 0, lost: 0 },
    other: { questions: 0, lost: 0 },
  };
  const errorTypes = {};
  for (const q of questionStats) {
    bySubject[q.subject].questions++;
    bySubject[q.subject].lost += q.lost;
    if (q.errorType) errorTypes[q.errorType] = (errorTypes[q.errorType] || 0) + 1;
  }
  const totalFromQuestions = questionStats.reduce((sum, q) => sum + q.lost, 0);
  const totalLost = questionStats.length ? totalFromQuestions : checks.reduce((sum, c) => sum + c.lost, 0);
  return {
    version: 1,
    checks,
    questions: questionStats,
    bySubject,
    errorTypes,
    topNodes: checks.filter((c) => c.mastery === 'weak').slice(0, 4),
    totalLost,
    totalQuestions: questionStats.length,
  };
}

export function buildMasteryOverview(graph, assessment) {
  const labels = { politics: '道法', chinese: '语文' };
  const checks = new Map((Array.isArray(assessment?.checks) ? assessment.checks : [])
    .map((c) => [c.nodeId, c]));
  const rows = (Array.isArray(graph?.nodes) ? graph.nodes : []).map((node) => {
    const check = checks.get(node.id);
    const selfTest = check?.selfTest || null;
    let status = 'untested';
    let source = 'none';
    if (selfTest) {
      status = selfTest.passed === true ? 'mastered' : 'weak';
      source = 'selftest';
    } else if (check) {
      if (check.mastery === 'mastered' && !(Number(check.lost) > 0)) status = 'mastered';
      else if (check.mastery === 'weak' || Number(check.lost) > 0) status = 'weak';
      if (status !== 'untested') source = 'paper';
    }
    return {
      nodeId: node.id, title: node.title, cluster: node.cluster || '',
      subject: node.subject, subjectLabel: labels[node.subject] || '其他',
      status, source,
      evidence: check?.evidence || '', reason: check?.reason || '',
      lost: Number(check?.lost) || 0, selfTest,
    };
  });
  const counts = { mastered: 0, weak: 0, untested: 0 };
  const bySubject = {
    politics: { mastered: 0, weak: 0, untested: 0 },
    chinese: { mastered: 0, weak: 0, untested: 0 },
  };
  for (const row of rows) {
    counts[row.status]++;
    if (bySubject[row.subject]) bySubject[row.subject][row.status]++;
  }
  return { items: rows, counts, bySubject };
}

// Pick the smallest next win instead of asking a tired student to triage a
// dashboard. The order is deliberately: overdue recall (about a minute),
// then a one-minute self-test on an unpassed weak node, then one school task.
// Demo data never becomes an action; a real paper always comes first.
export function buildTodayMinimum({ state, practice, now = Date.now() } = {}) {
  const eyebrow = '今天先做这一件';
  const cycle = state?.cycle;
  if (!cycle || cycle.isDemo === true || cycle.archived === true) {
    return {
      kind: 'capture', actionId: '', minutes: 1, eyebrow,
      title: '先拍下这次的卷子',
      detail: '不用抄错题本。拍下卷面，让 DeepSeek 帮你看看，哪一处最值得先补。',
      why: '不用一次解决所有问题，先看清楚这一步可以怎么走。',
      cta: '去拍这次的卷子 →',
    };
  }

  const issues = Array.isArray(practice?.issues) ? practice.issues : [];
  const due = issues
    .filter((issue) => issue && issue.status !== 'resolved'
      && Number.isFinite(Number(issue.memory?.nextDue))
      && Number(issue.memory.nextDue) <= now)
    .sort((a, b) => Number(a.memory.nextDue) - Number(b.memory.nextDue)
      || Number(b.memory?.stage || 0) - Number(a.memory?.stage || 0));
  const nextIssue = due[0];
  if (nextIssue) {
    return {
      kind: 'memory', actionId: String(nextIssue.id || ''), minutes: 1, eyebrow,
      title: nextIssue.title || '现在到期的记忆确认',
      detail: '先不看答案，试着自己回忆一遍；想不起来也没关系，再点开对照。',
      why: `${due.length} 条今天到期 · 先看这一条 · 约 1 分钟`,
      cta: '花 1 分钟复习这一题 →',
    };
  }

  const assessment = cycle.graphAssessment;
  const topNodes = Array.isArray(assessment?.topNodes) ? assessment.topNodes : [];
  const checks = Array.isArray(assessment?.checks) ? assessment.checks : [];
  const weakNodes = (topNodes.length ? topNodes : checks.filter((c) => c?.mastery === 'weak'))
    .filter((node) => node && node.nodeId && node.selfTest?.passed !== true);
  const weak = weakNodes[0];
  if (weak) {
    const lost = Number(weak.lost) || 0;
    return {
      kind: 'selftest', actionId: String(weak.nodeId), minutes: 1, eyebrow,
      title: weak.title || '自测一个失分点',
      detail: 'AI 只出 2 道小题：先试着自己写一写，再对答案。',
      why: `${weak.subjectLabel || '本科'}${weak.cluster ? ` · ${weak.cluster}` : ''}${lost > 0 ? ` · 卷面失 ${lost} 分` : ''} · 约 1 分钟`,
      cta: '花 1 分钟小测一下 →',
    };
  }

  const tasks = Array.isArray(state?.tasks) ? state.tasks : [];
  const task = tasks.find((t) => t && !t.done && t.tier === 'main')
    || tasks.find((t) => t && !t.done);
  if (task) {
    const minutes = Math.max(1, Math.round(Number(task.minutes) || 15));
    const boost = cycle.opportunity?.potential ? ` · ${cycle.opportunity.potential}` : '';
    return {
      kind: 'task', actionId: String(task.id || ''), minutes, eyebrow,
      title: task.title || '完成今天的主线任务',
      detail: task.detail || '只做这一步。做完回来点一下，给自己一个交代。',
      why: `${task.why || cycle.opportunity?.title || '来自本次周测'} · 约 ${minutes} 分钟${boost}`,
      cta: '我完成了，记一笔 →',
    };
  }

  return {
    kind: 'done', actionId: '', minutes: 0, eyebrow,
    title: '今天这一件，已经做好了',
    detail: '不用再加量。想保持手感，就翻翻错题；不想学，现在就可以休息。',
    why: '完成今天这一小步，就已经在往前走。',
    cta: '看看已经解决的问题 →',
  };
}

function examNumberOrNull(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim()) {
    const m = v.match(/-?\d+(?:\.\d+)?/);
    if (m) {
      const n = Number(m[0]);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

export function normalizeExamExtraction(raw) {
  const value = isPlainObject(raw) ? raw : {};
  const subjects = [];
  for (const s of Array.isArray(value.subjects) ? value.subjects : []) {
    const t = String(s || '').trim();
    if (/道法|道德|政治/.test(t) && !subjects.includes('politics')) subjects.push('politics');
    if (/语文/.test(t) && !subjects.includes('chinese')) subjects.push('chinese');
  }
  const politicsScore = examNumberOrNull(value.politicsScore);
  const politicsFull = examNumberOrNull(value.politicsFull);
  const chineseScore = examNumberOrNull(value.chineseScore);
  const chineseFull = examNumberOrNull(value.chineseFull);
  if (!subjects.length) {
    if (politicsScore != null || politicsFull != null) subjects.push('politics');
    if (chineseScore != null || chineseFull != null) subjects.push('chinese');
  }
  if (!subjects.length) subjects.push('politics', 'chinese');
  return {
    testName: typeof value.testName === 'string' ? value.testName.trim().slice(0, 40) : '',
    subjects: ['politics', 'chinese'].filter((id) => subjects.includes(id)),
    politicsScore,
    politicsFull,
    chineseScore,
    chineseFull,
  };
}

export function normalizeScoreEstimate(raw) {
  const value = isPlainObject(raw) ? raw : {};
  return {
    politicsScore: examNumberOrNull(value.politicsScore),
    chineseScore: examNumberOrNull(value.chineseScore),
    confidence: ['high', 'medium', 'low'].includes(value.confidence) ? value.confidence : 'low',
    basis: typeof value.basis === 'string' ? value.basis.trim().slice(0, 240) : '',
  };
}

function shortText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function shortTexts(value, maxItems, maxLength) {
  return (Array.isArray(value) ? value : [])
    .map((item) => shortText(item, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function normalizeReportIssues(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter((item) => isPlainObject(item) && typeof item.title === 'string' && item.title.trim())
    .slice(0, 8)
    .map((item) => ({
      title: shortText(item.title, 46),
      subject: /道法|政治|道德/.test(String(item.subject || '')) ? 'politics' : 'chinese',
      nodeId: typeof item.nodeId === 'string' ? item.nodeId.trim().slice(0, 60) : '',
      evidence: shortText(item.evidence, 100),
      advice: shortText(item.advice, 220),
      checkQuestion: shortText(item.checkQuestion, 160),
      checkAnswer: shortText(item.checkAnswer, 240),
    }));
}

export function normalizeExamReport(raw) {
  const value = isPlainObject(raw) ? raw : {};
  const arg = isPlainObject(value.argumentation) ? value.argumentation : {};
  const essay = isPlainObject(value.essay) ? value.essay : {};
  return {
    summary: shortText(value.summary, 600),
    sections: (Array.isArray(value.sections) ? value.sections : [])
      .filter(isPlainObject).slice(0, 8).map((s) => ({
        name: shortText(s.name, 30), analysis: shortText(s.analysis, 280), advice: shortText(s.advice, 220),
      })).filter((s) => s.name || s.analysis || s.advice),
    questionNotes: (Array.isArray(value.questionNotes) ? value.questionNotes : [])
      .filter(isPlainObject).slice(0, 18).map((q) => ({
        number: shortText(q.number, 18), type: shortText(q.type, 24),
        analysis: shortText(q.analysis, 300), advice: shortText(q.advice, 220),
      })).filter((q) => q.number || q.analysis),
    argumentation: {
      overview: shortText(arg.overview, 600), problems: shortTexts(arg.problems, 5, 180),
      advice: shortTexts(arg.advice, 5, 180),
    },
    essay: {
      overview: shortText(essay.overview, 600), strengths: shortTexts(essay.strengths, 4, 180),
      problems: shortTexts(essay.problems, 5, 180), advice: shortTexts(essay.advice, 5, 180),
      rewrite: shortText(essay.rewrite, 800),
    },
    trainingPlan: (Array.isArray(value.trainingPlan) ? value.trainingPlan : [])
      .filter(isPlainObject).slice(0, 8).map((d, i) => ({
        day: Math.max(1, Math.min(14, Math.round(Number(d.day) || i + 1))),
        title: shortText(d.title, 40), detail: shortText(d.detail, 220),
        minutes: Math.max(2, Math.min(180, Math.round(Number(d.minutes) || 15))),
        check: shortText(d.check, 160),
      })).filter((d) => d.title || d.detail),
    issues: normalizeReportIssues(value.issues),
  };
}

export function emptyPractice() {
  return { version: 1, issues: [] };
}

export function normalizePractice(raw) {
  const value = isPlainObject(raw) ? raw : {};
  const issues = (Array.isArray(value.issues) ? value.issues : [])
    .filter((i) => isPlainObject(i) && typeof i.title === 'string' && i.title.trim())
    .slice(0, 100)
    .map((i, index) => {
      const memory = isPlainObject(i.memory) ? i.memory : {};
      const stage = Math.max(0, Math.min(EBBINGHAUS_MINUTES.length + 1, Math.round(Number(memory.stage) || 0)));
      const due = Number(memory.nextDue);
      const log = (Array.isArray(memory.history) ? memory.history : []).filter(isPlainObject).slice(-80)
        .map((h) => ({ at: Number(h.at) || 0, rating: ['again', 'hard', 'good'].includes(h.rating) ? h.rating : 'again', stage: Math.max(0, Math.round(Number(h.stage) || 0)) }));
      const resolved = i.status === 'resolved';
      return {
        id: shortText(i.id, 80) || `issue-${index}`,
        title: shortText(i.title, 60),
        subject: i.subject === 'politics' ? 'politics' : 'chinese',
        nodeId: shortText(i.nodeId, 60),
        evidence: shortText(i.evidence, 140),
        advice: shortText(i.advice, 240),
        checkQuestion: shortText(i.checkQuestion, 180),
        checkAnswer: shortText(i.checkAnswer, 260),
        status: resolved ? 'resolved' : 'open',
        foundAt: Number(i.foundAt) || 0,
        resolvedAt: Number(i.resolvedAt) || null,
        sourceCycleId: shortText(i.sourceCycleId, 80),
        sourceTitle: shortText(i.sourceTitle, 80),
        sourceDate: shortText(i.sourceDate, 40),
        memory: {
          stage: Math.max(0, stage), nextDue: resolved ? null : (Number.isFinite(due) ? due : 0),
          lastReviewed: Number(memory.lastReviewed) || 0, history: log,
        },
      };
    });
  return { version: 1, issues };
}

export function loadPractice(storage) {
  try {
    return normalizePractice(JSON.parse(storage?.getItem(PRACTICE_KEY) || ''));
  } catch {
    return emptyPractice();
  }
}

export function savePractice(storage, practice) {
  try {
    storage?.setItem(PRACTICE_KEY, JSON.stringify(normalizePractice(practice)));
    return true;
  } catch {
    return false;
  }
}

export function addIssuesFromReport(practice, report, meta, cycleId, now = Date.now()) {
  const next = normalizePractice(practice);
  const issues = next.issues.slice();
  const incoming = Array.isArray(report?.issues) ? report.issues : [];
  for (const raw of incoming) {
    const title = shortText(raw?.title, 60);
    if (!title) continue;
    const subject = raw.subject === 'politics' ? 'politics' : 'chinese';
    if (issues.some((i) => i.status === 'open' && i.title === title && i.subject === subject)) continue;
    issues.push({
      id: `issue-${cycleId}-${issues.length}-${Math.round(now)}`, title, subject,
      nodeId: shortText(raw.nodeId, 60), evidence: shortText(raw.evidence, 140),
      advice: shortText(raw.advice, 240), checkQuestion: shortText(raw.checkQuestion, 180),
      checkAnswer: shortText(raw.checkAnswer, 260), status: 'open', foundAt: now,
      resolvedAt: null, sourceCycleId: cycleId,
      sourceTitle: shortText(meta?.testName || '', 80), sourceDate: shortText(meta?.testDate || '', 40),
      memory: { stage: 0, nextDue: now, lastReviewed: 0, history: [] },
    });
  }
  return { version: 1, issues };
}

export function reviewPracticeIssue(practice, id, rating, now = Date.now()) {
  const next = normalizePractice(practice);
  const index = next.issues.findIndex((i) => i.id === id);
  if (index < 0) return next;
  const issue = next.issues[index];
  if (issue.status === 'resolved') return next;
  const memory = issue.memory;
  let stage = memory.stage;
  let status = 'open';
  let resolvedAt = null;
  let nextDue;
  if (rating === 'good') {
    stage = Math.min(EBBINGHAUS_MINUTES.length, stage + 1);
    if (stage >= EBBINGHAUS_MINUTES.length) {
      status = 'resolved';
      resolvedAt = now;
      nextDue = null;
    } else {
      nextDue = now + EBBINGHAUS_MINUTES[stage] * 60_000;
    }
  } else if (rating === 'hard') {
    nextDue = now + Math.max(5, Math.round(EBBINGHAUS_MINUTES[Math.max(1, stage)] / 2)) * 60_000;
  } else {
    stage = 0;
    nextDue = now + 5 * 60_000;
  }
  next.issues[index] = {
    ...issue, status, resolvedAt,
    memory: {
      stage, nextDue, lastReviewed: now,
      history: [...memory.history, { at: now, rating: ['again', 'hard', 'good'].includes(rating) ? rating : 'again', stage }].slice(-80),
    },
  };
  return next;
}

export function resolvePracticeIssue(practice, id, now = Date.now(), resolved = true) {
  const next = normalizePractice(practice);
  const index = next.issues.findIndex((i) => i.id === id);
  if (index < 0) return next;
  next.issues[index] = {
    ...next.issues[index], status: resolved ? 'resolved' : 'open',
    resolvedAt: resolved ? now : null,
    memory: { ...next.issues[index].memory, nextDue: resolved ? null : now },
  };
  return next;
}

export function buildSelfTestMessages(node) {
  const subject = node?.subject === 'politics' ? '道法' : '语文';
  const system = `你是一位熟悉深圳中考的初三${subject}老师。现在是“1 分钟自测”，只针对用户指定的一个课标考点出 2 道小题。
要求：
1. 题目短、能口头或用两三句话回答，不要抄长材料；
2. 优先针对学生常见错误设计干扰，直击这次周测暴露的问题；
3. 必须给出简洁答案和一句话解释；
4. 只输出一个 JSON 对象：{"questions":[{"stem":"题干","answer":"参考答案","explain":"易错提醒"}]}。不要 Markdown。`;
  const user = `考点：${node.title}
学科：${subject}
模块：${node.cluster}
课标依据：${node.standard}
常见题型：${(node.exams || []).join('、')}
常见错误：${(node.mistakes || []).join('、')}
请只出 2 道 1 分钟自测题。`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

export function summaryFromState(state, now = Date.now()) {
  const cycle = state?.cycle || {};
  const tasks = Array.isArray(state?.tasks) ? state.tasks : [];
  const points = getPointStatuses(state || {});
  const growth = getGrowth(state || {});
  return {
    cycleId: String(cycle.id || ''),
    weekLabel: String(cycle.weekLabel || ''),
    testName: String(cycle.testName || ''),
    testDateLabel: String(cycle.testDateLabel || ''),
    examTitle: String(cycle.examTitle || cycle.weekLabel || ''),
    examDate: String(cycle.testDate || ''),
    headline: String(cycle.headline || ''),
    praise: String(cycle.praise || ''),
    savedAt: new Date(now).toISOString(),
    scores: (Array.isArray(cycle.scores) ? cycle.scores : []).map((s) => ({
      name: String(s?.name || ''), score: Number(s?.score) || 0, full: Number(s?.full) || 0,
      estimated: Boolean(s?.estimated),
    })),
    opportunity: cycle.opportunity ? {
      subjectLabel: String(cycle.opportunity.subjectLabel || ''),
      title: String(cycle.opportunity.title || ''),
      evidence: String(cycle.opportunity.evidence || ''),
    } : null,
    growth,
    level: getLevel(growth).level,
    pointClosed: points.filter((p) => p.closed).length,
    pointTotal: points.length,
    taskDone: tasks.filter((t) => t?.done).length,
    taskTotal: tasks.length,
    reviewedCards: Object.keys(state?.reviews || {}).length,
    focusSessions: Array.isArray(state?.focusSessions) ? state.focusSessions.length : 0,
    focusSeconds: Array.isArray(state?.focusSessions)
      ? state.focusSessions.reduce((sum, s) => sum + (Number(s?.seconds) || 0), 0)
      : 0,
    graph: cycle.graphAssessment || null,
    report: cycle.examReport || null,
  };
}

export function upsertCycleHistory(history, state, now = Date.now()) {
  const records = Array.isArray(history) ? history.slice() : [];
  if (!state?.cycle || state.cycle.isDemo === true || state.cycle.archived === true) return records;
  const summary = summaryFromState(state, now);
  const key = summary.cycleId || `${summary.weekLabel}|${summary.testName}`;
  const index = records.findIndex((r) => (r.cycleId || `${r.weekLabel}|${r.testName}`) === key);
  if (index >= 0) {
    records[index] = summary;
  } else {
    records.unshift(summary);
  }
  records.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
  return records.slice(0, 30);
}

export function loadHistory(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(HISTORY_KEY) || '');
    if (parsed?.version === HISTORY_VERSION && Array.isArray(parsed.records)) return parsed.records;
  } catch {
    // No history yet, or a damaged local record: starting empty is safe.
  }
  return [];
}

export function saveHistory(storage, records) {
  try {
    storage?.setItem(HISTORY_KEY, JSON.stringify({ version: HISTORY_VERSION, records }));
    return true;
  } catch {
    return false;
  }
}

export function backupFileName(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const p = (n) => String(n).padStart(2, '0');
  return `shifen-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
}

export function buildBackup({ state, history = [], practice, settings = {}, now = new Date() }) {
  if (!state || !state.cycle || !Array.isArray(state.tasks) || !Array.isArray(state.cards)) {
    throw new Error('没有可以备份的本周学习记录');
  }
  return {
    app: PHONE_BACKUP_APP,
    appLabel: 'ReinforcedExam 强化考试智能体 · 周测本',
    version: PHONE_BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    settings: { model: normalizeSettings(settings).model },
    // API Key is intentionally not copied. The key belongs to this device.
    state: clone(state),
    history: clone(Array.isArray(history) ? history : []),
    practice: normalizePractice(practice),
  };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertRestore(condition, message = '备份的本周学习记录格式不正确，未恢复。') {
  if (!condition) throw new Error(message);
}

function validRestoreGraph(graph) {
  if (graph == null) return true;
  if (!isPlainObject(graph) || !Array.isArray(graph.checks)
      || !Array.isArray(graph.questions) || !Array.isArray(graph.topNodes)) return false;
  if (typeof graph.totalLost !== 'number' || !Number.isFinite(graph.totalLost)
      || typeof graph.totalQuestions !== 'number' || !Number.isFinite(graph.totalQuestions)) return false;
  for (const n of [...graph.checks, ...graph.topNodes]) {
    if (!isPlainObject(n) || typeof n.nodeId !== 'string' || typeof n.title !== 'string'
        || typeof n.lost !== 'number' || !Number.isFinite(n.lost)) return false;
    if (n.selfTest != null && (!isPlainObject(n.selfTest) || typeof n.selfTest.passed !== 'boolean')) return false;
  }
  for (const q of graph.questions) {
    if (!isPlainObject(q) || typeof q.number !== 'string' || typeof q.subjectLabel !== 'string'
        || typeof q.lost !== 'number' || !Number.isFinite(q.lost)) return false;
  }
  return true;
}

function validateRestoreState(state) {
  assertRestore(isPlainObject(state), '备份缺少本周学习记录');
  assertRestore(state.version === STATE_VERSION, '备份来自旧版本，或缺少数据版本号，未恢复。');
  assertRestore(isPlainObject(state.cycle), '备份缺少本周循环数据。');
  assertRestore(typeof state.cycle.id === 'string' && typeof state.cycle.weekLabel === 'string'
    && typeof state.cycle.headline === 'string' && typeof state.cycle.praise === 'string',
  '备份的本周循环字段不完整，未恢复。');
  assertRestore(Array.isArray(state.cycle.scores), '备份的分数格式不正确，未恢复。');
  for (const score of state.cycle.scores) {
    assertRestore(isPlainObject(score) && typeof score.name === 'string'
      && typeof score.score === 'number' && Number.isFinite(score.score)
      && typeof score.full === 'number' && Number.isFinite(score.full),
    '备份的分数格式不正确，未恢复。');
  }
  if (state.cycle.opportunity != null) {
    assertRestore(isPlainObject(state.cycle.opportunity)
      && typeof state.cycle.opportunity.title === 'string');
  }
  assertRestore(validRestoreGraph(state.cycle.graphAssessment), '备份的知识图谱统计格式不正确，未恢复。');
  assertRestore(typeof state.baseGrowth === 'number' && Number.isFinite(state.baseGrowth),
    '备份的成长值格式不正确，未恢复。');
  assertRestore(Array.isArray(state.tasks) && Array.isArray(state.cards),
    '备份的本周内容格式不完整，未恢复。');
  if (state.reviews !== undefined) assertRestore(isPlainObject(state.reviews), '备份的卡片复习记录格式不正确，未恢复。');
  if (state.focusSessions !== undefined) assertRestore(Array.isArray(state.focusSessions), '备份的专注记录格式不正确，未恢复。');
  for (const task of state.tasks) {
    assertRestore(isPlainObject(task) && typeof task.id === 'string' && typeof task.title === 'string'
      && typeof task.done === 'boolean');
    for (const key of ['minutes', 'reward']) {
      if (task[key] !== undefined) {
        assertRestore(typeof task[key] === 'number' && Number.isFinite(task[key]),
          '备份的任务数值格式不正确，未恢复。');
      }
    }
  }
  for (const card of state.cards) {
    assertRestore(isPlainObject(card) && typeof card.id === 'string'
      && typeof card.front === 'string' && typeof card.back === 'string');
  }
  for (const session of state.focusSessions || []) {
    assertRestore(isPlainObject(session) && typeof session.seconds === 'number'
      && Number.isFinite(session.seconds), '备份的专注记录格式不正确，未恢复。');
  }
}

function validateRestoreHistory(history) {
  if (history === undefined) return [];
  assertRestore(Array.isArray(history), '备份的周测档案格式不正确，未恢复。');
  assertRestore(history.length <= 100, '备份的周测档案过多，未恢复。');
  for (const record of history) {
    assertRestore(isPlainObject(record), '备份的周测档案格式不正确，未恢复。');
    for (const key of ['cycleId', 'weekLabel', 'testName', 'testDateLabel', 'headline', 'praise', 'savedAt']) {
      if (record[key] !== undefined) assertRestore(typeof record[key] === 'string');
    }
    for (const key of ['growth', 'level', 'pointClosed', 'pointTotal', 'taskDone', 'taskTotal',
      'reviewedCards', 'focusSessions', 'focusSeconds']) {
      if (record[key] !== undefined) {
        assertRestore(typeof record[key] === 'number' && Number.isFinite(record[key]),
          '备份的周测档案数值格式不正确，未恢复。');
      }
    }
    if (record.scores !== undefined) {
      assertRestore(Array.isArray(record.scores));
      for (const score of record.scores) {
        assertRestore(isPlainObject(score) && typeof score.name === 'string'
          && typeof score.score === 'number' && Number.isFinite(score.score)
          && typeof score.full === 'number' && Number.isFinite(score.full));
      }
    }
    if (record.opportunity != null) {
      assertRestore(isPlainObject(record.opportunity)
        && (record.opportunity.title === undefined || typeof record.opportunity.title === 'string'));
    }
    if (record.graph != null) {
      assertRestore(isPlainObject(record.graph) && Array.isArray(record.graph.topNodes || []));
      for (const node of record.graph.topNodes || []) {
        assertRestore(isPlainObject(node) && typeof node.title === 'string'
          && typeof node.lost === 'number' && Number.isFinite(node.lost));
      }
    }
  }
  return history.slice(0, 30).map(clone);
}

export function validateBackup(text) {
  let data;
  try {
    data = typeof text === 'string' ? JSON.parse(text) : text;
  } catch {
    throw new Error('这不是一份有效的 JSON 备份文件');
  }
  if (!data || data.app !== PHONE_BACKUP_APP || data.version !== PHONE_BACKUP_VERSION) {
    throw new Error('这不是ReinforcedExam 强化考试智能体手机端备份（或备份版本不兼容）');
  }
  validateRestoreState(data.state);
  const state = data.state;
  const history = validateRestoreHistory(data.history);
  const modelRaw = normalizeSettings(data.settings).model;
  const model = /^[A-Za-z0-9._-]{1,64}$/.test(modelRaw) ? modelRaw : DEFAULT_DEEPSEEK_MODEL;
  return {
    state: clone(state),
    history,
    practice: normalizePractice(data.practice),
    settings: { model },
  };
}
