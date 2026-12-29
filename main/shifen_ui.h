#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "canvas.h"
#include "study_pack.h"

// Pure rendering + hit zones for the 480x800 portrait terminal. No network,
// flash or FreeRTOS calls happen here; the app loop owns state transitions.

enum class UiAction : uint8_t {
    None = 0,
    TabToday,
    TabPlan,
    TabReview,
    TabRecords,
    PlanPrev,
    PlanNext,
    ReviewPrev,
    ReviewNext,
    IssueOpen,
    ReviewBack,
    ReviewShowAnswer,
    RateGood,
    RateHard,
    RateAgain,
};

struct Hotzone {
    int x = 0;
    int y = 0;
    int w = 0;
    int h = 0;
    UiAction action = UiAction::None;
    int arg = 0;
};

struct RecentConfirmation {
    std::string title;
    std::string rating;
    int64_t deviceAt = 0;
    uint32_t seq = 0;
};

struct UiView {
    bool hasPack = false;
    const StudyPack *pack = nullptr;
    std::vector<int> due;  // indexes into pack->issues not yet confirmed
    int totalIssues = 0;
    int confirmed = 0;
    int pendingEvents = 0;
    std::vector<RecentConfirmation> recent;  // newest first, at most 4
    std::string apSsid;
    std::string apPassword;
    std::string apError;
    bool apWifi = false;
    bool apServer = false;
    bool storeAvailable = false;
    std::string storageError;
    int64_t nowMs = 0;
    int64_t lastSyncAt = 0;
};

struct UiState {
    int page = 0;  // 0 Today, 1 Plan, 2 Review, 3 Records
    int planPage = 0;
    int reviewPage = 0;
    int reviewView = 0;  // 0 list, 1 question, 2 answer
    int reviewIndex = -1;  // pack issue index currently open
    std::string toast;
    std::string error;
};

constexpr int kUiPageCount = 4;
constexpr int kUiPlanPerPage = 3;
constexpr int kUiReviewPerPage = 6;

int ui_plan_pages(const StudyPack *pack);
int ui_review_pages(size_t due_count);

void ui_render(Canvas &canvas, const UiView &view, const UiState &state,
               std::vector<Hotzone> &hotzones);

// Screen retained on the e-paper while the board is in deep sleep. It is
// deliberately static: no hotzones, no radio and no touch polling.
void ui_render_sleep(Canvas &canvas);
