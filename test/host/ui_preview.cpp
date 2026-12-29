// Host-side layout smoke test / screenshot renderer for ReinforcedExam 强化考试智能体.
// It compiles the same portrait Canvas, CJK renderer and shifen_ui.cpp as the firmware
// against loaded copies of cjk16.bin / cjk24.bin, then writes PPM screenshots
// and checks all touch targets are >= 56 px high and inside the screen.

#include <cstdio>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <string>
#include <vector>

#include "canvas.h"
#include "cjk_font.h"
#include "shifen_ui.h"
#include "study_pack.h"

extern "C" const uint8_t *cjk16_bin_start;
extern "C" const uint8_t *cjk24_bin_start;

namespace {

std::vector<uint8_t> read_file(const std::string &path)
{
    std::ifstream input(path, std::ios::binary);
    return std::vector<uint8_t>((std::istreambuf_iterator<char>(input)),
                                std::istreambuf_iterator<char>());
}

void write_ppm(const Canvas &canvas, const std::string &path)
{
    FILE *file = std::fopen(path.c_str(), "wb");
    if (file == nullptr) {
        std::fprintf(stderr, "cannot write %s\n", path.c_str());
        return;
    }
    std::fprintf(file, "P6\n%u %u\n255\n", canvas.width(), canvas.height());
    for (int y = 0; y < canvas.height(); ++y) {
        for (int x = 0; x < canvas.width(); ++x) {
            const uint8_t packed = canvas.data()[y * canvas.stride() + x / 4];
            const uint8_t value = (packed >> ((3 - (x & 3)) * 2)) & 3;
            static const uint8_t palette[4] = {0, 85, 170, 255};
            const uint8_t gray = palette[value];
            std::fputc(gray, file);
            std::fputc(gray, file);
            std::fputc(gray, file);
        }
    }
    std::fclose(file);
}

int g_failures = 0;

void check_hotzones(const std::string &name, const std::vector<Hotzone> &hotzones)
{
    int actionable = 0;
    for (const Hotzone &zone : hotzones) {
        if (zone.action == UiAction::None) {
            continue;
        }
        ++actionable;
        if (zone.h < 56 || zone.w < 56) {
            std::printf("FAIL %s: hotzone %dx%d (%d,%d) under 56px\n", name.c_str(),
                        zone.w, zone.h, zone.x, zone.y);
            ++g_failures;
        }
        if (zone.x < 0 || zone.y < 0 || zone.x + zone.w > 480 ||
            zone.y + zone.h > 800) {
            std::printf("FAIL %s: hotzone outside screen (%d,%d %dx%d)\n",
                        name.c_str(), zone.x, zone.y, zone.w, zone.h);
            ++g_failures;
        }
    }
    std::printf("%s: %d actionable hotzones\n", name.c_str(), actionable);
}

}  // namespace

int main(int argc, char **argv)
{
    const std::string root = argc > 1 ? argv[1] : ".";
    const std::vector<uint8_t> font16 = read_file(root + "/main/ui/cjk16.bin");
    const std::vector<uint8_t> font24 = read_file(root + "/main/ui/cjk24.bin");
    if (font16.empty() || font24.empty()) {
        std::fprintf(stderr, "font data missing; run tools/gen_cjk_font.py\n");
        return 2;
    }
    cjk16_bin_start = font16.data();
    cjk24_bin_start = font24.data();

    const std::vector<uint8_t> pack_bytes = read_file(root + "/test/host/sample_pack.json");
    const std::string pack_json(pack_bytes.begin(), pack_bytes.end());
    StudyPack pack;
    std::string error;
    if (!parse_study_pack(pack_json.c_str(), pack_json.size(), pack, error)) {
        std::fprintf(stderr, "sample pack rejected: %s\n", error.c_str());
        return 2;
    }
    std::printf("sample pack ok: %zu issues, %zu plan days, %zu tasks\n",
                pack.issues.size(), pack.trainingPlan.size(), pack.tasks.size());

    std::vector<uint8_t> buffer(96000, 0);
    Canvas canvas(480, 800, buffer.data(), buffer.size());
    std::vector<Hotzone> hotzones;

    UiView view;
    view.hasPack = true;
    view.pack = &pack;
    for (int i = 0; i < static_cast<int>(pack.issues.size()); ++i) {
        view.due.push_back(i);
    }
    view.totalIssues = static_cast<int>(pack.issues.size());
    view.confirmed = 0;
    view.pendingEvents = 2;
    view.recent = {
        {"现代文作用题只答内容不答结构", "hard", 1798450800000LL, 2},
        {"文言翻译漏关键词", "good", 1798450500000LL, 1},
    };
    view.apSsid = "Shifen-Sticky-A1B2";
    view.apPassword = "Ab3dE7kJ";
    view.apWifi = true;
    view.apServer = true;
    view.storeAvailable = true;
    view.nowMs = 1798451000000LL;
    view.lastSyncAt = 1798450000000LL;

    const std::string out = root + "/build-host/preview";
    auto render = [&](const std::string &name, const UiView &v, const UiState &s) {
        ui_render(canvas, v, s, hotzones);
        write_ppm(canvas, out + "/" + name + ".ppm");
        check_hotzones(name, hotzones);
    };

    UiState state;
    render("01-empty-today", UiView(), state);
    render("02-today", view, state);

    state.page = 1;
    state.planPage = 0;
    render("03-plan-0", view, state);
    state.planPage = 1;
    render("04-plan-1", view, state);

    state.page = 2;
    state.planPage = 0;
    state.reviewPage = 0;
    state.reviewView = 0;
    render("05-review-list", view, state);
    state.reviewIndex = 0;
    state.reviewView = 1;
    render("06-review-question", view, state);
    state.reviewView = 2;
    render("07-review-answer", view, state);
    state.reviewIndex = 1;
    state.reviewView = 1;
    render("08-review-question-2", view, state);

    view.confirmed = 1;
    view.due.erase(view.due.begin());
    view.pendingEvents = 3;
    view.recent.insert(view.recent.begin(),
                       {"文言翻译漏关键词", "good", 1798450900000LL, 3});
    state.reviewView = 0;
    state.reviewIndex = -1;
    state.toast = "已记录：记住了";
    render("09-review-list-after", view, state);

    state.page = 3;
    state.toast.clear();
    render("10-records", view, state);

    UiView empty_records;
    empty_records.apSsid = "Shifen-Sticky-A1B2";
    empty_records.apPassword = "Ab3dE7kJ";
    empty_records.apWifi = false;
    empty_records.apServer = false;
    empty_records.apError = "wifi init failed: ESP_ERR_NO_MEM";
    empty_records.storeAvailable = false;
    empty_records.storageError = "data partition 'shifen' not found";
    render("11-records-empty", empty_records, state);

    state.page = 2;
    state.reviewView = 0;
    state.toast.clear();
    UiView no_due = view;
    no_due.due.clear();
    no_due.confirmed = static_cast<int>(pack.issues.size());
    render("12-review-none-due", no_due, state);

    state.page = 0;
    UiView error_view = view;
    error_view.storageError = "pack saved, but sync state was not saved";
    render("13-today-error", error_view, state);

    state.page = 2;
    state.reviewView = 0;
    state.toast.clear();
    UiState with_error = state;
    with_error.error = "保存失败：flash write failed: ESP_ERR_TIMEOUT";
    state.reviewIndex = 0;
    state.reviewView = 1;
    render("14-review-question-long", view, state);

    ui_render_sleep(canvas);
    write_ppm(canvas, out + "/15-sleep.ppm");
    hotzones.clear();
    check_hotzones("15-sleep", hotzones);

    std::printf("preview written to %s (%d failures)\n", out.c_str(), g_failures);
    return g_failures == 0 ? 0 : 1;
}
