#include "study_pack.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>

#include "cJSON.h"

namespace {

// Display-oriented field limits. Generous compared with the phone's clipping
// (titles 60-80 chars, details 220 chars, answers 300 chars), so real packs
// are never altered while a hostile 96 KB string cannot stall the UI.
constexpr size_t kRetainShort = 256;
constexpr size_t kRetainMedium = 420;
constexpr size_t kRetainLong = 640;

std::string clamp_utf8(const char *text, size_t max_bytes)
{
    if (text == nullptr) {
        return std::string();
    }
    size_t length = std::strlen(text);
    if (length > max_bytes) {
        length = max_bytes;
        while (length > 0 &&
               (static_cast<unsigned char>(text[length]) & 0xC0U) == 0x80U) {
            --length;
        }
    }
    return std::string(text, length);
}

std::string text_field(const cJSON *object, const char *key,
                       size_t max_bytes = kRetainShort)
{
    if (!cJSON_IsObject(object)) {
        return std::string();
    }
    return clamp_utf8(cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(object, key)),
                      max_bytes);
}

bool is_blank_string(const cJSON *item)
{
    return !cJSON_IsString(item) || item->valuestring == nullptr ||
           item->valuestring[0] == '\0';
}

bool number_field(const cJSON *object, const char *key, double fallback,
                  double &out)
{
    const cJSON *item = cJSON_GetObjectItemCaseSensitive(object, key);
    if (item == nullptr || cJSON_IsNull(item)) {
        out = fallback;
        return true;
    }
    if (!cJSON_IsNumber(item) || !std::isfinite(item->valuedouble)) {
        return false;
    }
    out = item->valuedouble;
    return true;
}

bool bool_field(const cJSON *object, const char *key, bool fallback, bool &out)
{
    const cJSON *item = cJSON_GetObjectItemCaseSensitive(object, key);
    if (item == nullptr || cJSON_IsNull(item)) {
        out = fallback;
        return true;
    }
    if (!cJSON_IsBool(item)) {
        return false;
    }
    out = cJSON_IsTrue(item);
    return true;
}

std::string scalar_to_string(const cJSON *item, size_t max_bytes)
{
    if (cJSON_IsString(item)) {
        return clamp_utf8(item->valuestring, max_bytes);
    }
    if (cJSON_IsNumber(item)) {
        char buffer[64];
        std::snprintf(buffer, sizeof(buffer), "%.17g", item->valuedouble);
        return clamp_utf8(buffer, max_bytes);
    }
    return std::string();
}

bool validate_string_if_present(const cJSON *object, const char *key)
{
    const cJSON *item = cJSON_GetObjectItemCaseSensitive(object, key);
    return item == nullptr || cJSON_IsNull(item) || cJSON_IsString(item);
}

bool parse_scores(const cJSON *exam, ExamInfo &out, std::string &error)
{
    const cJSON *scores = cJSON_GetObjectItemCaseSensitive(exam, "scores");
    if (scores == nullptr || cJSON_IsNull(scores)) {
        return true;
    }
    if (!cJSON_IsArray(scores)) {
        error = "exam.scores must be an array";
        return false;
    }
    const int count = cJSON_GetArraySize(scores);
    if (count > static_cast<int>(kShifenMaxScores)) {
        error = "too many exam.scores entries";
        return false;
    }
    out.scores.clear();
    for (int i = 0; i < count; ++i) {
        const cJSON *entry = cJSON_GetArrayItem(scores, i);
        if (!cJSON_IsObject(entry)) {
            error = "exam.scores entries must be objects";
            return false;
        }
        ExamScore score;
        score.name = text_field(entry, "name", 64);
        double value = 0;
        if (!number_field(entry, "score", 0, value)) {
            error = "exam.scores[].score must be a number";
            return false;
        }
        score.score = value;
        if (!number_field(entry, "full", 0, value)) {
            error = "exam.scores[].full must be a number";
            return false;
        }
        score.full = value;
        if (!bool_field(entry, "estimated", false, score.estimated)) {
            error = "exam.scores[].estimated must be a boolean";
            return false;
        }
        out.scores.push_back(score);
    }
    return true;
}

bool parse_opportunity(const cJSON *exam, ExamInfo &out, std::string &error)
{
    const cJSON *item = cJSON_GetObjectItemCaseSensitive(exam, "opportunity");
    if (item == nullptr || cJSON_IsNull(item)) {
        return true;
    }
    if (!cJSON_IsObject(item)) {
        error = "exam.opportunity must be an object";
        return false;
    }
    if (!validate_string_if_present(item, "title") ||
        !validate_string_if_present(item, "why") ||
        !validate_string_if_present(item, "evidence") ||
        !validate_string_if_present(item, "potential")) {
        error = "exam.opportunity fields must be strings";
        return false;
    }
    out.opportunity.title = text_field(item, "title", kRetainShort);
    out.opportunity.why = text_field(item, "why", kRetainMedium);
    out.opportunity.evidence = text_field(item, "evidence", kRetainShort);
    out.opportunity.potential = text_field(item, "potential", kRetainShort);
    return true;
}

bool parse_exam(const cJSON *exam, ExamInfo &out, std::string &error)
{
    if (!cJSON_IsObject(exam)) {
        error = "exam must be an object";
        return false;
    }
    const cJSON *title = cJSON_GetObjectItemCaseSensitive(exam, "title");
    if (is_blank_string(title)) {
        error = "exam.title is required";
        return false;
    }
    for (const char *key : {"cycleId", "date", "headline", "praise"}) {
        if (!validate_string_if_present(exam, key)) {
            error = std::string("exam.") + key + " must be a string";
            return false;
        }
    }
    out.title = text_field(exam, "title", kRetainShort);
    out.cycleId = text_field(exam, "cycleId", 160);
    out.date = text_field(exam, "date", 64);
    out.headline = text_field(exam, "headline", kRetainMedium);
    out.praise = text_field(exam, "praise", kRetainLong);
    return parse_opportunity(exam, out, error) && parse_scores(exam, out, error);
}

bool parse_tasks(const cJSON *root, StudyPack &out, std::string &error)
{
    const cJSON *tasks = cJSON_GetObjectItemCaseSensitive(root, "tasks");
    if (tasks == nullptr || cJSON_IsNull(tasks)) {
        return true;
    }
    if (!cJSON_IsArray(tasks)) {
        error = "tasks must be an array";
        return false;
    }
    const int count = cJSON_GetArraySize(tasks);
    if (count > static_cast<int>(kShifenMaxTasks)) {
        error = "too many tasks (max 32)";
        return false;
    }
    for (int i = 0; i < count; ++i) {
        const cJSON *entry = cJSON_GetArrayItem(tasks, i);
        if (!cJSON_IsObject(entry)) {
            error = "tasks entries must be objects";
            return false;
        }
        StudyTask task;
        if (is_blank_string(cJSON_GetObjectItemCaseSensitive(entry, "id"))) {
            error = "tasks[" + std::to_string(i) + "].id is required";
            return false;
        }
        task.id = text_field(entry, "id", 96);
        task.title = text_field(entry, "title", kRetainShort);
        task.detail = text_field(entry, "detail", kRetainMedium);
        task.why = text_field(entry, "why", kRetainShort);
        double minutes = 0;
        if (!number_field(entry, "minutes", 0, minutes)) {
            error = "tasks[" + std::to_string(i) + "].minutes must be a number";
            return false;
        }
        task.minutes = static_cast<int>(std::lround(minutes));
        task.main = text_field(entry, "tier", 16) == "main";
        if (!bool_field(entry, "done", false, task.done)) {
            error = "tasks[" + std::to_string(i) + "].done must be a boolean";
            return false;
        }
        if (task.title.empty()) {
            task.title = "未命名任务";
        }
        out.tasks.push_back(task);
    }
    return true;
}

bool parse_training_plan(const cJSON *root, StudyPack &out, std::string &error)
{
    const cJSON *plan = cJSON_GetObjectItemCaseSensitive(root, "trainingPlan");
    if (plan == nullptr || cJSON_IsNull(plan)) {
        return true;
    }
    if (!cJSON_IsArray(plan)) {
        error = "trainingPlan must be an array";
        return false;
    }
    const int count = cJSON_GetArraySize(plan);
    if (count > static_cast<int>(kShifenMaxPlanDays)) {
        error = "too many trainingPlan entries (max 24)";
        return false;
    }
    for (int i = 0; i < count; ++i) {
        const cJSON *entry = cJSON_GetArrayItem(plan, i);
        if (!cJSON_IsObject(entry)) {
            error = "trainingPlan entries must be objects";
            return false;
        }
        PlanDay day;
        double number = 0;
        if (!number_field(entry, "day", i + 1, number)) {
            error = "trainingPlan[].day must be a number";
            return false;
        }
        day.day = static_cast<int>(std::lround(number));
        if (!number_field(entry, "minutes", 0, number)) {
            error = "trainingPlan[].minutes must be a number";
            return false;
        }
        day.minutes = static_cast<int>(std::lround(number));
        for (const char *key : {"title", "detail", "check"}) {
            if (!validate_string_if_present(entry, key)) {
                error = std::string("trainingPlan[].") + key + " must be a string";
                return false;
            }
        }
        day.title = text_field(entry, "title", kRetainShort);
        day.detail = text_field(entry, "detail", kRetainMedium);
        day.check = text_field(entry, "check", kRetainMedium);
        if (day.title.empty()) {
            day.title = "训练安排";
        }
        out.trainingPlan.push_back(day);
    }
    return true;
}

void parse_review_points(const cJSON *root, StudyPack &out)
{
    const cJSON *points = cJSON_GetObjectItemCaseSensitive(root, "reviewPoints");
    if (!cJSON_IsArray(points)) {
        return;
    }
    const int limit = std::min(cJSON_GetArraySize(points),
                               static_cast<int>(kShifenMaxReviewPoints));
    for (int i = 0; i < limit; ++i) {
        const cJSON *entry = cJSON_GetArrayItem(points, i);
        if (!cJSON_IsObject(entry)) {
            continue;
        }
        ReviewPoint point;
        point.id = text_field(entry, "id", 96);
        point.subject = text_field(entry, "subject", 32);
        point.title = text_field(entry, "title", kRetainShort);
        point.goal = text_field(entry, "goal", kRetainMedium);
        point.tag = text_field(entry, "tag", 64);
        out.reviewPoints.push_back(point);
    }
}

bool parse_issues(const cJSON *root, StudyPack &out, std::string &error)
{
    const cJSON *issues = cJSON_GetObjectItemCaseSensitive(root, "issues");
    if (issues == nullptr || cJSON_IsNull(issues)) {
        return true;
    }
    if (!cJSON_IsArray(issues)) {
        error = "issues must be an array";
        return false;
    }
    const int count = cJSON_GetArraySize(issues);
    if (count > static_cast<int>(kShifenMaxIssues)) {
        error = "too many issues (max 64)";
        return false;
    }
    for (int i = 0; i < count; ++i) {
        const cJSON *entry = cJSON_GetArrayItem(issues, i);
        const std::string prefix = "issues[" + std::to_string(i) + "]";
        if (!cJSON_IsObject(entry)) {
            error = prefix + " must be an object";
            return false;
        }
        StudyIssue issue;
        if (is_blank_string(cJSON_GetObjectItemCaseSensitive(entry, "id"))) {
            error = prefix + ".id is required";
            return false;
        }
        issue.id = text_field(entry, "id", 96);
        const cJSON *revision =
            cJSON_GetObjectItemCaseSensitive(entry, "revision");
        issue.revision = scalar_to_string(revision, 128);
        if (issue.revision.empty()) {
            error = prefix + ".revision is required";
            return false;
        }
        for (const char *key : {"title", "subject", "evidence", "advice",
                                "checkQuestion", "checkAnswer"}) {
            if (!validate_string_if_present(entry, key)) {
                error = prefix + "." + key + " must be a string";
                return false;
            }
        }
        issue.title = text_field(entry, "title", kRetainShort);
        if (issue.title.empty()) {
            issue.title = "未命名题目";
        }
        issue.subject = text_field(entry, "subject", 32);
        issue.evidence = text_field(entry, "evidence", kRetainMedium);
        issue.advice = text_field(entry, "advice", kRetainMedium);
        issue.checkQuestion = text_field(entry, "checkQuestion", kRetainLong);
        issue.checkAnswer = text_field(entry, "checkAnswer", kRetainLong + 256);
        double number = 0;
        if (!number_field(entry, "stage", 0, number)) {
            error = prefix + ".stage must be a number";
            return false;
        }
        issue.stage = static_cast<int>(std::lround(number));
        if (!number_field(entry, "nextDue", 0, number)) {
            error = prefix + ".nextDue must be a number";
            return false;
        }
        issue.nextDue = number;
        for (const StudyIssue &existing : out.issues) {
            if (existing.id == issue.id) {
                error = prefix + ".id duplicates an earlier issue";
                return false;
            }
        }
        out.issues.push_back(issue);
    }
    return true;
}

}  // namespace

int StudyPack::pendingTaskCount() const
{
    int pending = 0;
    for (const StudyTask &task : tasks) {
        if (!task.done) {
            ++pending;
        }
    }
    return pending;
}

int StudyPack::doneTaskCount() const
{
    int done = 0;
    for (const StudyTask &task : tasks) {
        if (task.done) {
            ++done;
        }
    }
    return done;
}

int StudyPack::mainTaskCount() const
{
    int count = 0;
    for (const StudyTask &task : tasks) {
        if (task.main) {
            ++count;
        }
    }
    return count;
}

const StudyTask *StudyPack::activeTask() const
{
    for (const StudyTask &task : tasks) {
        if (!task.done && task.main) {
            return &task;
        }
    }
    for (const StudyTask &task : tasks) {
        if (!task.done) {
            return &task;
        }
    }
    return nullptr;
}

const StudyIssue *StudyPack::findIssue(const std::string &issue_id) const
{
    for (const StudyIssue &issue : issues) {
        if (issue.id == issue_id) {
            return &issue;
        }
    }
    return nullptr;
}

bool parse_study_pack(const char *json, size_t len, StudyPack &out,
                      std::string &error)
{
    out = StudyPack();
    error.clear();
    if (json == nullptr) {
        error = "empty body";
        return false;
    }
    if (len == 0) {
        error = "empty body";
        return false;
    }
    if (len > kShifenMaxPackBytes) {
        error = "pack too large";
        return false;
    }
    if (json[len] != '\0') {
        error = "internal: pack buffer is not terminated";
        return false;
    }
    cJSON *root = cJSON_ParseWithLength(json, len);
    if (root == nullptr) {
        error = "invalid JSON";
        return false;
    }
    bool ok = false;
    do {
        if (!cJSON_IsObject(root)) {
            error = "pack must be a JSON object";
            break;
        }
        const cJSON *schema =
            cJSON_GetObjectItemCaseSensitive(root, "schemaVersion");
        if (!cJSON_IsNumber(schema) || schema->valuedouble != 1.0) {
            error = "schemaVersion must be 1";
            break;
        }
        out.schemaVersion = 1;
        const cJSON *pack_id = cJSON_GetObjectItemCaseSensitive(root, "packId");
        if (is_blank_string(pack_id)) {
            error = "packId is required";
            break;
        }
        out.packId = text_field(root, "packId", 128);
        double generated = 0;
        if (!number_field(root, "generatedAt", 0, generated)) {
            error = "generatedAt must be a number";
            break;
        }
        out.generatedAt = generated;
        if (!parse_exam(cJSON_GetObjectItemCaseSensitive(root, "exam"),
                        out.exam, error)) {
            break;
        }
        if (!parse_tasks(root, out, error)) {
            break;
        }
        if (!parse_training_plan(root, out, error)) {
            break;
        }
        parse_review_points(root, out);
        if (!parse_issues(root, out, error)) {
            break;
        }
        ok = true;
    } while (false);
    cJSON_Delete(root);
    if (!ok) {
        out = StudyPack();
    }
    return ok;
}
