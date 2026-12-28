#pragma once

#include <cstdint>

// Device timestamps are used only for display (deviceAt / lastSyncAt); the
// phone is the only authority for Ebbinghaus scheduling. Values are epoch
// milliseconds. If the PCF8563 RTC is readable and valid we use it; otherwise
// the caller falls back to the firmware build timestamp (approximate, UTC).
void shifen_time_set_from_fields(int year, int month, int day, int hour,
                                 int minute, int second);
void shifen_time_use_build_timestamp();
int64_t shifen_now_ms();
const char *shifen_time_source();
