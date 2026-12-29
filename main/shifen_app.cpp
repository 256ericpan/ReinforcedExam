#include "shifen_app.h"

#include <algorithm>
#include <atomic>
#include <cstring>
#include <string>
#include <vector>

#include "app_event.h"
#include "board.h"
#include "cJSON.h"
#include "esp_err.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "shifen_time.h"
#include "shifen_ui.h"
#include "shifen_version.h"
#include "sticky_buttons.h"
#include "sticky_charger.h"
#include "sticky_display.h"
#include "sticky_power.h"
#include "sticky_rtc.h"
#include "sticky_sht40.h"
#include "sticky_store.h"
#include "sticky_touch.h"
#include "study_pack.h"
#include "sync_server.h"

namespace {

constexpr char kTag[] = "shifen_app";
constexpr uint32_t kTapQueueLength = 1;  // latest tap wins (input coalescing)
constexpr TickType_t kIdlePoll = pdMS_TO_TICKS(120);
constexpr TickType_t kStandbyAfter = pdMS_TO_TICKS(1000);
constexpr TickType_t kAutoSleepAfter = pdMS_TO_TICKS(2 * 60 * 1000);

struct TouchTap {
    uint16_t x;
    uint16_t y;
};

QueueHandle_t s_tap_queue = nullptr;
std::atomic<bool> s_state_dirty{false};

UiState s_ui;
UiView s_view;
StudyPack s_pack;
std::vector<Hotzone> s_hotzones;
std::string s_last_pack_id;
bool s_have_last_pack_id = false;

// Study-pack JSON can be up to 96 KB; a cJSON tree is several times larger.
// Keep those transient trees in PSRAM so WiFi buffers and the 16 KB HTTP task
// stack can stay in internal RAM. Fall back to internal RAM if PSRAM is out.
void *cjson_psram_malloc(size_t size)
{
    void *pointer = heap_caps_malloc(size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (pointer == nullptr) {
        pointer = heap_caps_malloc(size, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    }
    return pointer;
}

void cjson_psram_free(void *pointer)
{
    if (pointer != nullptr) {
        heap_caps_free(pointer);
    }
}

void init_cjson_allocator()
{
    cJSON_Hooks hooks = {cjson_psram_malloc, cjson_psram_free};
    cJSON_InitHooks(&hooks);
}

void post_state_changed()
{
    s_state_dirty.store(true);
}

bool external_power_present()
{
    bool external = false;
    return sticky_charger_read(external) == ESP_OK && external;
}

[[noreturn]] void enter_deep_sleep(Canvas &canvas, const char *reason)
{
    ESP_LOGI(kTag, "Preparing deep sleep (%s)", reason);
    ui_render_sleep(canvas);
    const esp_err_t refresh_result = sticky_display_refresh();
    if (refresh_result != ESP_OK) {
        ESP_LOGW(kTag, "sleep page refresh failed: %s",
                 esp_err_to_name(refresh_result));
    }
    const esp_err_t touch_result = sticky_touch_stop();
    if (touch_result != ESP_OK) {
        ESP_LOGW(kTag, "touch stop failed: %s", esp_err_to_name(touch_result));
    }
    const esp_err_t display_result = sticky_display_sleep();
    if (display_result != ESP_OK) {
        ESP_LOGW(kTag, "display sleep failed: %s",
                 esp_err_to_name(display_result));
    }
    sticky_power_enter_deep_sleep();
}

void on_touch_tap(uint16_t x, uint16_t y)
{
    if (s_tap_queue == nullptr) {
        return;
    }
    TouchTap tap = {x, y};
    // Single-slot queue: a tap that arrives while an e-paper refresh is in
    // progress replaces stale taps that have not been consumed yet.
    if (xQueueOverwrite(s_tap_queue, &tap) != pdTRUE) {
        ESP_LOGW(kTag, "tap queue overwrite failed");
    }
}

const char *rating_text(const std::string &rating)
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
    return "已记录";
}

void build_recent(const StickySnapshot &snap)
{
    s_view.recent.clear();
    for (auto it = snap.events.rbegin();
         it != snap.events.rend() && s_view.recent.size() < 4; ++it) {
        cJSON *event = cJSON_ParseWithLength(it->json.c_str(), it->json.size());
        if (event == nullptr || !cJSON_IsObject(event)) {
            cJSON_Delete(event);
            continue;
        }
        const cJSON *kind = cJSON_GetObjectItemCaseSensitive(event, "kind");
        if (!cJSON_IsString(kind) || kind->valuestring == nullptr ||
            std::strcmp(kind->valuestring, "review") != 0) {
            cJSON_Delete(event);
            continue;
        }
        const cJSON *rating = cJSON_GetObjectItemCaseSensitive(event, "rating");
        const cJSON *issue_id = cJSON_GetObjectItemCaseSensitive(event, "issueId");
        const cJSON *device_at = cJSON_GetObjectItemCaseSensitive(event, "deviceAt");
        RecentConfirmation item;
        item.seq = it->seq;
        item.rating = cJSON_IsString(rating) && rating->valuestring != nullptr
                          ? rating->valuestring
                          : "";
        const std::string id =
            cJSON_IsString(issue_id) && issue_id->valuestring != nullptr
                ? issue_id->valuestring
                : "";
        item.deviceAt = cJSON_IsNumber(device_at)
                            ? static_cast<int64_t>(device_at->valuedouble)
                            : 0;
        const StudyIssue *issue =
            (s_view.hasPack && s_view.pack != nullptr) ? s_view.pack->findIssue(id)
                                                       : nullptr;
        item.title = issue != nullptr ? issue->title : ("题目 " + id);
        s_view.recent.push_back(std::move(item));
        cJSON_Delete(event);
    }
}

void reload_snapshot()
{
    StickySnapshot snap;
    sticky_store_get_snapshot(snap);
    const StickyStoreInfo store = sticky_store_info();
    const ShifenSyncInfo sync = shifen_sync_info();

    bool parsed = false;
    s_pack = StudyPack();
    std::string parse_error;
    if (snap.hasPack) {
        parsed = parse_study_pack(snap.packJson.c_str(), snap.packJson.size(),
                                  s_pack, parse_error);
        if (!parsed) {
            ESP_LOGE(kTag, "stored pack rejected: %s", parse_error.c_str());
        }
    }

    s_view = UiView();
    s_view.hasPack = parsed;
    s_view.pack = parsed ? &s_pack : nullptr;
    if (parsed) {
        for (size_t i = 0; i < s_pack.issues.size(); ++i) {
            const std::string &id = s_pack.issues[i].id;
            const bool suppressed =
                std::find(snap.suppressed.begin(), snap.suppressed.end(), id) !=
                snap.suppressed.end();
            if (suppressed) {
                ++s_view.confirmed;
            } else {
                s_view.due.push_back(static_cast<int>(i));
            }
        }
        s_view.totalIssues = static_cast<int>(s_pack.issues.size());
    }
    s_view.pendingEvents = static_cast<int>(snap.events.size());
    s_view.nowMs = shifen_now_ms();
    s_view.lastSyncAt = snap.lastSyncAt;
    s_view.apSsid = sync.ssid;
    s_view.apPassword = sync.password;
    s_view.apError = sync.last_error;
    s_view.apWifi = sync.wifi_started;
    s_view.apServer = sync.server_started;
    s_view.storeAvailable = store.available;
    s_view.storageError = store.lastError;
    if (snap.hasPack && !parsed && !parse_error.empty()) {
        s_view.storageError = "学习包数据无效，请在手机重新同步（" + parse_error + "）";
    }
    build_recent(snap);

    const bool pack_changed =
        !s_have_last_pack_id || snap.packId != s_last_pack_id;
    if (pack_changed) {
        s_ui.planPage = 0;
        s_ui.reviewPage = 0;
        s_ui.reviewView = 0;
        s_ui.reviewIndex = -1;
        s_ui.toast.clear();
        s_last_pack_id = snap.packId;
        s_have_last_pack_id = true;
    }

    // Keep navigation state inside the freshly loaded model.
    const int plan_pages = ui_plan_pages(s_view.pack);
    if (s_ui.planPage < 0) {
        s_ui.planPage = 0;
    }
    if (s_ui.planPage >= plan_pages) {
        s_ui.planPage = plan_pages - 1;
    }
    if (s_ui.reviewView != 0) {
        bool still_due = false;
        for (const int index : s_view.due) {
            if (index == s_ui.reviewIndex) {
                still_due = true;
                break;
            }
        }
        if (!still_due) {
            s_ui.reviewView = 0;
            s_ui.reviewIndex = -1;
        }
    }
    const int review_pages = ui_review_pages(s_view.due.size());
    if (s_ui.reviewPage < 0) {
        s_ui.reviewPage = 0;
    }
    if (s_ui.reviewPage >= review_pages) {
        s_ui.reviewPage = review_pages - 1;
    }

    ESP_LOGI(kTag,
             "state: pack=%d packId=%s issues=%u due=%u confirmed=%u pending=%u err=%s",
             s_view.hasPack, s_last_pack_id.c_str(),
             static_cast<unsigned>(s_view.totalIssues),
             static_cast<unsigned>(s_view.due.size()),
             static_cast<unsigned>(s_view.confirmed),
             static_cast<unsigned>(s_view.pendingEvents),
             s_view.storageError.c_str());
}

bool switch_tab(int page)
{
    if (page < 0 || page >= kUiPageCount) {
        return false;
    }
    if (page == s_ui.page) {
        if (page == 2 && (s_ui.reviewView != 0 || s_ui.reviewIndex != -1 ||
                          !s_ui.toast.empty())) {
            s_ui.reviewView = 0;
            s_ui.reviewIndex = -1;
            s_ui.toast.clear();
            s_ui.error.clear();
            return true;
        }
        return false;
    }
    s_ui.page = page;
    s_ui.toast.clear();
    s_ui.error.clear();
    if (page == 2) {
        s_ui.reviewView = 0;
        s_ui.reviewIndex = -1;
    }
    return true;
}

bool switch_page_delta(int delta)
{
    int next = s_ui.page + delta;
    if (next < 0) {
        next = 0;
    }
    if (next >= kUiPageCount) {
        next = kUiPageCount - 1;
    }
    return switch_tab(next);
}

bool handle_tap(int x, int y)
{
    const Hotzone *hit = nullptr;
    for (auto it = s_hotzones.rbegin(); it != s_hotzones.rend(); ++it) {
        if (x >= it->x && x < it->x + it->w && y >= it->y && y < it->y + it->h) {
            hit = &*it;
            break;
        }
    }
    if (hit == nullptr) {
        return false;
    }

    switch (hit->action) {
    case UiAction::TabToday:
        return switch_tab(0);
    case UiAction::TabPlan:
        return switch_tab(1);
    case UiAction::TabReview:
        return switch_tab(2);
    case UiAction::TabRecords:
        return switch_tab(3);
    case UiAction::PlanPrev: {
        if (s_ui.planPage <= 0) {
            return false;
        }
        --s_ui.planPage;
        s_ui.error.clear();
        return true;
    }
    case UiAction::PlanNext: {
        const int pages = ui_plan_pages(s_view.pack);
        if (s_ui.planPage + 1 >= pages) {
            return false;
        }
        ++s_ui.planPage;
        s_ui.error.clear();
        return true;
    }
    case UiAction::ReviewPrev: {
        if (s_ui.reviewPage <= 0) {
            return false;
        }
        --s_ui.reviewPage;
        s_ui.error.clear();
        return true;
    }
    case UiAction::ReviewNext: {
        const int pages = ui_review_pages(s_view.due.size());
        if (s_ui.reviewPage + 1 >= pages) {
            return false;
        }
        ++s_ui.reviewPage;
        s_ui.error.clear();
        return true;
    }
    case UiAction::IssueOpen: {
        const int index = hit->arg;
        if (s_view.pack == nullptr || index < 0 ||
            index >= static_cast<int>(s_view.pack->issues.size())) {
            return false;
        }
        s_ui.reviewIndex = index;
        s_ui.reviewView = 1;
        s_ui.toast.clear();
        s_ui.error.clear();
        return true;
    }
    case UiAction::ReviewBack: {
        if (s_ui.reviewView == 0) {
            return false;
        }
        s_ui.reviewView = 0;
        s_ui.reviewIndex = -1;
        s_ui.error.clear();
        return true;
    }
    case UiAction::ReviewShowAnswer: {
        if (s_ui.reviewView != 1) {
            return false;
        }
        s_ui.reviewView = 2;
        s_ui.error.clear();
        return true;
    }
    case UiAction::RateGood:
    case UiAction::RateHard:
    case UiAction::RateAgain: {
        if (s_ui.reviewView != 2 || s_view.pack == nullptr ||
            s_ui.reviewIndex < 0 ||
            s_ui.reviewIndex >= static_cast<int>(s_view.pack->issues.size())) {
            return false;
        }
        const StudyIssue &issue = s_view.pack->issues[s_ui.reviewIndex];
        const char *rating = hit->action == UiAction::RateGood
                                 ? "good"
                                 : (hit->action == UiAction::RateHard ? "hard"
                                                                       : "again");
        uint32_t seq = 0;
        std::string error;
        if (!sticky_store_append_review(issue.id, issue.revision, rating,
                                        shifen_now_ms(), seq, error)) {
            ESP_LOGE(kTag, "review save failed: %s", error.c_str());
            s_ui.error = "保存失败：" + error;
            return true;
        }
        ESP_LOGI(kTag, "review recorded: seq=%u rating=%s", (unsigned)seq,
                 rating);
        s_ui.reviewView = 0;
        s_ui.reviewIndex = -1;
        reload_snapshot();
        s_ui.toast = std::string("已记录：") + rating_text(rating);
        s_ui.error.clear();
        return true;
    }
    case UiAction::None:
    default:
        return false;
    }
}

void init_optional(const char *name, esp_err_t result)
{
    if (result != ESP_OK) {
        ESP_LOGW(kTag, "%s unavailable: %s", name, esp_err_to_name(result));
    }
}

}  // namespace

void shifen_app_start()
{
    esp_log_level_set("gpio", ESP_LOG_WARN);
    esp_log_level_set("sdspi_transaction", ESP_LOG_WARN);
    ESP_LOGI(kTag, "ReinforcedExam 强化考试智能体 firmware %s booting", SHIFEN_FIRMWARE_VERSION);
    sticky_power_log_wakeup_reason();

    // Must be installed before the first cJSON call (store init, HTTP tasks).
    init_cjson_allocator();

    // Board power latch, shared sensor I2C1 and safe SD deselect. Fatal only
    // if the board cannot hold its own power rail.
    ESP_ERROR_CHECK(board_init());
    init_optional("SHT40", sticky_sht40_init(board_sensor_i2c_bus()));
    init_optional("Charger", sticky_charger_init());

    const esp_err_t display_result = sticky_display_init();
    Canvas *canvas = nullptr;
    if (display_result != ESP_OK) {
        ESP_LOGE(kTag, "display init failed: %s", esp_err_to_name(display_result));
    } else {
        canvas = sticky_display_canvas();
        if (canvas == nullptr) {
            ESP_LOGE(kTag, "display canvas is null");
        }
    }

    RtcDateTime now;
    if (sticky_rtc_init(board_sensor_i2c_bus()) == ESP_OK &&
        sticky_rtc_read(now) == ESP_OK) {
        shifen_time_set_from_fields(now.year, now.month, now.day, now.hour,
                                    now.minute, now.second);
        ESP_LOGI(kTag, "clock source: RTC %04d-%02d-%02d %02d:%02d:%02d",
                 now.year, now.month, now.day, now.hour, now.minute, now.second);
    } else {
        shifen_time_use_build_timestamp();
        ESP_LOGW(kTag, "RTC unavailable/invalid; using approximate build time");
    }
    ESP_LOGI(kTag, "clock source in use: %s", shifen_time_source());

    const esp_err_t store_result = sticky_store_init();
    if (store_result != ESP_OK) {
        ESP_LOGE(kTag, "storage init failed: %s (continuing without persistence)",
                 esp_err_to_name(store_result));
    }

    ESP_ERROR_CHECK(app_event_init());
    init_optional("Buttons", sticky_buttons_init());
    s_tap_queue = xQueueCreate(kTapQueueLength, sizeof(TouchTap));
    if (s_tap_queue == nullptr) {
        ESP_LOGE(kTag, "cannot allocate tap queue");
        return;
    }
    sticky_touch_set_tap_callback(on_touch_tap);
    const esp_err_t touch_result = sticky_touch_init();
    if (touch_result != ESP_OK) {
        ESP_LOGW(kTag, "touch unavailable: %s", esp_err_to_name(touch_result));
    }

    // WiFi SoftAP + HTTP API run in their own tasks. Starting before the
    // first paint means the Records page already shows the real connection
    // details on the initial frame.
    const esp_err_t sync_result = shifen_sync_start(post_state_changed);
    if (sync_result != ESP_OK) {
        ESP_LOGE(kTag, "sync server not ready: %s", esp_err_to_name(sync_result));
    }

    reload_snapshot();

    if (canvas == nullptr) {
        ESP_LOGE(kTag, "no usable display; staying headless for the HTTP API");
        while (true) {
            vTaskDelay(pdMS_TO_TICKS(1000));
        }
    }

    bool needs_render = true;
    bool standby_done = false;
    TickType_t last_render_tick = xTaskGetTickCount();
    TickType_t last_activity_tick = last_render_tick;
    ESP_LOGI(kTag, "UI loop started");

    while (true) {
        if (s_state_dirty.exchange(false)) {
            reload_snapshot();
            needs_render = true;
        }

        if (needs_render) {
            s_view.nowMs = shifen_now_ms();
            ui_render(*canvas, s_view, s_ui, s_hotzones);
            const esp_err_t refresh_result = sticky_display_refresh();
            if (refresh_result != ESP_OK) {
                ESP_LOGE(kTag, "display refresh failed: %s",
                         esp_err_to_name(refresh_result));
            } else {
                ESP_LOGI(kTag, "painted page=%d reviewView=%d due=%u pending=%u",
                         s_ui.page, s_ui.reviewView,
                         static_cast<unsigned>(s_view.due.size()),
                         static_cast<unsigned>(s_view.pendingEvents));
            }
            needs_render = false;
            standby_done = false;
            last_render_tick = xTaskGetTickCount();
            last_activity_tick = last_render_tick;
            // Loop immediately: the newest tap (if any) or a newly arrived
            // store state is handled against this fresh frame.
            continue;
        }

        TouchTap tap = {};
        if (xQueueReceive(s_tap_queue, &tap, kIdlePoll) == pdTRUE) {
            last_activity_tick = xTaskGetTickCount();
            if (s_state_dirty.exchange(false)) {
                // The screen content changed since the tap was aimed. Reload
                // and repaint first; keep only the newest tap for the new UI.
                reload_snapshot();
                needs_render = true;
                xQueueOverwrite(s_tap_queue, &tap);
                continue;
            }
            if (handle_tap(tap.x, tap.y)) {
                needs_render = true;
                continue;
            }
        }

        // Horizontal swipes (official gesture) mirror the four tabs as a
        // convenience; every action is also reachable by a >=56 px tap target.
        AppEvent event;
        int direction = 0;
        bool refresh_requested = false;
        while (app_event_wait(event, 0)) {
            if (event == AppEvent::NextPage) {
                direction = 1;
            } else if (event == AppEvent::PreviousPage) {
                direction = -1;
            } else if (event == AppEvent::RefreshPage) {
                refresh_requested = true;
            } else if (event == AppEvent::EnterDeepSleep) {
                app_event_complete(event);
                enter_deep_sleep(*canvas, "AI button long press");
            }
            app_event_complete(event);
        }
        if (direction != 0 || refresh_requested) {
            last_activity_tick = xTaskGetTickCount();
        }
        if (refresh_requested) {
            needs_render = true;
            continue;
        }
        if (direction != 0 && switch_page_delta(direction)) {
            needs_render = true;
            continue;
        }

        if (s_state_dirty.exchange(false)) {
            reload_snapshot();
            needs_render = true;
            continue;
        }

        if (!standby_done &&
            (xTaskGetTickCount() - last_render_tick) >= kStandbyAfter) {
            const esp_err_t standby_result = sticky_display_standby();
            if (standby_result != ESP_OK) {
                ESP_LOGW(kTag, "display standby failed: %s",
                         esp_err_to_name(standby_result));
            }
            standby_done = true;
        }

        // Keep the hotspot available indefinitely on USB power, but on battery
        // an idle Sticky would otherwise leave its SoftAP and display polling
        // running until the cell is flat. Any tap, physical button, paint
        // caused by the HTTP API, or page change resets the timer.
        if (external_power_present()) {
            last_activity_tick = xTaskGetTickCount();
        } else if ((xTaskGetTickCount() - last_activity_tick) >= kAutoSleepAfter) {
            enter_deep_sleep(*canvas, "battery idle timeout");
        }
    }
}
