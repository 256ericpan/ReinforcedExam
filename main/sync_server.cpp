#include "sync_server.h"

#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>

#include "cJSON.h"
#include "esp_event.h"
#include "esp_http_server.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_netif.h"
#include "esp_random.h"
#include "esp_wifi.h"
#include "nvs.h"
#include "nvs_flash.h"
#include "shifen_time.h"
#include "shifen_version.h"
#include "sticky_store.h"
#include "study_pack.h"

namespace {

constexpr char kTag[] = "shifen_sync";
constexpr size_t kAckMaxBytes = 2048;

struct SyncRuntime {
    ShifenSyncCallback on_change = nullptr;
    bool wifi_started = false;
    bool server_started = false;
    std::string ssid;
    std::string password;
    std::string error;
    httpd_handle_t server = nullptr;
};

SyncRuntime g_sync;

void notify_change()
{
    if (g_sync.on_change != nullptr) {
        g_sync.on_change();
    }
}

void add_cors_headers(httpd_req_t *req)
{
    httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");
    httpd_resp_set_hdr(req, "Cache-Control", "no-store");
}

esp_err_t send_json_string(httpd_req_t *req, const char *status,
                           const std::string &body)
{
    httpd_resp_set_status(req, status);
    add_cors_headers(req);
    httpd_resp_set_type(req, "application/json");
    return httpd_resp_send(req, body.c_str(), body.size());
}

esp_err_t send_error(httpd_req_t *req, const char *status,
                     const std::string &message)
{
    cJSON *root = cJSON_CreateObject();
    if (root == nullptr) {
        return send_json_string(req, status, "{\"ok\":false,\"error\":\"out of memory\"}");
    }
    cJSON_AddBoolToObject(root, "ok", false);
    cJSON_AddStringToObject(root, "error", message.c_str());
    char *printed = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    if (printed == nullptr) {
        return send_json_string(req, status, "{\"ok\":false,\"error\":\"out of memory\"}");
    }
    std::string body(printed);
    cJSON_free(printed);
    return send_json_string(req, status, body);
}

enum class BodyStatus {
    Ok,
    TooLarge,
    Error,
};

BodyStatus read_body(httpd_req_t *req, std::string &out, size_t limit)
{
    out.clear();
    const size_t total = req->content_len;
    if (total > limit) {
        return BodyStatus::TooLarge;
    }
    if (total == 0) {
        return BodyStatus::Ok;
    }
    out.resize(total);
    size_t received = 0;
    int timeouts = 0;
    while (received < total) {
        const int result = httpd_req_recv(req, out.data() + received,
                                          total - received);
        if (result > 0) {
            received += static_cast<size_t>(result);
            timeouts = 0;
            continue;
        }
        if (result == HTTPD_SOCK_ERR_TIMEOUT && ++timeouts < 3) {
            continue;
        }
        out.clear();
        return BodyStatus::Error;
    }
    return BodyStatus::Ok;
}

void close_connection_after_response(httpd_req_t *req)
{
    // The unread remainder of an oversized request would corrupt keep-alive
    // framing, so politely drop this one socket after the 413 response.
    httpd_sess_trigger_close(req->handle, httpd_req_to_sockfd(req));
}

// ---------------------------------------------------------------- handlers

esp_err_t ping_handler(httpd_req_t *req)
{
    const StickyStoreInfo info = sticky_store_info();
    cJSON *root = cJSON_CreateObject();
    if (root == nullptr) {
        return send_error(req, "500 Internal Server Error", "out of memory");
    }
    cJSON_AddBoolToObject(root, "ok", true);
    cJSON_AddStringToObject(root, "device", "sticky");
    cJSON_AddStringToObject(root, "firmware", SHIFEN_FIRMWARE_VERSION);
    cJSON_AddStringToObject(root, "packId", info.packId.c_str());
    cJSON_AddNumberToObject(root, "lastSyncAt", static_cast<double>(info.lastSyncAt));
    char *printed = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    if (printed == nullptr) {
        return send_error(req, "500 Internal Server Error", "out of memory");
    }
    std::string body(printed);
    cJSON_free(printed);
    return send_json_string(req, "200 OK", body);
}

esp_err_t pack_get_handler(httpd_req_t *req)
{
    if (!sticky_store_available()) {
        return send_error(req, "500 Internal Server Error",
                          "storage unavailable: " + sticky_store_info().lastError);
    }
    std::string pack;
    if (!sticky_store_get_pack(pack)) {
        return send_error(req, "404 Not Found", "no_pack: sync a study pack from the phone first");
    }
    return send_json_string(req, "200 OK", pack);
}

esp_err_t pack_post_handler(httpd_req_t *req)
{
    std::string body;
    const BodyStatus status = read_body(req, body, kShifenMaxPackBytes);
    if (status == BodyStatus::TooLarge) {
        esp_err_t result = send_error(
            req, "413 Payload Too Large",
            "pack_too_large: body exceeds 98304 bytes");
        close_connection_after_response(req);
        return result;
    }
    if (status == BodyStatus::Error) {
        esp_err_t result = send_error(req, "400 Bad Request",
                                      "could not read request body");
        close_connection_after_response(req);
        return result;
    }
    if (!sticky_store_available()) {
        return send_error(req, "500 Internal Server Error",
                          "storage unavailable: " + sticky_store_info().lastError);
    }
    StudyPack parsed;
    std::string error;
    if (!parse_study_pack(body.c_str(), body.size(), parsed, error)) {
        return send_error(req, "400 Bad Request", error);
    }
    const bool saved = sticky_store_replace_pack(
        body.c_str(), body.size(), parsed.packId, shifen_now_ms(), error);
    // Even a partial failure can have committed the pack slot (and the
    // in-memory pack) before the state write failed; let the UI reload.
    notify_change();
    if (!saved) {
        return send_error(req, "500 Internal Server Error", error);
    }
    cJSON *root = cJSON_CreateObject();
    if (root == nullptr) {
        return send_error(req, "500 Internal Server Error", "out of memory");
    }
    cJSON_AddBoolToObject(root, "ok", true);
    cJSON_AddStringToObject(root, "packId", parsed.packId.c_str());
    char *printed = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    if (printed == nullptr) {
        return send_error(req, "500 Internal Server Error", "out of memory");
    }
    std::string response(printed);
    cJSON_free(printed);
    return send_json_string(req, "200 OK", response);
}

esp_err_t results_get_handler(httpd_req_t *req)
{
    if (!sticky_store_available()) {
        return send_error(req, "500 Internal Server Error",
                          "storage unavailable: " + sticky_store_info().lastError);
    }
    std::string body;
    if (!sticky_store_results_json(body)) {
        return send_error(req, "500 Internal Server Error", "could not build results");
    }
    return send_json_string(req, "200 OK", body);
}

esp_err_t ack_post_handler(httpd_req_t *req)
{
    std::string body;
    const BodyStatus status = read_body(req, body, kAckMaxBytes);
    if (status == BodyStatus::TooLarge) {
        esp_err_t result = send_error(req, "413 Payload Too Large",
                                      "ack body too large");
        close_connection_after_response(req);
        return result;
    }
    if (status == BodyStatus::Error) {
        esp_err_t result = send_error(req, "400 Bad Request",
                                      "could not read request body");
        close_connection_after_response(req);
        return result;
    }
    if (!sticky_store_available()) {
        return send_error(req, "500 Internal Server Error",
                          "storage unavailable: " + sticky_store_info().lastError);
    }
    cJSON *root = cJSON_ParseWithLength(body.c_str(), body.size());
    if (root == nullptr || !cJSON_IsObject(root)) {
        cJSON_Delete(root);
        return send_error(req, "400 Bad Request", "invalid JSON: expected an object");
    }
    const cJSON *upto = cJSON_GetObjectItemCaseSensitive(root, "uptoSeq");
    const bool valid = cJSON_IsNumber(upto) && std::isfinite(upto->valuedouble) &&
                       upto->valuedouble >= 0 &&
                       std::floor(upto->valuedouble) == upto->valuedouble &&
                       upto->valuedouble <= 9007199254740992.0;
    if (!valid) {
        cJSON_Delete(root);
        return send_error(req, "400 Bad Request",
                          "uptoSeq must be a non-negative integer");
    }
    const double requested = upto->valuedouble;
    const uint32_t upto_seq = requested >= 4294967295.0
                                  ? 0xFFFFFFFFU
                                  : static_cast<uint32_t>(requested);
    cJSON_Delete(root);
    int removed = 0;
    std::string error;
    if (!sticky_store_ack(upto_seq, removed, error)) {
        return send_error(req, "500 Internal Server Error", error);
    }
    if (removed > 0) {
        notify_change();
    }
    return send_json_string(req, "200 OK", "{\"ok\":true}");
}

std::string build_root_html()
{
    std::string html;
    html.reserve(1400);
    html += "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">";
    html += "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">";
    html += "<title>ReinforcedExam 强化考试智能体 Sticky</title></head><body style=\"font-family:system-ui,sans-serif;max-width:620px;margin:36px auto;padding:0 20px;line-height:1.7\">";
    html += "<h1>ReinforcedExam 强化考试智能体 · Sticky</h1>";
    html += "<p>你已连上设备热点 <b>" + g_sync.ssid + "</b>。请回到手机上的「ReinforcedExam 强化考试智能体」单文件版，在「终端 → 与 Sticky 同步」点「与 Sticky 同步」。</p>";
    html += "<p>设备地址：<code>http://192.168.4.1</code></p>";
    html += "<h2>HTTP API</h2><ul>";
    html += "<li><code>GET /api/ping</code> — 设备状态</li>";
    html += "<li><code>GET /api/pack</code>, <code>POST /api/pack</code> — 最近学习包</li>";
    html += "<li><code>GET /api/results</code> — 待回传的记忆确认</li>";
    html += "<li><code>POST /api/results/ack</code> — 确认已合并的结果 <code>{\"uptoSeq\":N}</code></li>";
    html += "</ul><p>热点密码显示在设备「记录」页。所有接口均为本机热点内的 JSON 接口，无需互联网。</p>";
    html += "</body></html>";
    return html;
}

esp_err_t root_get_handler(httpd_req_t *req)
{
    const std::string html = build_root_html();
    httpd_resp_set_status(req, "200 OK");
    httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");
    httpd_resp_set_type(req, "text/html; charset=utf-8");
    return httpd_resp_send(req, html.c_str(), html.size());
}

esp_err_t options_handler(httpd_req_t *req)
{
    httpd_resp_set_status(req, "204 No Content");
    httpd_resp_set_hdr(req, "Access-Control-Allow-Origin", "*");
    httpd_resp_set_hdr(req, "Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    httpd_resp_set_hdr(req, "Access-Control-Allow-Headers", "Content-Type");
    httpd_resp_set_hdr(req, "Access-Control-Max-Age", "600");
    return httpd_resp_send(req, nullptr, 0);
}

esp_err_t fallback_handler(httpd_req_t *req)
{
    std::string path(req->uri);
    const size_t query = path.find('?');
    if (query != std::string::npos) {
        path.resize(query);
    }
    const bool known = path == "/" || path == "/api/ping" || path == "/api/pack" ||
                       path == "/api/results" || path == "/api/results/ack";
    if (known) {
        return send_error(req, "405 Method Not Allowed", "method not allowed");
    }
    return send_error(req, "404 Not Found", "not found");
}

// ------------------------------------------------------------------ setup

const char kPasswordAlphabet[] =
    "ABCDEFGHJKLMNPQRSTUVWXYZ23456789abcdefghijkmnpqrstuvwxyz";

std::string generate_password()
{
    uint8_t random_bytes[16] = {};
    esp_fill_random(random_bytes, sizeof(random_bytes));
    const size_t alphabet = sizeof(kPasswordAlphabet) - 1;
    std::string password;
    for (size_t i = 0; i < 8; ++i) {
        password.push_back(kPasswordAlphabet[random_bytes[i] % alphabet]);
    }
    return password;
}

bool valid_password(const std::string &password)
{
    if (password.size() != 8) {
        return false;
    }
    for (const char ch : password) {
        if (std::strchr(kPasswordAlphabet, ch) == nullptr || ch == '\0') {
            return false;
        }
    }
    return true;
}

// Deterministic fallback used only if NVS is unavailable, so the hotspot is
// still protected and the password can be shown on the Records page.
std::string derive_password(const uint8_t mac[6])
{
    uint32_t state = 2166136261U;
    for (int i = 0; i < 6; ++i) {
        state = (state ^ mac[i]) * 16777619U;
    }
    const size_t alphabet = sizeof(kPasswordAlphabet) - 1;
    std::string password;
    for (int i = 0; i < 8; ++i) {
        state = state * 1664525U + 1013904223U;
        password.push_back(kPasswordAlphabet[(state >> 16) % alphabet]);
    }
    return password;
}

// Returns true when the password is persistent in NVS; `out` is always set.
bool load_or_create_password(const uint8_t mac[6], std::string &out)
{
    nvs_handle_t handle = 0;
    if (nvs_open("shifen", NVS_READWRITE, &handle) != ESP_OK) {
        out = derive_password(mac);
        return false;
    }
    char buffer[32] = {};
    size_t length = sizeof(buffer);
    if (nvs_get_str(handle, "ap_pass", buffer, &length) == ESP_OK) {
        std::string stored(buffer);
        if (valid_password(stored)) {
            nvs_close(handle);
            out = stored;
            return true;
        }
    }
    const std::string generated = generate_password();
    esp_err_t result = nvs_set_str(handle, "ap_pass", generated.c_str());
    if (result == ESP_OK) {
        result = nvs_commit(handle);
    }
    nvs_close(handle);
    out = generated;
    if (result != ESP_OK) {
        ESP_LOGW(kTag, "could not persist AP password: %s", esp_err_to_name(result));
        return false;
    }
    return true;
}

bool register_handler(httpd_handle_t server, const char *uri,
                      httpd_method_t method,
                      esp_err_t (*handler)(httpd_req_t *))
{
    httpd_uri_t item = {};
    item.uri = uri;
    item.method = method;
    item.handler = handler;
    item.user_ctx = nullptr;
    const esp_err_t result = httpd_register_uri_handler(server, &item);
    if (result != ESP_OK) {
        ESP_LOGE(kTag, "register %s failed: %s", uri, esp_err_to_name(result));
        return false;
    }
    return true;
}

esp_err_t start_http_server()
{
    httpd_config_t config = HTTPD_DEFAULT_CONFIG();
    config.stack_size = 16384;
    config.max_uri_handlers = 20;
    config.max_resp_headers = 16;
    config.lru_purge_enable = true;
    config.uri_match_fn = httpd_uri_match_wildcard;
    config.recv_wait_timeout = 8;
    config.send_wait_timeout = 8;
    config.max_open_sockets = 4;
    config.backlog_conn = 4;

    httpd_handle_t server = nullptr;
    esp_err_t result = httpd_start(&server, &config);
    if (result != ESP_OK) {
        return result;
    }
    g_sync.server = server;
    bool registered = true;
    registered &= register_handler(server, "/api/ping", HTTP_GET, ping_handler);
    registered &= register_handler(server, "/api/pack", HTTP_GET, pack_get_handler);
    registered &= register_handler(server, "/api/pack", HTTP_POST, pack_post_handler);
    registered &= register_handler(server, "/api/results", HTTP_GET,
                                   results_get_handler);
    registered &= register_handler(server, "/api/results/ack", HTTP_POST,
                                   ack_post_handler);
    registered &= register_handler(server, "/", HTTP_GET, root_get_handler);
    // Preflight and unmatched routes. Exact handlers above are registered
    // first so they take precedence for their methods.
    registered &= register_handler(server, "/*", HTTP_OPTIONS, options_handler);
    for (httpd_method_t method : {HTTP_GET, HTTP_POST, HTTP_PUT, HTTP_DELETE,
                                  HTTP_PATCH}) {
        registered &= register_handler(server, "/*", method, fallback_handler);
    }
    if (!registered) {
        httpd_stop(server);
        g_sync.server = nullptr;
        return ESP_FAIL;
    }
    return ESP_OK;
}

}  // namespace

esp_err_t shifen_sync_start(ShifenSyncCallback on_change)
{
    g_sync = SyncRuntime();
    g_sync.on_change = on_change;

    uint8_t mac[6] = {};
    if (esp_read_mac(mac, ESP_MAC_WIFI_STA) != ESP_OK) {
        for (int i = 0; i < 6; ++i) {
            mac[i] = static_cast<uint8_t>(esp_random() & 0xFF);
        }
    }
    char suffix[16] = {};
    std::snprintf(suffix, sizeof(suffix), "%02X%02X", mac[4], mac[5]);
    g_sync.ssid = std::string("Shifen-Sticky-") + suffix;

    esp_err_t result = nvs_flash_init();
    if (result == ESP_ERR_NVS_NO_FREE_PAGES ||
        result == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        if (nvs_flash_erase() == ESP_OK) {
            result = nvs_flash_init();
        }
    }
    const bool nvs_ok = result == ESP_OK;
    if (!nvs_ok) {
        ESP_LOGW(kTag, "NVS unavailable (%s); using non-persistent AP password",
                 esp_err_to_name(result));
    }
    if (!load_or_create_password(mac, g_sync.password)) {
        ESP_LOGW(kTag, "AP password is not persisted");
    }

    esp_err_t err = esp_netif_init();
    if (err != ESP_OK && err != ESP_ERR_INVALID_STATE) {
        g_sync.error = std::string("netif init failed: ") + esp_err_to_name(err);
        ESP_LOGE(kTag, "%s", g_sync.error.c_str());
        return err;
    }
    err = esp_event_loop_create_default();
    if (err != ESP_OK && err != ESP_ERR_INVALID_STATE) {
        g_sync.error = std::string("event loop failed: ") + esp_err_to_name(err);
        ESP_LOGE(kTag, "%s", g_sync.error.c_str());
        return err;
    }
    if (esp_netif_create_default_wifi_ap() == nullptr) {
        g_sync.error = "could not create the default Wi-Fi AP netif";
        ESP_LOGE(kTag, "%s", g_sync.error.c_str());
        return ESP_FAIL;
    }

    wifi_init_config_t wifi_init = WIFI_INIT_CONFIG_DEFAULT();
    err = esp_wifi_init(&wifi_init);
    if (err == ESP_OK) {
        err = esp_wifi_set_storage(WIFI_STORAGE_RAM);
    }
    if (err == ESP_OK) {
        err = esp_wifi_set_mode(WIFI_MODE_AP);
    }
    if (err != ESP_OK) {
        g_sync.error = std::string("wifi init failed: ") + esp_err_to_name(err);
        ESP_LOGE(kTag, "%s", g_sync.error.c_str());
        return err;
    }
    wifi_config_t wifi_config = {};
    std::memcpy(wifi_config.ap.ssid, g_sync.ssid.data(), g_sync.ssid.size());
    wifi_config.ap.ssid_len = static_cast<uint8_t>(g_sync.ssid.size());
    std::memcpy(wifi_config.ap.password, g_sync.password.data(),
                g_sync.password.size());
    wifi_config.ap.channel = 1;
    wifi_config.ap.authmode = WIFI_AUTH_WPA2_PSK;
    wifi_config.ap.max_connection = 2;
    wifi_config.ap.pmf_cfg.required = false;
    err = esp_wifi_set_config(WIFI_IF_AP, &wifi_config);
    if (err == ESP_OK) {
        err = esp_wifi_start();
    }
    if (err != ESP_OK) {
        g_sync.error = std::string("wifi start failed: ") + esp_err_to_name(err);
        ESP_LOGE(kTag, "%s", g_sync.error.c_str());
        return err;
    }
    g_sync.wifi_started = true;

    err = start_http_server();
    if (err != ESP_OK) {
        g_sync.error = std::string("http server start failed: ") + esp_err_to_name(err);
        ESP_LOGE(kTag, "%s", g_sync.error.c_str());
        return err;
    }
    g_sync.server_started = true;
    g_sync.error.clear();
    ESP_LOGI(kTag, "SoftAP ready: ssid=%s, url=http://192.168.4.1", g_sync.ssid.c_str());
    return ESP_OK;
}

ShifenSyncInfo shifen_sync_info()
{
    ShifenSyncInfo info;
    info.wifi_started = g_sync.wifi_started;
    info.server_started = g_sync.server_started;
    info.ssid = g_sync.ssid;
    info.password = g_sync.password;
    info.last_error = g_sync.error;
    return info;
}
