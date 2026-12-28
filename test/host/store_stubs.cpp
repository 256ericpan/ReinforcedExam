// Host-side simulation of the ESP-IDF partition API: a 512 KiB NOR-flash
// buffer. Writes can only clear bits, erases set 0xFF, and offsets/sizes must
// be 4-byte aligned. Persisting this buffer to a file between test processes
// models a reboot.
#include "esp_partition.h"
#include "freertos/semphr.h"

#include <cstdio>
#include <cstring>

uint8_t g_host_flash[kHostFlashSize];

static esp_partition_t g_shifen = {
    ESP_PARTITION_TYPE_DATA, static_cast<esp_partition_subtype_t>(0x40),
    0x410000, kHostFlashSize, "shifen"};

extern "C" const char *esp_err_to_name(esp_err_t code)
{
    return code == ESP_OK ? "ESP_OK" : "ESP_ERR_HOST_STUB";
}

extern "C" const esp_partition_t *esp_partition_find_first(
    esp_partition_type_t type, esp_partition_subtype_t subtype, const char *label)
{
    if (type == ESP_PARTITION_TYPE_DATA && static_cast<int>(subtype) == 0x40 &&
        label != nullptr && std::strcmp(label, "shifen") == 0) {
        return &g_shifen;
    }
    return nullptr;
}

extern "C" esp_err_t esp_partition_read(const esp_partition_t *partition,
                                        size_t src_offset, void *dst, size_t size)
{
    if (partition == nullptr || dst == nullptr ||
        src_offset + size > kHostFlashSize) {
        return ESP_ERR_INVALID_ARG;
    }
    std::memcpy(dst, g_host_flash + src_offset, size);
    return ESP_OK;
}

extern "C" esp_err_t esp_partition_write(const esp_partition_t *partition,
                                         size_t dst_offset, const void *src,
                                         size_t size)
{
    if (partition == nullptr || src == nullptr ||
        dst_offset + size > kHostFlashSize) {
        return ESP_ERR_INVALID_ARG;
    }
    if ((dst_offset % 4U) != 0U || (size % 4U) != 0U) {
        std::fprintf(stderr, "unaligned flash write: off=%zu size=%zu\n",
                     dst_offset, size);
        return ESP_ERR_INVALID_ARG;
    }
    const uint8_t *bytes = static_cast<const uint8_t *>(src);
    for (size_t i = 0; i < size; ++i) {
        g_host_flash[dst_offset + i] &= bytes[i];  // NOR flash clears bits only
    }
    return ESP_OK;
}

extern "C" esp_err_t esp_partition_erase_range(const esp_partition_t *partition,
                                               size_t offset, size_t size)
{
    if (partition == nullptr || offset + size > kHostFlashSize ||
        (offset % 4096U) != 0U || (size % 4096U) != 0U) {
        return ESP_ERR_INVALID_ARG;
    }
    std::memset(g_host_flash + offset, 0xFF, size);
    return ESP_OK;
}

SemaphoreHandle_t xSemaphoreCreateMutex()
{
    static int dummy_mutex = 1;
    return &dummy_mutex;
}

int xSemaphoreTake(SemaphoreHandle_t, TickType_t)
{
    return pdTRUE;
}

int xSemaphoreGive(SemaphoreHandle_t)
{
    return pdTRUE;
}
