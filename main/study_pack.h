#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

// Bounded in-memory view of a "Shifen Sticky" study pack (schemaVersion 1).
// The firmware never trusts the pack: every string is length-bounded here and
// the renderer treats text as UTF-8 bytes only.

struct ExamOpportunity {
    std::string title;
    std::string why;
    std::string evidence;
    std::string potential;
};

struct ExamScore {
    std::string name;
    double score = 0;
    double full = 0;
    bool estimated = false;
};

struct ExamInfo {
    std::string cycleId;
    std::string title;
    std::string date;
    std::string headline;
    std::string praise;
    std::vector<ExamScore> scores;
    ExamOpportunity opportunity;
};

struct StudyTask {
    std::string id;
    std::string title;
    std::string detail;
    std::string why;
    int minutes = 0;
    bool main = false;
    bool done = false;
};

struct PlanDay {
    int day = 0;
    std::string title;
    std::string detail;
    std::string check;
    int minutes = 0;
};

struct ReviewPoint {
    std::string id;
    std::string subject;
    std::string title;
    std::string goal;
    std::string tag;
};

struct StudyIssue {
    std::string id;
    std::string title;
    std::string subject;
    std::string evidence;
    std::string advice;
    std::string checkQuestion;
    std::string checkAnswer;
    std::string revision;
    int stage = 0;
    double nextDue = 0;
};

struct StudyPack {
    int schemaVersion = 0;
    std::string packId;
    double generatedAt = 0;
    ExamInfo exam;
    std::vector<StudyTask> tasks;
    std::vector<PlanDay> trainingPlan;
    std::vector<ReviewPoint> reviewPoints;
    std::vector<StudyIssue> issues;

    int pendingTaskCount() const;
    int doneTaskCount() const;
    int mainTaskCount() const;
    // First unfinished "main" task, else the first unfinished task, else null.
    const StudyTask *activeTask() const;
    const StudyIssue *findIssue(const std::string &issue_id) const;
};

// Maximum accepted HTTP pack body; also the storage payload limit.
constexpr size_t kShifenMaxPackBytes = 96U * 1024U;
constexpr size_t kShifenMaxIssues = 64;
constexpr size_t kShifenMaxTasks = 32;
constexpr size_t kShifenMaxPlanDays = 24;
constexpr size_t kShifenMaxReviewPoints = 16;
constexpr size_t kShifenMaxScores = 8;

// Parses and validates a pack. `json` must contain `len` bytes and be
// NUL-terminated at json[len]. Returns false with a short ASCII error on
// invalid JSON or schema violations. Strings are clamped to display-safe
// bounds; zero-length optional fields are allowed.
bool parse_study_pack(const char *json, size_t len, StudyPack &out,
                      std::string &error);
