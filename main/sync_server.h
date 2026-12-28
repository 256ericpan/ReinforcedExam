#pragma once

#include <string>

#include "esp_err.h"

// SoftAP + HTTP JSON API for syncing packs with the phone.
// SSID: Shifen-Sticky-XXXX (last two MAC bytes), WPA2 password: 8 chars
// persisted in NVS (regenerated only if that namespace is lost).
// The callback runs in the HTTP server task and must not block; it only
// signals the UI task that the store changed.

using ShifenSyncCallback = void (*)();

struct ShifenSyncInfo {
    bool wifi_started = false;
    bool server_started = false;
    std::string ssid;
    std::string password;
    std::string last_error;
};

// Initializes NVS, SoftAP at 192.168.4.1 and the HTTP server on port 80.
// Failure is reported, never fatal: the UI keeps working offline.
esp_err_t shifen_sync_start(ShifenSyncCallback on_change);
ShifenSyncInfo shifen_sync_info();
