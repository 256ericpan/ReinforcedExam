/* HTML templates. All dynamic text goes through esc(); data is local and
 * trusted, but escaping keeps this safe if the data source changes later. */

import {
  getLevel,
  getGrowth,
  getPointStatuses,
  countClosedPoints,
  sortTasks,
  isDue,
  formatClock,
  getFocusStats,
} from './core.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

function safeUrl(url) {
  const s = String(url ?? '');
  return /^https?:\/\//i.test(s) ? esc(s) : '';
}

function pct(n) {
  return `${Math.max(0, Math.min(100, Math.round(n)))}%`;
}

function screenHead(eyebrow, title, sub) {
  return `
    <header class="screen-head">
      <p class="eyebrow">${esc(eyebrow)}</p>
      <h1 id="screen-title">${esc(title)}</h1>
      <p class="screen-sub">${esc(sub)}</p>
    </header>`;
}

export function renderXp(state) {
  const growth = getGrowth(state);
  const level = getLevel(growth);
  return `<span class="xp-level">Lv.${level.level}</span>
    <span class="xp-value">${growth}<small> 成长值</small></span>`;
}

export function renderCurrent(state) {
  const { cycle } = state;
  const opportunity = cycle.opportunity;
  const points = getPointStatuses(state);
  const closed = countClosedPoints(state);
  const total = points.length;
  const opportunityClosed = points.find((p) => p.id === opportunity.pointId)?.closed;
  const hearts = Array.from({ length: total }, (_, i) =>
    `<span class="hero-heart${i < closed ? ' is-filled' : ''}" aria-hidden="true">♥</span>`).join('');

  const scores = cycle.scores.map((s) => {
    const delta = s.delta
      ? `<span class="score-delta">${s.delta > 0 ? '↑' : '↓'} ${Math.abs(s.delta)}</span>`
      : '';
    return `
      <div class="score-item tone-${esc(s.tone)}">
        <div class="score-top"><span class="score-name">${esc(s.name)}</span>${delta}</div>
        <div class="score-value"><strong>${s.estimated ? '≈' : ''}${esc(s.score)}</strong><span>/ ${esc(s.full)}</span></div>
        <div class="score-bar" aria-hidden="true"><span style="width:${pct(s.score / s.full * 100)}"></span></div>
        <p class="score-note">${esc(s.note)}${s.estimated ? ' · AI 估分' : ''}</p>
      </div>`;
  }).join('');

  const wins = cycle.wins.map((w) => `
      <li class="win-chip">
        <span class="win-check" aria-hidden="true">✓</span>
        <span><strong>${esc(w.label)}</strong><small>${esc(w.detail)}</small></span>
      </li>`).join('');

  const pointRows = points.map((p, i) => {
    let stateText;
    if (p.closed) stateText = '<span class="point-state is-done"><span aria-hidden="true">✓</span> 已拿下</span>';
    else if (p.doneCount > 0) stateText = `<span class="point-state">${p.doneCount}/${p.total} 已动工</span>`;
    else stateText = '<span class="point-state">待开始</span>';
    return `
      <li class="point ${p.closed ? 'is-closed' : ''}">
        <span class="point-num" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>
        <div class="point-main">
          <span class="point-tag">${esc(p.tag)}</span>
          <h3>${esc(p.title)}</h3>
          <p>${esc(p.goal)}</p>
        </div>
        ${stateText}
      </li>`;
  }).join('');

  return `
    <section class="screen screen-current" aria-labelledby="screen-title" data-screen="current">
      <header class="screen-head">
        <div class="screen-head-row">
          <p class="eyebrow">${esc(cycle.weekLabel)} · 周测循环</p>
          ${cycle.isDemo ? '<span class="demo-chip">演示档案</span>' : ''}
        </div>
        <h1 id="screen-title">今日战报</h1>
        <p class="screen-sub">${esc(cycle.testDateLabel)} 周测 · 下次 ${esc(cycle.nextTestLabel)}</p>
      </header>

      <article class="hero-card" aria-labelledby="hero-title">
        <div class="hero-orb hero-orb-a" aria-hidden="true"></div>
        <div class="hero-orb hero-orb-b" aria-hidden="true"></div>
        <div class="hero-top">
          <span class="hero-kicker">${esc(cycle.testName)} · ${esc(cycle.stateLabel)}</span>
          <span class="hero-badge">+${esc(cycle.scores.reduce((n, s) => n + (s.delta || 0), 0))} 分</span>
        </div>
        <h2 id="hero-title">${esc(cycle.headline)}</h2>
        <p class="hero-copy">${esc(cycle.praise)}</p>
        <p class="hero-hearts" aria-label="已拿下 ${closed} / ${total} 个复习要点">
          <span class="hearts" aria-hidden="true">${hearts}</span>
          <span class="hearts-label" aria-hidden="true">本周闭环 ${closed} / ${total}</span>
        </p>
        <div class="score-row">${scores}</div>
        <p class="hero-foot"><span>已连续 ${esc(cycle.streakWeeks)} 周在进步</span><span>慢一点，也是在向前</span></p>
      </article>

      <article class="opportunity-card${opportunityClosed ? ' is-closed' : ''}" aria-labelledby="opp-title">
        <div class="opp-top">
          <span class="opp-label">${opportunityClosed ? '已拿下' : esc(opportunity.label)}</span>
          <span class="opp-lost">${opportunityClosed ? '✓' : `−${esc(opportunity.lost)} 分`}</span>
        </div>
        <p class="opp-kicker">${esc(opportunity.subjectLabel)} · ${esc(opportunity.kicker)}</p>
        <h2 id="opp-title">${esc(opportunity.title)}</h2>
        <p class="opp-why">${esc(opportunity.why)}</p>
        <div class="opp-metrics">
          <span>${esc(opportunity.evidence)}</span>
          <span>${esc(opportunity.frequency)}</span>
        </div>
        <div class="opp-foot">
          <span class="opp-potential">${esc(opportunity.potential)}</span>
          <button type="button" class="btn btn-ink" data-action="go-opportunity" data-point="${esc(opportunity.pointId)}">
            ${opportunityClosed ? '再练一轮' : esc(opportunity.cta)} <span aria-hidden="true">→</span>
          </button>
        </div>
      </article>

      <section class="progress-panel" aria-labelledby="points-title">
        <div class="section-head">
          <div>
            <p class="eyebrow eyebrow-tight">本周闭环</p>
            <h2 id="points-title">拿下 ${total} 个要点</h2>
          </div>
          <p class="big-fraction"><strong>${closed}</strong><span> / ${total}</span></p>
        </div>
        <ol class="point-list">${pointRows}</ol>
        <div class="progress-track" role="progressbar" aria-label="已闭环复习要点" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${closed}">
          <span style="width:${pct(total ? closed / total * 100 : 0)}"></span>
        </div>
      </section>

      <section class="wins-panel" aria-labelledby="wins-title">
        <div class="section-head">
          <div>
            <p class="eyebrow eyebrow-tight">卷面证据</p>
            <h2 id="wins-title">已经拿下的</h2>
          </div>
          <span class="section-meta">本周小小徽章</span>
        </div>
        <ul class="win-list">${wins}</ul>
      </section>

      <footer class="screen-foot">
        <span>状态只保存在这台设备上</span>
        <span class="foot-links">
          <a class="text-btn" href="./guide.html">使用说明</a>
          <button type="button" class="text-btn" data-action="open-reset">重置演示数据</button>
        </span>
      </footer>
    </section>`;
}

export function renderTasks(state, ui) {
  const tasks = sortTasks(state.tasks);
  const total = tasks.length;
  const done = tasks.filter((t) => t.done).length;
  const remainingMinutes = tasks.filter((t) => !t.done).reduce((n, t) => n + (t.minutes || 0), 0);
  const pctDone = total ? done / total * 100 : 0;

  const rows = tasks.map((t) => {
    const main = t.tier === 'main';
    const highlighted = ui.highlightPointId && ui.highlightPointId === t.pointId;
    return `
      <li class="task-card${main ? ' is-main' : ''}${t.done ? ' is-done' : ''}${highlighted ? ' is-highlight' : ''}" data-task-card="${esc(t.id)}">
        <button type="button" class="task-check" data-action="toggle-task" data-task="${esc(t.id)}"
          aria-pressed="${t.done}" aria-label="${t.done ? '标记为未完成' : '标记为已完成'}：${esc(t.title)}">
          <span aria-hidden="true">✓</span>
        </button>
        <div class="task-body">
          <div class="task-meta-row">
            <span class="tier-pill${main ? ' is-main' : ''}">${main ? '主线 · P1' : `支线 · P${esc(t.priority)}`}</span>
            <span class="subject-pill subject-${esc(t.subject)}">${esc(t.subjectLabel)}</span>
            ${t.done ? '<span class="done-pill">已拿下</span>' : ''}
          </div>
          <h2 class="task-title">${esc(t.title)}</h2>
          <p class="task-detail">${esc(t.detail)}</p>
          <p class="task-why"><span>依据</span>${esc(t.why)}</p>
          <div class="task-foot">
            <span class="task-meta">${esc(t.minutes)} 分钟</span>
            <span class="task-meta task-reward">+${esc(t.reward)} 成长值</span>
            <span class="task-actions">
              ${t.done ? '' : `<button type="button" class="btn btn-mini" data-action="start-focus" data-task="${esc(t.id)}">开始番茄</button>`}
              <button type="button" class="btn-quiet btn-tiny" data-action="go-practice" data-filter="${esc(t.subject)}">去练</button>
            </span>
          </div>
        </div>
      </li>`;
  }).join('');

  return `
    <section class="screen screen-tasks" aria-labelledby="screen-title" data-screen="tasks">
      ${screenHead('本周路线', '热血战令', '按优先级排好了。先做第一件，剩下的会自己变轻。')}

      <section class="task-summary" aria-label="本周任务进度">
        <div class="task-summary-top">
          <span class="task-summary-label">本周进度</span>
          <strong>${done}<span> / ${total}</span></strong>
        </div>
        <div class="progress-track" role="progressbar" aria-label="已完成任务" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}">
          <span style="width:${pct(pctDone)}"></span>
        </div>
        <p>${done === total ? '全部完成！去做一次周末复测，给这一轮结账。' : `还剩 ${total - done} 件 · 约 ${remainingMinutes} 分钟`}</p>
      </section>

      <ul class="task-list" aria-label="本周任务">${rows}</ul>
      <p class="list-footnote">没做完不扣分。今天没时间，明天它会排到最前面。</p>
    </section>`;
}

const PRACTICE_FILTERS = [
  ['all', '全部'],
  ['politics', '道法'],
  ['chinese', '语文'],
  ['current', '时政'],
];

function sourceLink(label, url, prefix = '来源：') {
  const href = safeUrl(url);
  const text = esc(label || '');
  if (href) {
    return `<a class="source-link" href="${href}" target="_blank" rel="noopener noreferrer">${prefix}${text} <span aria-hidden="true">↗</span></a>`;
  }
  return `<span class="source-plain">${prefix}${text}</span>`;
}

export function renderPractice(state, ui, pack, now) {
  const filter = ui.practiceFilter || 'all';
  const dueAll = state.cards.filter((c) => isDue(state.reviews[c.id], now));
  const match = (c) => filter === 'all' ||
    (filter === 'current' ? c.kind === 'current-affairs' : c.subject === filter);
  const due = dueAll.filter(match);
  const current = due[0];
  const revealed = current && ui.revealedCardId === current.id;
  const reviewedCount = Object.keys(state.reviews || {}).length;

  const filterButtons = PRACTICE_FILTERS.map(([value, label]) => `
      <button type="button" class="filter-chip" data-action="practice-filter" data-filter="${value}"
        aria-pressed="${filter === value}">${label}</button>`).join('');

  const words = pack?.keywords || [];
  const packBanner = pack ? `
      <section class="week-pack" aria-labelledby="week-pack-title">
        <div class="week-pack-top">
          <span class="pack-flag"><span aria-hidden="true">✦</span> 每周时政</span>
          <span class="pack-date">${esc(pack.publishedOn)} 更新</span>
        </div>
        <h2 id="week-pack-title">${esc(pack.label)}</h2>
        <p class="pack-terms">${words.map((k) => esc(k.term)).join(' · ')}</p>
        <p class="pack-foot"><span class="pack-count">${words.length} 张新卡</span> 已加入今日卡包</p>
      </section>` : `
      <section class="week-pack week-pack-empty">
        <h2>本周时政待更新</h2>
        <p>每周一发布新一期；发布后会自己走进你的应援特训。</p>
      </section>`;

  let cardArea;
  if (current) {
    const links = (current.links || []).map((l) => `<span class="link-chip">${esc(l)}</span>`).join('');
    const originLine = current.kind === 'current-affairs'
      ? `来自 ${esc(current.packLabel || '本周时政')} · 关键词：${esc(current.title)}`
      : esc(current.sourceLabel || '来自本周周测');
    const source = current.kind === 'current-affairs'
      ? sourceLink(current.sourceLabel, current.sourceUrl, '出处：')
      : sourceLink(current.sourceLabel, current.sourceUrl, '');
    cardArea = `
      <article class="flashcard${revealed ? ' is-revealed' : ''}" data-card-id="${esc(current.id)}" aria-labelledby="fc-question">
        <div class="fc-top">
          <span class="fc-tag">${esc(current.tag)}</span>
          <span class="fc-origin">${originLine}</span>
        </div>
        <h3 class="fc-question" id="fc-question">${esc(current.front)}</h3>
        <button type="button" class="fc-reveal" data-action="reveal-card" data-card="${esc(current.id)}"
          aria-expanded="${revealed}" aria-controls="fc-answer">
          ${revealed ? '收起答案' : '翻面看答案'}
        </button>
        <div class="fc-answer" id="fc-answer"${revealed ? '' : ' hidden'}>
          <p class="answer-label">参考答案</p>
          <p class="fc-back">${esc(current.back)}</p>
          ${current.explanation ? `<p class="fc-explain">${esc(current.explanation)}</p>` : ''}
          ${links ? `<div class="fc-links">${links}</div>` : ''}
          <div class="fc-source">${source}</div>
        </div>
        ${revealed ? `
          <div class="grade-row" role="group" aria-label="这张卡掌握得怎么样">
            <button type="button" class="grade grade-again" data-action="grade-card" data-grade="again" data-card="${esc(current.id)}">
              <strong>不会</strong><small>5 分钟后再来</small>
            </button>
            <button type="button" class="grade grade-hard" data-action="grade-card" data-grade="hard" data-card="${esc(current.id)}">
              <strong>还差把火</strong><small>明天再见</small>
            </button>
            <button type="button" class="grade grade-good" data-action="grade-card" data-grade="good" data-card="${esc(current.id)}">
              <strong>拿下了！</strong><small>按节奏复习</small>
            </button>
          </div>` : ''}
      </article>`;
  } else {
    const elsewhere = filter !== 'all' && dueAll.length > 0
      ? `<p>这个分类清空了，其他分类还有 ${dueAll.length} 张。</p>`
      : `<p>不会的、模糊的，明天会再来找你。今天可以去把热血战令做掉一件。</p>`;
    cardArea = `
      <div class="deck-empty">
        <span class="deck-empty-mark" aria-hidden="true">✓</span>
        <h3>今日卡包清空啦</h3>
        ${elsewhere}
        <button type="button" class="btn btn-soft" data-action="reset-demo-view">回到「全部」</button>
      </div>`;
  }

  const keywordBook = pack && words.length ? `
    <details class="keyword-book">
      <summary>
        <span>本周时政关键词速查</span>
        <span class="keyword-count">${words.length} 条 <span class="details-plus" aria-hidden="true">＋</span></span>
      </summary>
      <ol class="keyword-list">
        ${words.map((k) => `
          <li>
            <div class="keyword-head">
              <strong>${esc(k.term)}</strong>
              <span class="keyword-links">${(k.links || []).map((l) => esc(l)).join(' · ')}</span>
            </div>
            <p>${esc(k.summary)}</p>
            <p class="keyword-question">可能这样考：${esc(k.question)}</p>
            <div class="keyword-source">${sourceLink(k.source?.label || '', k.source?.url || '', '')}</div>
          </li>`).join('')}
      </ol>
      <p class="keyword-note">每周更新 · 本期发布于 ${esc(pack.publishedOn)}<br>内容来自公开报道，只作学习线索；具体以教材和老师讲评为准。</p>
    </details>` : '';

  return `
    <section class="screen screen-practice" aria-labelledby="screen-title" data-screen="practice">
      ${screenHead('口袋里的记忆', '应援特训', '3 分钟抽一轮。不会的卡，明天还会再来找你。')}

      ${packBanner}

      <div class="filter-row" role="group" aria-label="按科目筛选卡片">
        ${filterButtons}
        <span class="filter-meta">待复习 ${due.length} 张</span>
      </div>

      <div class="section-head deck-head">
        <div>
          <p class="eyebrow eyebrow-tight">今天抽 ${due.length} 张</p>
          <h2 id="deck-title">今日卡包</h2>
        </div>
        <span class="section-meta">已复习 ${reviewedCount} 次</span>
      </div>
      ${cardArea}

      ${keywordBook}
    </section>`;
}

export function renderFocus(state, timer) {
  const stats = getFocusStats(state, Date.now());
  const undone = sortTasks(state.tasks.filter((t) => !t.done));
  const selectedId = undone.some((t) => t.id === state.focusTaskId)
    ? state.focusTaskId
    : (undone[0]?.id || '');
  const selected = state.tasks.find((t) => t.id === selectedId) || null;
  const locked = timer.running || timer.remaining !== timer.duration;
  const progress = timer.duration > 0 ? 1 - timer.remaining / timer.duration : 1;
  const stateLabel = timer.running
    ? '专注中'
    : timer.remaining <= 0
      ? '完成'
      : timer.remaining < timer.duration
        ? '已暂停'
        : '准备好了吗';

  const options = undone.length
    ? undone.map((t) => `<option value="${esc(t.id)}"${t.id === selectedId ? ' selected' : ''}>${esc(t.subjectLabel)} · ${esc(t.title)}</option>`).join('')
    : '<option value="">自由专注（不绑定任务）</option>';

  const modes = timer.modes.map((m) => `
      <button type="button" class="mode-btn" data-action="timer-mode" data-seconds="${m.seconds}"
        aria-pressed="${timer.duration === m.seconds}" ${locked ? 'disabled' : ''}>${esc(m.label)}</button>`).join('');

  const tomatoes = Array.from({ length: Math.min(7, Math.max(0, stats.weekCount)) }, () => '🍅').join('');

  return `
    <section class="screen screen-focus" aria-labelledby="screen-title" data-screen="focus">
      ${screenHead('一次只做一件事', '燃烧专注', '把 25 分钟给一道题，不用想整周的事。')}

      <section class="focus-task-box" aria-labelledby="focus-task-label">
        <label id="focus-task-label" for="focus-task">这一轮，只做这一件事</label>
        <select id="focus-task" name="focus-task" ${locked ? 'disabled' : ''}>${options}</select>
        ${selected ? `
          <p class="focus-task-note">${esc(selected.detail)}</p>
          <p class="focus-task-meta">${esc(selected.minutes)} 分钟 · 完成 +${esc(selected.reward)} 成长值
            ${locked ? ' · 本轮进行中，暂不更换' : ''}</p>` : `
          <p class="focus-task-note">没有未完成任务也能专注。自由专注不会自动勾选待办。</p>`}
      </section>

      <section class="timer-card" aria-label="专注计时器">
        <div class="mode-row" role="group" aria-label="专注时长">${modes}</div>
        <div class="timer-ring" id="timer-ring" style="--progress:${Math.max(0, Math.min(1, progress)).toFixed(3)}">
          <div class="timer-face">
            <span class="timer-time" id="timer-time" role="timer" aria-live="off">${formatClock(timer.remaining)}</span>
            <span class="timer-state" id="timer-state">${stateLabel}</span>
          </div>
        </div>
        <p class="timer-sub">${timer.running ? '现在，只看着这一道题。铃响前别的都不重要。' : '铃响后确认你完成了什么。暂停和中断都不扣分。'}</p>
        <div class="timer-actions">
          <button type="button" class="btn btn-primary timer-main-btn" data-action="timer-toggle">
            ${timer.running ? '暂停一下' : timer.remaining < timer.duration && timer.remaining > 0 ? '继续专注' : '开始专注'}
          </button>
          <button type="button" class="btn btn-quiet" data-action="timer-reset">重置</button>
        </div>
      </section>

      <section aria-labelledby="focus-stats-title">
        <div class="section-head">
          <div>
            <p class="eyebrow eyebrow-tight">专注收获</p>
            <h2 id="focus-stats-title">一个个番茄，攒成底气</h2>
          </div>
        </div>
        <div class="stat-grid">
          <div class="stat-card"><strong>${stats.todayCount}</strong><span>今日番茄</span></div>
          <div class="stat-card"><strong>${stats.todayMinutes}</strong><span>今日分钟</span></div>
          <div class="stat-card"><strong>${stats.weekCount}</strong><span>本周番茄</span></div>
        </div>
        <div class="tomato-garden" aria-hidden="true">
          <span class="tomato-label">本周收获</span>
          <span class="tomato-line">${tomatoes || '第一颗番茄，等你来摘'}</span>
        </div>
      </section>
    </section>`;
}
