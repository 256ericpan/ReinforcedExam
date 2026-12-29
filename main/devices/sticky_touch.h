#pragma once

#include "esp_err.h"

// Powers and initializes GT911, then starts the lightweight polling task.
esp_err_t sticky_touch_init();

// Pauses polling and waits for acknowledgement before deep sleep. The task is
// retained; sticky_touch_init() resumes it if sleep preparation fails.
esp_err_t sticky_touch_stop();

// Optional tap hook for the ReinforcedExam 强化考试智能体 app. Called from the touch polling task when
// a touch is released without becoming a horizontal swipe; x/y are the
// official display coordinates (800x480 logical UI). The callback must be
// short and must not block (e.g. post to a queue).
using StickyTouchTapHandler = void (*)(uint16_t x, uint16_t y);
void sticky_touch_set_tap_callback(StickyTouchTapHandler handler);
