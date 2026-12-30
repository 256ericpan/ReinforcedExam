#include "shifen_ui.h"

#include <algorithm>
#include <string>
#include <vector>

#include "cjk_font.h"

namespace {

constexpr int kScreenW = 480;
constexpr int kScreenH = 800;
constexpr int kMargin = 16;
constexpr int kContentW = kScreenW - 2 * kMargin;  // 448
constexpr int kContentBottom = 722;
constexpr int kTabTop = 730;
constexpr int kTabY = 731;
constexpr int kTabH = 68;
constexpr int kTabW = 120;
constexpr int kActionY = 642;
constexpr int kActionH = 60;

const CjkFont &f16()
{
    return cjk_font_16();
}

const CjkFont &f24()
{
    return cjk_font_24();
}

int safe_page(int page, int pages)
{
    if (pages < 1) {
        pages = 1;
    }
    if (page < 0) {
        return 0;
    }
    if (page >= pages) {
        return pages - 1;
    }
    return page;
}

std::string subject_label(const std::string &subject)
{
    if (subject == "chinese") {
        return "语文";
    }
    if (subject == "politics") {
        return "道法";
    }
    if (subject.empty()) {
        return "综合";
    }
    return subject;
}

std::string rating_label(const std::string &rating)
{
    if (rating == "good") {
        return "记住了";
    }
    if (rating == "hard") {
        return "有点模糊";
    }
    if (rating == "again") {
        return "忘了";
    }
    return rating.empty() ? "已记录" : rating;
}

std::string relative_time(int64_t now_ms, int64_t then_ms)
{
    int64_t delta = now_ms - then_ms;
    if (delta < 0) {
        delta = 0;
    }
    if (delta < 60000) {
        return "刚刚";
    }
    if (delta < 3600000) {
        return std::to_string(delta / 60000) + " 分钟前";
    }
    if (delta < 86400000LL) {
        return std::to_string(delta / 3600000) + " 小时前";
    }
    return std::to_string(delta / 86400000LL) + " 天前";
}

enum class ButtonStyle {
    Primary,
    Secondary,
    Dark,
    Light,
    Disabled,
};

void add_button(Canvas &canvas, int x, int y, int w, int h, UiAction action,
                int arg, const std::string &label, ButtonStyle style,
                std::vector<Hotzone> &hotzones)
{
    GrayLevel background = GrayLevel::White;
    GrayLevel foreground = GrayLevel::Black;
    GrayLevel border = GrayLevel::Black;
    switch (style) {
    case ButtonStyle::Primary:
        background = GrayLevel::Black;
        foreground = GrayLevel::White;
        break;
    case ButtonStyle::Dark:
        background = GrayLevel::DarkGray;
        foreground = GrayLevel::White;
        break;
    case ButtonStyle::Light:
        background = GrayLevel::LightGray;
        foreground = GrayLevel::Black;
        break;
    case ButtonStyle::Disabled:
        background = GrayLevel::White;
        foreground = GrayLevel::DarkGray;
        border = GrayLevel::DarkGray;
        break;
    case ButtonStyle::Secondary:
    default:
        break;
    }
    canvas.fill_rect(x, y, w, h, background);
    canvas.draw_rect(x, y, w, h, border);
    canvas.draw_rect(x + 1, y + 1, w - 2, h - 2, border);
    draw_text_centered_box(canvas, x, y, w, h, f24(), foreground, label);
    if (action != UiAction::None) {
        hotzones.push_back(Hotzone{x, y, w, h, action, arg});
    }
}

void draw_pager(Canvas &canvas, int page, int pages, UiAction previous,
                UiAction next, std::vector<Hotzone> &hotzones)
{
    if (pages <= 1) {
        return;
    }
    const bool has_previous = page > 0;
    const bool has_next = page + 1 < pages;
    add_button(canvas, kMargin, kActionY, 132, 56,
               has_previous ? previous : UiAction::None, 0, "上一页",
               has_previous ? ButtonStyle::Secondary : ButtonStyle::Disabled,
               hotzones);
    add_button(canvas, kScreenW - kMargin - 132, kActionY, 132, 56,
               has_next ? next : UiAction::None, 0,
               "下一页",
               has_next ? ButtonStyle::Secondary : ButtonStyle::Disabled,
               hotzones);
    const std::string indicator = "第 " + std::to_string(page + 1) + " / " +
                                  std::to_string(pages) + " 页";
    draw_text_centered(canvas, 152, kActionY + 16, 176, f16(), GrayLevel::DarkGray,
                       indicator, 176);
}

void draw_empty_block(Canvas &canvas, int title_y, const std::string &title,
                      const std::vector<std::string> &lines, int lines_y)
{
    draw_text_centered(canvas, kMargin, title_y, kContentW, f24(), GrayLevel::Black,
                       title, kContentW);
    int y = lines_y;
    for (const std::string &line : lines) {
        draw_text_centered(canvas, kMargin, y, kContentW, f16(), GrayLevel::DarkGray, line,
                           kContentW);
        y += 28;
    }
}

void draw_top_bar(Canvas &canvas, const UiView &view)
{
    canvas.fill_rect(0, 0, kScreenW, 44, GrayLevel::Black);
    constexpr int kMaxBrandWidth = 250;
    int brand_width = text_width(f16(), "ReinforcedExam 强化考试智能体");
    if (brand_width > kMaxBrandWidth) brand_width = kMaxBrandWidth;
    draw_text_line(canvas, kMargin, 14, f16(), GrayLevel::White,
                   "ReinforcedExam 强化考试智能体", brand_width);

    std::string status;
    if (view.apWifi && view.apServer) {
        status = "热点已开";
        if (view.pendingEvents > 0) {
            status += " · 待回传 " + std::to_string(view.pendingEvents) + " 条";
        } else {
            status += view.hasPack ? " · 已同步" : " · 等待同步";
        }
    } else if (view.apWifi) {
        status = "热点已开 · 服务异常";
    } else {
        status = "热点未启动";
    }
    int width = text_width(f16(), status);
    const int status_max_width = kScreenW - 2 * kMargin - brand_width - 8;
    if (width > status_max_width) {
        width = status_max_width;
    }
    draw_text_line(canvas, kScreenW - kMargin - width, 14, f16(), GrayLevel::White, status,
                   width);
}

void draw_tabs(Canvas &canvas, const UiState &state,
               std::vector<Hotzone> &hotzones)
{
    static const char *const labels[kUiPageCount] = {"今日", "计划", "记忆确认",
                                                     "记录"};
    static const UiAction actions[kUiPageCount] = {
        UiAction::TabToday, UiAction::TabPlan, UiAction::TabReview,
        UiAction::TabRecords};
    canvas.fill_rect(0, kTabY, kScreenW, kTabH, GrayLevel::White);
    canvas.draw_line(0, kTabTop, kScreenW - 1, kTabTop, GrayLevel::Black);
    for (int i = 1; i < kUiPageCount; ++i) {
        canvas.draw_line(i * kTabW, kTabY, i * kTabW, kScreenH - 1,
                         GrayLevel::LightGray);
    }
    const int active = state.page >= 0 && state.page < kUiPageCount ? state.page : 0;
    canvas.fill_rect(active * kTabW, kTabY + 1, kTabW, kTabH - 1,
                     GrayLevel::Black);
    for (int i = 0; i < kUiPageCount; ++i) {
        draw_text_centered_box(canvas, i * kTabW, kTabY, kTabW, kTabH, f24(),
                               i == active ? GrayLevel::White : GrayLevel::Black,
                               labels[i]);
        hotzones.push_back(Hotzone{i * kTabW, kTabY, kTabW, kTabH, actions[i], 0});
    }
}

// --------------------------------------------------------------------- Today

void render_today(Canvas &canvas, const UiView &view)
{
    if (!view.hasPack || view.pack == nullptr) {
        draw_empty_block(canvas, 136, "还没有学习包",
                         {"在手机上周测本完成诊断后，",
                          "连接 Sticky 热点并点「与 Sticky 同步」。",
                          "热点名称和密码见「记录」页。"},
                         192);
        return;
    }
    const StudyPack &pack = *view.pack;
    const std::string &date = pack.exam.date;
    const int date_width = date.empty() ? 0 : text_width(f16(), date);
    int title_width = kContentW;
    if (date_width > 0 && date_width <= 180) {
        draw_text_line(canvas, kScreenW - kMargin - date_width, 55, f16(), GrayLevel::DarkGray,
                       date, date_width);
        title_width = kContentW - date_width - 12;
    }
    draw_text_line(canvas, kMargin, 48, f24(), GrayLevel::Black, pack.exam.title,
                   title_width);

    int divider_y = 84;
    if (!pack.exam.headline.empty()) {
        const TextMeasure m24 =
            measure_text_wrapped(f24(), pack.exam.headline, kContentW, 2);
        if (m24.lines <= 2 && !m24.truncated) {
            const WrappedText drawn = draw_text_wrapped(
                canvas, kMargin, 82, kContentW, f24(), GrayLevel::Black,
                pack.exam.headline, 2, 30);
            divider_y = 82 + drawn.height + 4;
        } else {
            const WrappedText drawn = draw_text_wrapped(
                canvas, kMargin, 82, kContentW, f16(), GrayLevel::Black,
                pack.exam.headline, 2, 22);
            divider_y = 82 + drawn.height + 4;
        }
    }
    canvas.draw_line(kMargin, divider_y, kScreenW - kMargin - 1, divider_y, GrayLevel::DarkGray);

    int y = divider_y + 8;
    draw_text_line(canvas, kMargin, y, f16(), GrayLevel::DarkGray,
                   "这周最值得补的地方", kContentW);
    y += 22;
    const std::string opportunity_title =
        pack.exam.opportunity.title.empty() ? "还没找到最值得补的地方"
                                            : pack.exam.opportunity.title;
    draw_text_line(canvas, kMargin, y, f24(), GrayLevel::Black,
                   opportunity_title, kContentW);
    y += 30;
    if (!pack.exam.opportunity.why.empty()) {
        const WrappedText drawn = draw_text_wrapped(
            canvas, kMargin, y, kContentW, f16(), GrayLevel::Black,
            pack.exam.opportunity.why, 2, 21);
        y += drawn.height;
    }
    y += 8;
    draw_text_line(canvas, kMargin, y, f16(), GrayLevel::DarkGray,
                   "今天先做这一件", kContentW);
    y += 22;
    const StudyTask *task = pack.activeTask();
    if (task != nullptr) {
        std::string minutes;
        int minutes_width = 0;
        if (task->minutes > 0) {
            minutes = "约 " + std::to_string(task->minutes) + " 分钟";
            minutes_width = text_width(f16(), minutes);
            if (minutes_width > 170) {
                minutes_width = 0;
            } else {
                draw_text_line(canvas, kScreenW - kMargin - minutes_width, y + 6, f16(),
                               GrayLevel::DarkGray, minutes, minutes_width);
            }
        }
        draw_text_line(canvas, kMargin, y, f24(), GrayLevel::Black, task->title,
                       kContentW - (minutes_width > 0 ? minutes_width + 16 : 0));
        y += 30;
        if (!task->detail.empty()) {
            draw_text_wrapped(canvas, kMargin, y, kContentW, f16(),
                              GrayLevel::Black, task->detail, 2, 21);
        }
    } else {
        draw_text_line(canvas, kMargin, y, f16(), GrayLevel::DarkGray,
                       "今天没有未完成的任务。休息一下，明天再说。", kContentW);
    }

    canvas.draw_line(kMargin, 666, kScreenW - kMargin - 1, 666, GrayLevel::DarkGray);
    const std::string stats =
        "待复习 " + std::to_string(view.due.size()) + " 题  ·  未完成任务 " +
        std::to_string(pack.pendingTaskCount()) + " 个";
    draw_text_line(canvas, kMargin, 674, f16(), GrayLevel::Black, stats,
                   kContentW);
}

// ---------------------------------------------------------------------- Plan

void render_plan(Canvas &canvas, const UiView &view, const UiState &state,
                 std::vector<Hotzone> &hotzones)
{
    if (!view.hasPack || view.pack == nullptr) {
        draw_empty_block(canvas, 136, "还没有训练计划",
                         {"在手机上周测本完成诊断后，",
                          "连接 Sticky 热点并点「与 Sticky 同步」。"},
                         192);
        return;
    }
    const StudyPack &pack = *view.pack;
    const int pages = ui_plan_pages(&pack);
    const int page = safe_page(state.planPage, pages);

    draw_text_line(canvas, kMargin, 48, f24(), GrayLevel::Black, "训练计划",
                   300);
    const std::string indicator =
        std::to_string(page + 1) + " / " + std::to_string(pages);
    const int indicator_width = text_width(f16(), indicator);
    draw_text_line(canvas, kScreenW - kMargin - indicator_width, 55, f16(),
                   GrayLevel::DarkGray, indicator, indicator_width);
    const std::string summary =
        "任务 " + std::to_string(pack.doneTaskCount()) + "/" +
        std::to_string(pack.tasks.size()) + " 已完成  ·  待办 " +
        std::to_string(pack.pendingTaskCount()) + " 项  ·  待确认 " +
        std::to_string(view.due.size()) + " 题";
    draw_text_line(canvas, kMargin, 80, f16(), GrayLevel::DarkGray, summary,
                   kContentW);

    if (pack.trainingPlan.empty()) {
        draw_empty_block(canvas, 168, "还没有训练计划",
                         {"这份学习包里没有训练安排。",
                          "可以在手机同步时生成训练计划。"},
                         224);
        return;
    }

    const int start = page * kUiPlanPerPage;
    for (int slot = 0; slot < kUiPlanPerPage; ++slot) {
        const int index = start + slot;
        if (index >= static_cast<int>(pack.trainingPlan.size())) {
            break;
        }
        const PlanDay &day = pack.trainingPlan[index];
        const int card_y = 104 + slot * 123;  // height 117, gap 6
        canvas.fill_rect(kMargin, card_y, kContentW, 117, GrayLevel::White);
        canvas.draw_rect(kMargin, card_y, kContentW, 117, GrayLevel::DarkGray);
        canvas.fill_rect(kMargin, card_y, 5, 117, GrayLevel::Black);
        const int text_x = 30;
        const int text_width_limit = kContentW - 24;
        std::string meta = "第 " + std::to_string(day.day) + " 天";
        if (day.minutes > 0) {
            meta += "  ·  " + std::to_string(day.minutes) + " 分钟";
        }
        draw_text_line(canvas, text_x, card_y + 5, f16(), GrayLevel::DarkGray,
                       meta, text_width_limit);
        draw_text_line(canvas, text_x, card_y + 24, f24(), GrayLevel::Black,
                       day.title, text_width_limit);
        if (!day.detail.empty()) {
            draw_text_wrapped(canvas, text_x, card_y + 56, text_width_limit,
                              f16(), GrayLevel::Black, day.detail, 2, 20);
        }
        const std::string check =
            day.check.empty() ? "按计划完成当天的练习" : day.check;
        draw_text_line(canvas, text_x, card_y + 96, f16(),
                       GrayLevel::DarkGray, "检查：" + check, text_width_limit);
    }
    draw_pager(canvas, page, pages, UiAction::PlanPrev, UiAction::PlanNext,
               hotzones);
}

// -------------------------------------------------------------------- Review

const StudyIssue *reviewed_issue(const UiView &view, const UiState &state)
{
    if (!view.hasPack || view.pack == nullptr || state.reviewIndex < 0 ||
        state.reviewIndex >= static_cast<int>(view.pack->issues.size())) {
        return nullptr;
    }
    return &view.pack->issues[state.reviewIndex];
}

void render_review_detail(Canvas &canvas, const UiView &view, const UiState &state,
                          const StudyIssue &issue, std::vector<Hotzone> &hotzones)
{
    int position = -1;
    for (size_t i = 0; i < view.due.size(); ++i) {
        if (view.due[i] == state.reviewIndex) {
            position = static_cast<int>(i);
            break;
        }
    }
    std::string meta = "记忆确认";
    if (position >= 0) {
        meta += " · 第 " + std::to_string(position + 1) + " / " +
                std::to_string(view.due.size()) + " 题";
    }
    draw_text_line(canvas, kMargin, 50, f16(), GrayLevel::DarkGray, meta, kContentW);
    std::string right = subject_label(issue.subject);
    if (issue.stage > 0) {
        right += " · 第 " + std::to_string(issue.stage) + " 阶段";
    }
    const int right_width = text_width(f16(), right);
    if (right_width <= 196) {
        draw_text_line(canvas, kScreenW - kMargin - right_width, 50, f16(),
                       GrayLevel::DarkGray, right, right_width);
    }
    draw_text_line(canvas, kMargin, 74, f24(), GrayLevel::Black, issue.title,
                   kContentW);
    canvas.draw_line(kMargin, 110, kScreenW - kMargin - 1, 110, GrayLevel::DarkGray);

    if (state.reviewView == 1) {
        draw_text_line(canvas, kMargin, 116, f16(), GrayLevel::DarkGray,
                       "先看题，再想答案", kContentW);
        const std::string question =
            issue.checkQuestion.empty() ? "（没有题目内容，可直接看答案）"
                                        : issue.checkQuestion;
        const TextMeasure measure =
            measure_text_wrapped(f24(), question, kContentW, 6);
        if (measure.lines <= 6 && !measure.truncated) {
            draw_text_wrapped(canvas, kMargin, 142, kContentW, f24(),
                              GrayLevel::Black, question, 6, 32);
        } else {
            draw_text_wrapped(canvas, kMargin, 142, kContentW, f16(),
                              GrayLevel::Black, question, 8, 24);
        }
        add_button(canvas, kMargin, kActionY, 132, kActionH, UiAction::ReviewBack, 0,
                   "返回列表", ButtonStyle::Secondary, hotzones);
        add_button(canvas, kMargin + 140, kActionY, kContentW - 140, kActionH,
                   UiAction::ReviewShowAnswer, 0,
                   "显示答案", ButtonStyle::Primary, hotzones);
        return;
    }

    draw_text_line(canvas, kMargin, 114, f16(), GrayLevel::DarkGray, "题目",
                   kContentW);
    const std::string question =
        issue.checkQuestion.empty() ? "（无题目内容）" : issue.checkQuestion;
    draw_text_wrapped(canvas, kMargin, 133, kContentW, f16(), GrayLevel::Black,
                      question, 2, 20);
    draw_text_line(canvas, kMargin, 177, f16(), GrayLevel::DarkGray, "参考答案",
                   kContentW);
    const std::string answer =
        issue.checkAnswer.empty() ? "（没有参考答案）" : issue.checkAnswer;
    const int answer_y = 198;
    const int answer_limit_y = 624;
    int answer_bottom = answer_y;
    const TextMeasure measure =
        measure_text_wrapped(f24(), answer, kContentW, 3);
    if (measure.lines <= 3 && !measure.truncated) {
        const WrappedText drawn = draw_text_wrapped(
            canvas, kMargin, answer_y, kContentW, f24(), GrayLevel::Black,
            answer, 3, 31);
        answer_bottom = answer_y + drawn.height;
    } else {
        const int max_lines = std::max(1, (answer_limit_y - answer_y) / 20);
        const WrappedText drawn = draw_text_wrapped(
            canvas, kMargin, answer_y, kContentW, f16(), GrayLevel::Black,
            answer, max_lines, 20);
        answer_bottom = answer_y + drawn.height;
    }
    if (!issue.advice.empty()) {
        const int advice_y = answer_bottom + 4;
        const int available = (answer_limit_y - advice_y) / 21;
        if (available > 0) {
            const int max_lines = std::min(available, 3);
            draw_text_wrapped(canvas, kMargin, advice_y, kContentW, f16(),
                              GrayLevel::DarkGray, "提示：" + issue.advice,
                              max_lines, 21);
        }
    }

    add_button(canvas, kMargin, kActionY, 144, 62, UiAction::RateGood, 0, "记住了",
               ButtonStyle::Primary, hotzones);
    add_button(canvas, kMargin + 152, kActionY, 144, 62, UiAction::RateHard, 0, "有点模糊",
               ButtonStyle::Dark, hotzones);
    add_button(canvas, kMargin + 304, kActionY, 144, 62, UiAction::RateAgain, 0, "忘了",
               ButtonStyle::Light, hotzones);
}

void render_review(Canvas &canvas, const UiView &view, const UiState &state,
                   std::vector<Hotzone> &hotzones)
{
    if (!view.hasPack || view.pack == nullptr) {
        draw_empty_block(canvas, 136, "还没有待确认的记忆",
                         {"请先从手机同步学习包。",
                          "连接 Sticky 热点后，在周测本点「与 Sticky 同步」。"},
                         192);
        return;
    }
    const StudyPack &pack = *view.pack;
    if (state.reviewView != 0) {
        const StudyIssue *issue = reviewed_issue(view, state);
        if (issue != nullptr) {
            render_review_detail(canvas, view, state, *issue, hotzones);
            return;
        }
    }

    const std::string left =
        "待确认 " + std::to_string(view.due.size()) + " 题  ·  本轮已确认 " +
        std::to_string(view.confirmed) + " 题";
    draw_text_line(canvas, kMargin, 50, f16(), GrayLevel::Black, left, kContentW);
    if (!state.toast.empty()) {
        const int toast_width = text_width(f16(), state.toast);
        if (toast_width <= 160) {
            draw_text_line(canvas, kScreenW - kMargin - toast_width, 50, f16(),
                           GrayLevel::Black, state.toast, toast_width);
        }
    }

    if (view.due.empty()) {
        std::vector<std::string> lines;
        if (view.confirmed > 0) {
            lines.push_back("本轮已确认 " + std::to_string(view.confirmed) +
                            " 题");
        } else {
            lines.push_back("这份学习包里没有待确认的题目。");
        }
        lines.push_back("手机同步后会带来下一轮内容。");
        if (!state.toast.empty()) {
            lines.push_back(state.toast);
        }
        draw_empty_block(canvas, 148, "现在没有待确认的记忆", lines, 204);
        return;
    }

    const int pages = ui_review_pages(view.due.size());
    const int page = safe_page(state.reviewPage, pages);
    const int start = page * kUiReviewPerPage;
    for (int slot = 0; slot < kUiReviewPerPage; ++slot) {
        const int index = start + slot;
        if (index >= static_cast<int>(view.due.size())) {
            break;
        }
        const int issue_index = view.due[index];
        if (issue_index < 0 ||
            issue_index >= static_cast<int>(pack.issues.size())) {
            continue;
        }
        const StudyIssue &issue = pack.issues[issue_index];
        const int row_y = 80 + slot * 66;  // height 62, gap 4
        canvas.fill_rect(kMargin, row_y, kContentW, 62, GrayLevel::White);
        canvas.draw_rect(kMargin, row_y, kContentW, 62, GrayLevel::DarkGray);
        draw_text_line(canvas, 28, row_y + 4, f24(), GrayLevel::Black,
                       issue.title, kContentW - 24);
        std::string meta = subject_label(issue.subject);
        if (issue.stage > 0) {
            meta += " · 第 " + std::to_string(issue.stage) + " 阶段";
        }
        meta += " · 点按开始确认";
        draw_text_line(canvas, 28, row_y + 37, f16(), GrayLevel::DarkGray, meta,
                       kContentW - 24);
        hotzones.push_back(Hotzone{kMargin, row_y, kContentW, 62,
                                   UiAction::IssueOpen, issue_index});
    }
    draw_pager(canvas, page, pages, UiAction::ReviewPrev, UiAction::ReviewNext,
               hotzones);
}

// ------------------------------------------------------------------- Records

void render_records(Canvas &canvas, const UiView &view)
{
    draw_text_line(canvas, kMargin, 48, f24(), GrayLevel::Black, "记录", 200);
    const std::string pending =
        "待回传 " + std::to_string(view.pendingEvents) + " 条";
    int pending_width = text_width(f24(), pending);
    if (pending_width > 180) {
        pending_width = 180;
    }
    draw_text_line(canvas, kScreenW - kMargin - pending_width, 48, f24(), GrayLevel::Black,
                   pending, pending_width);

    const std::string pack_line =
        view.hasPack && view.pack != nullptr
            ? "学习包：" + view.pack->packId
            : "学习包：尚未同步";
    const std::string sync_line =
        view.lastSyncAt > 0 ? "上次同步 " + relative_time(view.nowMs, view.lastSyncAt)
                            : "上次同步 —";
    int sync_width = text_width(f16(), sync_line);
    if (sync_width > 170) {
        sync_width = 170;
    }
    draw_text_line(canvas, kMargin, 82, f16(), GrayLevel::DarkGray, pack_line,
                   std::max(60, kContentW - sync_width - 10));
    draw_text_line(canvas, kScreenW - kMargin - sync_width, 82, f16(), GrayLevel::DarkGray,
                   sync_line, sync_width);

    draw_text_line(canvas, kMargin, 108, f16(), GrayLevel::DarkGray, "最近确认",
                   kContentW);
    if (view.recent.empty()) {
        draw_text_line(canvas, kMargin, 138, f16(), GrayLevel::DarkGray,
                       "还没有确认记录。在「记忆确认」里完成一题后会出现在这里。",
                       kContentW);
    } else {
        int y = 132;
        const int max_rows = 4;
        for (int i = 0; i < static_cast<int>(view.recent.size()) && i < max_rows;
             ++i) {
            const RecentConfirmation &entry = view.recent[i];
            const std::string rating = rating_label(entry.rating);
            int rating_width = text_width(f16(), rating);
            if (rating_width > 100) {
                rating_width = 100;
            }
            draw_text_line(canvas, kMargin, y, f16(), GrayLevel::Black,
                           entry.title, kContentW - rating_width - 14);
            draw_text_line(canvas, kScreenW - kMargin - rating_width, y, f16(),
                           GrayLevel::Black, rating, rating_width);
            const std::string meta = relative_time(view.nowMs, entry.deviceAt) +
                                     "  ·  第 " +
                                     std::to_string(entry.seq) + " 条";
            draw_text_line(canvas, kMargin, y + 17, f16(),
                           GrayLevel::DarkGray, meta, kContentW);
            y += 34;
        }
    }

    // Connect info box (fixed bottom area).
    const int box_y = 492;
    const int box_h = 216;
    canvas.fill_rect(kMargin, box_y, kContentW, box_h, GrayLevel::White);
    canvas.draw_rect(kMargin, box_y, kContentW, box_h, GrayLevel::Black);
    canvas.draw_rect(kMargin + 1, box_y + 1, kContentW - 2, box_h - 2,
                     GrayLevel::Black);
    const int inner_x = kMargin + 12;
    const int inner_w = kContentW - 24;
    draw_text_line(canvas, inner_x, box_y + 8, f16(), GrayLevel::DarkGray,
                   "手机同步", inner_w);
    if (view.apWifi && view.apServer) {
        draw_text_line(canvas, inner_x, box_y + 32, f24(), GrayLevel::Black,
                       "热点  " + view.apSsid, inner_w);
        draw_text_line(canvas, inner_x, box_y + 66, f24(), GrayLevel::Black,
                       "密码  " + view.apPassword, inner_w);
        draw_text_line(canvas, inner_x, box_y + 102, f16(), GrayLevel::Black,
                       "地址  http://192.168.4.1", inner_w);
        draw_text_wrapped(canvas, inner_x, box_y + 132, inner_w, f16(), GrayLevel::DarkGray,
                          "连上热点后，在手机周测本「终端」页点「与 Sticky 同步」", 3, 22);
    } else {
        const std::string reason =
            view.apError.empty() ? "热点尚未启动，请重启后再试。"
                                 : "热点 " + view.apSsid + " 未启动：" + view.apError;
        draw_text_wrapped(canvas, inner_x, box_y + 32, inner_w, f16(), GrayLevel::Black,
                          reason, 2, 21);
        draw_text_wrapped(canvas, inner_x, box_y + 86, inner_w, f16(), GrayLevel::DarkGray,
                       "离线学习与记忆确认不受影响；联网请重启设备后再试。",
                       3, 21);
        if (!view.apPassword.empty()) {
            draw_text_line(canvas, inner_x, box_y + 156, f16(),
                           GrayLevel::DarkGray,
                           "预设密码  " + view.apPassword, inner_w);
        }
    }
}

// Errors replace the right-hand status area of the black top bar, so they
// never cover pager/rating buttons: an error after a failed rating must leave
// the three rating buttons visible and tappable for a retry.
void draw_error_in_top_bar(Canvas &canvas, const std::string &error)
{
    if (error.empty()) {
        return;
    }
    canvas.fill_rect(124, 0, kScreenW - 124, 44, GrayLevel::Black);
    draw_text_line(canvas, 132, 14, f16(), GrayLevel::White, "注意：" + error,
                   kScreenW - 140);
}

}  // namespace

int ui_plan_pages(const StudyPack *pack)
{
    if (pack == nullptr) {
        return 1;
    }
    const int count = static_cast<int>(pack->trainingPlan.size());
    if (count <= 0) {
        return 1;
    }
    return (count + kUiPlanPerPage - 1) / kUiPlanPerPage;
}

int ui_review_pages(size_t due_count)
{
    if (due_count == 0) {
        return 1;
    }
    return static_cast<int>((due_count + kUiReviewPerPage - 1) / kUiReviewPerPage);
}

void ui_render(Canvas &canvas, const UiView &view, const UiState &state,
               std::vector<Hotzone> &hotzones)
{
    hotzones.clear();
    canvas.clear(GrayLevel::White);
    draw_top_bar(canvas, view);
    switch (state.page) {
    case 0:
        render_today(canvas, view);
        break;
    case 1:
        render_plan(canvas, view, state, hotzones);
        break;
    case 2:
        render_review(canvas, view, state, hotzones);
        break;
    case 3:
    default:
        render_records(canvas, view);
        break;
    }
    const std::string error =
        !state.error.empty() ? state.error : view.storageError;
    draw_error_in_top_bar(canvas, error);
    draw_tabs(canvas, state, hotzones);
}

void ui_render_sleep(Canvas &canvas)
{
    canvas.clear(GrayLevel::White);
    canvas.fill_rect(0, 0, kScreenW, 44, GrayLevel::Black);
    draw_text_line(canvas, kMargin, 14, f16(), GrayLevel::White,
                   "ReinforcedExam 强化考试智能体", kContentW);

    canvas.draw_line(kMargin, 184, kScreenW - kMargin - 1, 184, GrayLevel::DarkGray);
    draw_text_centered(canvas, kMargin, 226, kContentW, f24(), GrayLevel::Black,
                       "先歇一会儿吧", kContentW);
    draw_text_centered(canvas, kMargin, 294, kContentW, f24(), GrayLevel::Black,
                       "准备好了，按 AI 键回来", kContentW);
    draw_text_centered(canvas, kMargin, 356, kContentW, f16(), GrayLevel::DarkGray,
                       "电池供电时，无操作 2 分钟自动休眠", kContentW);
    draw_text_centered(canvas, kMargin, 392, kContentW, f16(), GrayLevel::DarkGray,
                       "学习包与记忆确认已保存在设备里", kContentW);
    canvas.draw_line(kMargin, 470, kScreenW - kMargin - 1, 470, GrayLevel::DarkGray);
    draw_text_centered(canvas, kMargin, 502, kContentW, f16(), GrayLevel::DarkGray,
                       "长按 AI 键约 2 秒可手动休眠", kContentW);
    draw_text_centered(canvas, kMargin, 540, kContentW, f16(), GrayLevel::DarkGray,
                       "重新开机后，手机可以再次同步", kContentW);
}
