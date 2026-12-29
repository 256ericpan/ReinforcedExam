/* DeepSeek-facing helpers for the phone admin. Pure data transforms only;
 * the network call itself lives in admin.js so these can be unit tested. */

import { mergeStudyPack } from './merge.js';

export const DEEPSEEK_ORIGIN = 'https://api.deepseek.com';

/**
 * Build the chat-completions URL without ever letting a typo or a pasted
 * "compatible" endpoint receive the user's DeepSeek key. Only the official
 * origin (root or /v1 path) is accepted.
 */
export function deepSeekChatUrl(baseUrl) {
  const raw = String(baseUrl || DEEPSEEK_ORIGIN).trim() || DEEPSEEK_ORIGIN;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('DeepSeek Base URL 格式不正确，请使用官方地址 https://api.deepseek.com');
  }
  if (url.origin !== DEEPSEEK_ORIGIN) {
    throw new Error('为保护你的 API Key，Base URL 只能使用 DeepSeek 官方地址 https://api.deepseek.com');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('DeepSeek Base URL 不能包含账号、查询参数或锚点');
  }
  const pathname = url.pathname.replace(/\/+$/, '');
  if (pathname !== '' && pathname !== '/v1') {
    throw new Error('DeepSeek Base URL 只能是官方地址（可带 /v1）');
  }
  return `${DEEPSEEK_ORIGIN}${pathname}/chat/completions`;
}

export function normalizeSubject(value, tag = '') {
  const s = String(value || '').trim().toLowerCase();
  const t = `${value || ''} ${tag || ''}`;
  if (s === 'politics' || s === '道法' || t.includes('道法') || t.includes('道德与法治')) return 'politics';
  if (s === 'chinese' || s === '语文' || t.includes('语文')) return 'chinese';
  return 'chinese';
}

function subjectLabel(subject) {
  return subject === 'politics' ? '道法' : '语文';
}

export function buildDiagnosisMessages(input) {
  const {
    testName = '',
    testDate = '',
    politicsScore = '',
    politicsFull = 50,
    chineseScore = '',
    chineseFull = 120,
    examText = '',
    answerText = '',
  } = input || {};

  const system = `你是一位熟悉深圳中考的初三道法与语文周测诊断老师。你的任务是根据家长提供的原卷与孩子答题卡内容，做一次“以证据为基础”的周测诊断，并生成一份可直接用于学习小助手的 JSON。

必须遵守：
1. 先鼓励：指出卷面上真实、具体的进步。禁止空泛的“你真棒”。
2. 只选 1 个“最大提升机会”，再给 2–3 个复习要点，3–5 个每天可完成的提分动作，2–5 张记忆卡。只按卷面实际出现的科目出题：只有语文卷就只诊断语文，不要为了“覆盖两科”硬写道法。
3. 每条判断必须来自原卷或答题卡。不要编造原卷没有的事实；纸面明确给出的分数写进 examInfo。若卷面没有可确认的分数，请根据答题卡上的红笔批改、答案对错与采分点重新打分，写进 scoreEstimate，并用 confidence/basis 说明把握；它只是 AI 估分，不能冒充学校正式分数。
4. 深圳考情：道法单独开卷、50 分钟 50 分，重视开卷定位、材料关键词、教材观点、术语与分点作答；语文 120 分钟 120 分，重视默写错字、文言实词、现代文“内容+结构+效果”以及作文审题选材。
5. 只输出一个 JSON 对象，不要 Markdown，不要任何解释文字。
6. 照片中可能包含姓名、学号等个人信息，不要把它们写进 JSON 或吐槽里。
7. examInfo.subjects 只列卷面实际出现的科目，例如 ["语文"] 或 ["道法","语文"]。能看清的考试名称、得分、满分写 examInfo；看不清的数字写 null，名称写空字符串。看不清的分数可用 scoreEstimate 按答题卡与采分点估分；看不出该科是否存在时才按 subject 列表判断。
8. examReport 是给家长和学生看的本轮“试卷分析报告”：必须按这张卷子的真实题目写。尤其要把论述/议论文阅读题、作文题单独写细：论述题写清论点—论据—论证/答题结构；作文写清立意、选材、结构、语言、具体可改之处。看不清的题号或细节不要编。
9. examReport.issues 列出本轮最值得追踪的 1–5 个具体问题，每个都要有题号证据和之后可自测的 checkQuestion/checkAnswer；trainingPlan 给 5–7 天的后续训练安排，每天一个能在 10–25 分钟内完成、可检查的小动作。题目不需要的栏目可留空，但 examReport 对象和字段名要保持。

JSON 结构（字段名必须一致）：
{
  "examInfo": {"testName": "从卷面识别的考试/周测名称；看不清写空字符串", "subjects": ["语文"], "politicsScore": null, "politicsFull": null, "chineseScore": null, "chineseFull": 120},
  "scoreEstimate": {"politicsScore": null, "chineseScore": 86, "confidence": "medium", "basis": "答题卡没有总分，按红笔扣分与采分点估算"},
  "examReport": {
    "summary": "整张卷的总体分析（2–4 句，有题号证据）",
    "sections": [{"name": "古诗文阅读", "analysis": "本板块做得怎样、证据", "advice": "具体建议"}],
    "questionNotes": [{"number": "12(2)", "type": "文言翻译", "analysis": "这题为什么失分", "advice": "本题怎么改"}],
    "argumentation": {"overview": "论述类文本/论述题的论证脉络、答题表现", "problems": ["具体问题"], "advice": ["下一步怎么练"]},
    "essay": {"overview": "作文审题立意、选材、结构、语言总评", "strengths": ["真实优点"], "problems": ["具体问题"], "advice": ["可操作的修改建议"], "rewrite": "一句或一小段可直接照做的改写示例"},
    "trainingPlan": [{"day": 1, "title": "训练主题", "detail": "做什么、怎么做", "minutes": 15, "check": "怎么确认完成"}],
    "issues": [{"title": "之后要追踪的问题", "subject": "语文", "nodeId": "上面图谱中的 nodeId", "evidence": "题号/卷面证据", "advice": "怎么练", "checkQuestion": "之后自测的提问", "checkAnswer": "自测参考答案"}]
  },
  "headline": "一句具体、有卷面证据的积极反馈",
  "praise": "一段基于卷面证据的鼓励，1–2 句",
  "wins": [{"label": "已拿下的具体表现", "detail": "证据或数据"}],
  "opportunity": {
    "subject": "道法 或 语文",
    "title": "最大提升机会，如 材料题：观点要接材料",
    "why": "为什么是这个机会，引用答题卡中的表现",
    "evidence": "题号 · 得分/满分",
    "lost": 7,
    "frequency": "出现频次，如 近 2 次周测都出现",
    "potential": "预计可追回 X 分（依据不足就写待确认）"
  },
  "reviewPoints": [
    {"subject": "道法 或 语文", "title": "一句话复习要点", "goal": "练到什么程度算过关", "tag": "道法 · 材料题"}
  ],
  "tasks": [
    {"pointIndex": 0, "tier": "main 或 side", "subject": "道法 或 语文", "title": "提分动作", "detail": "具体做什么", "why": "对应题号或依据", "minutes": 15, "reward": 10}
  ],
  "cards": [
    {"subject": "道法 或 语文", "tag": "道法 · 时政", "front": "卡片正面问题", "back": "卡片背面答案", "explanation": "记忆钩子或易错点"}
  ]
}`;

  const user = `【周测名称】${testName}
【周测日期】${testDate}
【分数】道法 ${politicsScore ?? '待识别/未填'}/${politicsFull ?? '待识别/未填'}；语文 ${chineseScore ?? '待识别/未填'}/${chineseFull ?? '待识别/未填'}

【原卷：题目、设问、参考答案（如有）】
${examText || '（家长未提供）'}

【孩子答题卡：孩子的作答、老师扣分、错题号】
${answerText || '（家长未提供）'}`;

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/**
 * Photo-aware variant used by the phone PWA.  The same system prompt and
 * score context stays intact; only the user message becomes an OpenAI-style
 * content-block array with validated image data URLs appended.
 */
export function buildVisionDiagnosisMessages(input, imageDataUrls = []) {
  const plain = buildDiagnosisMessages(input);
  const images = (Array.isArray(imageDataUrls) ? imageDataUrls : [])
    .filter((url) => typeof url === 'string'
      && /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(url))
    .slice(0, 12);
  if (!images.length) return plain;
  const userText = `${plain[1].content}

【试卷照片】
随信附上 ${images.length} 张周测照片（原卷、答题卡、老师批改讲评，顺序可能混合）。
请先看图，再结合上面的分数与文字诊断：优先读取照片里真实可见的题号、采分点、扣分与错因；
字迹看不清、图片不清楚或答案被遮挡时写「待确认」，不要编造。
照片可能是手机直接拍摄的竖图，请留意透圈、字小的地方。`;
  return [
    plain[0],
    {
      role: 'user',
      content: [
        { type: 'text', text: userText },
        ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
      ],
    },
  ];
}

export function parseDiagnosisResponse(text) {
  let s = String(text ?? '').trim();
  if (s.startsWith('```')) {
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  }
  try {
    return JSON.parse(s);
  } catch {
    const start = s.indexOf('{');
    const end = s.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(s.slice(start, end + 1));
      } catch { /* fall through */ }
    }
  }
  throw new Error('AI 返回的 JSON 无法解析，请重试或换一个模型。');
}

function parseDateParts(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function dateLabel(date) {
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function shortTestLabel(date) {
  return `${date.getMonth() + 1}/${date.getDate()} 周测`;
}

/**
 * Replace the live cycle with an AI diagnosis while keeping the shape used by
 * the four views. The input state is not mutated.
 */
export function applyDiagnosis(state, diagnosis, meta, keywordPack, now) {
  if (!diagnosis || typeof diagnosis !== 'object') throw new Error('AI 返回为空');
  if (!Array.isArray(diagnosis.reviewPoints) || diagnosis.reviewPoints.length === 0) {
    throw new Error('AI 没有给出可用的复习要点');
  }
  if (!Array.isArray(diagnosis.tasks) || diagnosis.tasks.length === 0) {
    throw new Error('AI 没有给出可用的提分动作');
  }

  const oldState = state || {};
  const oldScores = oldState.cycle?.scores || [];
  const date = parseDateParts(meta?.testDate);
  const nextDate = date ? new Date(date.getFullYear(), date.getMonth(), date.getDate() + 7) : null;
  const cycleId = `ai-${now}`;

  const reviewPoints = diagnosis.reviewPoints.slice(0, 3).map((p, i) => {
    const subject = normalizeSubject(p.subject, p.tag);
    return {
      id: `rp-ai-${cycleId}-${i}`,
      subject,
      title: String(p.title || `复习要点 ${i + 1}`),
      goal: String(p.goal || '下一次同型题不再漏点。'),
      tag: String(p.tag || `${subjectLabel(subject)} · 复习要点`),
    };
  });

  let mainUsed = false;
  const tasks = diagnosis.tasks.slice(0, 6).map((t, i) => {
    const subject = normalizeSubject(t.subject, t.title);
    const wantedMain = t.tier === 'main';
    const tier = wantedMain && !mainUsed ? 'main' : 'side';
    if (tier === 'main') mainUsed = true;
    let pointIndex = Number.isInteger(t.pointIndex) ? t.pointIndex : -1;
    if (pointIndex < 0 || pointIndex >= reviewPoints.length) {
      pointIndex = reviewPoints.findIndex((p) => p.subject === subject);
      if (pointIndex < 0) pointIndex = -1;
    }
    const minutesRaw = Number(t.minutes);
    const rewardRaw = Number(t.reward);
    return {
      id: `t-ai-${cycleId}-${i}`,
      priority: i + 1,
      tier,
      pointId: pointIndex >= 0 ? reviewPoints[pointIndex].id : null,
      subject,
      subjectLabel: subjectLabel(subject),
      title: String(t.title || '完成一项小练习'),
      detail: String(t.detail || '按老师讲评补全，再对照采分点。'),
      why: String(t.why || '来自本次周测的失分点'),
      minutes: Number.isFinite(minutesRaw) ? Math.max(5, Math.min(30, Math.round(minutesRaw))) : 15,
      reward: Number.isFinite(rewardRaw) && rewardRaw > 0
        ? Math.max(1, Math.min(20, Math.round(rewardRaw)))
        : (tier === 'main' ? 10 : 8),
      done: false,
    };
  });
  if (!mainUsed) tasks[0] = { ...tasks[0], tier: 'main' };

  const cards = (Array.isArray(diagnosis.cards) ? diagnosis.cards : [])
    .filter((c) => c && c.front && c.back)
    .slice(0, 5)
    .map((c, i) => {
      const subject = normalizeSubject(c.subject, c.tag);
      return {
        id: `ai-card-${cycleId}-${i}`,
        kind: 'memory',
        subject,
        subjectLabel: subjectLabel(subject),
        tag: String(c.tag || `${subjectLabel(subject)} · 周测错题`),
        title: String(c.title || c.tag || '周测记忆卡'),
        front: String(c.front),
        back: String(c.back),
        explanation: String(c.explanation || ''),
        sourceLabel: '本次周测 · AI 生成',
        sourceUrl: '',
      };
    });

  const oldScoresById = Object.fromEntries(oldScores.map((s) => [s.id, s]));
  const scoreDelta = (id, value) => {
    const v = Number(value);
    const prev = Number(oldScoresById[id]?.score);
    return Number.isFinite(v) && Number.isFinite(prev) ? v - prev : 0;
  };
  const politicsScore = Number(meta?.politicsScore) || 0;
  const politicsFull = Number(meta?.politicsFull) || 50;
  const chineseScore = Number(meta?.chineseScore) || 0;
  const chineseFull = Number(meta?.chineseFull) || 120;

  const rawOpp = diagnosis.opportunity || {};
  const oppSubject = normalizeSubject(rawOpp.subject, rawOpp.title);
  const lostRaw = Number(rawOpp.lost);
  const opportunity = {
    id: `opp-ai-${cycleId}`,
    label: '最大提升机会',
    subject: oppSubject,
    subjectLabel: subjectLabel(oppSubject),
    kicker: '本周只攻这一个',
    title: String(rawOpp.title || '把最可惜的那几分捡回来'),
    why: String(rawOpp.why || '这是本次周测里最值得先补的一个失分点。'),
    evidence: String(rawOpp.evidence || '待确认'),
    lost: Number.isFinite(lostRaw) ? Math.max(0, Math.round(lostRaw)) : 0,
    frequency: String(rawOpp.frequency || '本次周测'),
    potential: String(rawOpp.potential || '先把这一处补上'),
    pointId: reviewPoints[0].id,
    cta: '去练这题',
  };

  const wins = (Array.isArray(diagnosis.wins) ? diagnosis.wins : [])
    .map((w) => typeof w === 'string'
      ? { label: w, detail: '' }
      : { label: String(w?.label || w?.title || ''), detail: String(w?.detail || '') })
    .filter((w) => w.label)
    .slice(0, 3);

  const weekLabel = String(meta?.testName || '').replace(/\s*周测\s*$/g, '').trim() || '本周周测';
  const cycle = {
    id: cycleId,
    weekLabel,
    testName: date ? shortTestLabel(date) : String(meta?.testName || '周测'),
    testDateLabel: date ? dateLabel(date) : String(meta?.testDate || '待确认'),
    nextTestLabel: nextDate ? dateLabel(nextDate) : '下次周测',
    stateLabel: '训练中',
    headline: String(diagnosis.headline || '这次，看到你的进步。'),
    praise: String(diagnosis.praise || '先给自己点个赞。把下面的一个点练会，下一次会更好。'),
    streakWeeks: Number(oldState.cycle?.streakWeeks) || 1,
    scores: [
      { id: 'politics', name: '道法', short: '道', score: politicsScore, full: politicsFull, delta: scoreDelta('politics', politicsScore), note: '开卷 · 50 分钟', tone: 'orange' },
      { id: 'chinese', name: '语文', short: '语', score: chineseScore, full: chineseFull, delta: scoreDelta('chinese', chineseScore), note: '120 分钟', tone: 'blue' },
    ],
    opportunity,
    wins,
    reviewPoints,
  };

  const incoming = {
    ...oldState,
    version: oldState.version || 1,
    cycle,
    tasks,
    cards,
    reviews: {},
    focusSessions: [],
    focusTaskId: tasks[0]?.id || null,
    cycleGeneratedAt: now,
  };
  return mergeStudyPack(oldState, incoming, keywordPack);
}
