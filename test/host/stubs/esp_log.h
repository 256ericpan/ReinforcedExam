#pragma once
#include <stdio.h>

// Host stub: print warnings/errors only, keep host test output readable.
#define ESP_LOGE(tag, fmt, ...) \
    do { fprintf(stderr, "E %s: " fmt "\n", tag, ##__VA_ARGS__); } while (0)
#define ESP_LOGW(tag, fmt, ...) \
    do { fprintf(stderr, "W %s: " fmt "\n", tag, ##__VA_ARGS__); } while (0)
#define ESP_LOGI(tag, fmt, ...) do { } while (0)
#define ESP_LOGD(tag, fmt, ...) do { } while (0)
