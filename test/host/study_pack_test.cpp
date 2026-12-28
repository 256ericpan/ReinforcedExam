// Host-side validation tests for study_pack.cpp (uses the same cJSON source as
// the firmware). Build with MinGW g++ (see BUILD-NOTES.md).
#include <cstdio>
#include <fstream>
#include <string>
#include <vector>

#include "study_pack.h"

namespace {

int g_checks = 0;
int g_failures = 0;

void check(bool condition, const char *what)
{
    ++g_checks;
    if (condition) {
        std::printf("ok   %s\n", what);
    } else {
        ++g_failures;
        std::printf("FAIL %s\n", what);
    }
}

bool parse(const std::string &json, StudyPack &pack, std::string &error)
{
    return parse_study_pack(json.c_str(), json.size(), pack, error);
}

void expect_reject(const std::string &json, const char *needle, const char *what)
{
    StudyPack pack;
    std::string error;
    const bool ok = parse(json, pack, error);
    const bool matched = !ok && error.find(needle) != std::string::npos;
    if (!matched) {
        std::printf("   got ok=%d error='%s'\n", ok, error.c_str());
    }
    check(matched, what);
}

}  // namespace

int main()
{
    std::ifstream input("test/host/sample_pack.json", std::ios::binary);
    const std::string sample((std::istreambuf_iterator<char>(input)),
                             std::istreambuf_iterator<char>());
    check(!sample.empty(), "sample fixture loaded");

    StudyPack pack;
    std::string error;
    check(parse(sample, pack, error), "realistic sample pack accepted");
    check(pack.schemaVersion == 1 && pack.packId == "cycle-1-3", "schema + packId");
    check(pack.exam.title == "九年级语文期中" && pack.exam.date == "2026-11-30",
          "exam title/date");
    check(pack.exam.opportunity.title == "文言翻译：把关键词写实" &&
              !pack.exam.opportunity.why.empty(),
          "opportunity title + why");
    check(pack.tasks.size() == 4 && pack.trainingPlan.size() == 7 &&
              pack.issues.size() == 6,
          "tasks / plan / issues arrays parsed");
    check(pack.activeTask() != nullptr &&
              pack.activeTask()->title == "重做第14题：文言翻译对比" &&
              pack.activeTask()->minutes == 12,
          "active task is the first unfinished main task");
    check(pack.pendingTaskCount() == 3 && pack.doneTaskCount() == 1,
          "task counts");
    check(pack.issues[0].id == "issue-001" &&
              pack.issues[0].revision == "1:3:1798450000000" &&
              pack.issues[0].stage == 1 &&
              pack.issues[0].checkAnswer.find("外物") != std::string::npos,
          "issue fields incl. revision/stage/answer");
    check(pack.findIssue("issue-004") != nullptr &&
              pack.findIssue("missing") == nullptr,
          "findIssue lookup");
    check(pack.reviewPoints.size() == 2, "reviewPoints parsed");

    check(parse_study_pack("", 0, pack, error) == false && error == "empty body",
          "empty body rejected");
    expect_reject("{not json", "invalid JSON", "malformed JSON rejected");
    expect_reject("[]", "must be a JSON object", "non-object root rejected");
    expect_reject(R"({"schemaVersion":2,"packId":"p","exam":{"title":"t"}})",
                  "schemaVersion must be 1", "schemaVersion 2 rejected");
    expect_reject(R"({"schemaVersion":1,"exam":{"title":"t"}})", "packId is required",
                  "missing packId rejected");
    expect_reject(R"({"schemaVersion":1,"packId":"p"})", "exam must be an object",
                  "missing exam rejected");
    expect_reject(R"({"schemaVersion":1,"packId":"p","exam":{}})", "exam.title is required",
                  "missing exam.title rejected");
    expect_reject(R"({"schemaVersion":1,"packId":"p","exam":{"title":"t"},"tasks":{}})",
                  "tasks must be an array", "wrong tasks type rejected");
    expect_reject(R"({"schemaVersion":1,"packId":"p","exam":{"title":"t"},"issues":[{"id":"a","revision":"r"},{"id":"a","revision":"r"}]})",
                  "duplicates", "duplicate issue id rejected");
    expect_reject(R"({"schemaVersion":1,"packId":"p","exam":{"title":"t"},"issues":[{"id":"a"}]})",
                  "revision is required", "issue revision required");
    expect_reject(R"({"schemaVersion":1,"packId":"p","exam":{"title":"t"},"tasks":[{"title":"x"}]})",
                  ".id is required", "task id required");
    expect_reject(R"({"schemaVersion":1,"packId":"p","exam":{"title":"t"},"trainingPlan":"x"})",
                  "trainingPlan must be an array", "wrong plan type rejected");

    // 65 issues exceeds the device cap (phone sends at most 30).
    std::string many = R"({"schemaVersion":1,"packId":"p","exam":{"title":"t"},"issues":[)";
    for (int i = 0; i < 65; ++i) {
        if (i) many += ",";
        many += R"({"id":"i)" + std::to_string(i) + R"(","revision":"r"})";
    }
    many += "]}";
    expect_reject(many, "too many issues", "65 issues rejected");

    // Minimal valid pack: only the required fields, optional arrays absent.
    StudyPack minimal;
    check(parse(R"({"schemaVersion":1,"packId":"p","exam":{"title":"小卷"},"extra":"ignored"})",
                minimal, error),
          "minimal pack accepted and unknown field ignored");
    check(minimal.tasks.empty() && minimal.trainingPlan.empty() &&
              minimal.issues.empty() && minimal.exam.title == "小卷",
          "minimal pack empty optional arrays");
    check(minimal.activeTask() == nullptr, "no tasks -> no active task");

    // schemaVersion as 1.0 is still the same JSON number 1.
    StudyPack float_version;
    check(parse(R"({"schemaVersion":1.0,"packId":"p","exam":{"title":"t"}})", float_version, error),
          "schemaVersion 1.0 accepted");

    // Numeric revision is coerced to its JSON text so baseRevision comparisons
    // against String(event.baseRevision) still work.
    StudyPack numeric_revision;
    check(parse(R"({"schemaVersion":1,"packId":"p","exam":{"title":"t"},"issues":[{"id":"a","revision":12}]})",
                numeric_revision, error) && numeric_revision.issues[0].revision == "12",
          "numeric revision coerced to string");

    // Very long strings are clamped to display-safe bounds.
    const std::string huge(5000, 'x');
    StudyPack huge_pack;
    const std::string huge_json = R"({"schemaVersion":1,"packId":")" + huge +
        R"(","exam":{"title":")" + huge + R"(","headline":")" + huge +
        R"("},"issues":[{"id":"a","revision":"r","checkAnswer":")" + huge + R"("}]})";
    check(parse(huge_json, huge_pack, error) &&
              huge_pack.exam.title.size() <= 256 && huge_pack.packId.size() <= 128 &&
              huge_pack.exam.headline.size() <= 420 && huge_pack.issues[0].checkAnswer.size() <= 896,
          "long fields clamped to bounded display sizes");

    std::printf("study_pack_test: %d checks, %d failures\n", g_checks, g_failures);
    return g_failures == 0 ? 0 : 1;
}
