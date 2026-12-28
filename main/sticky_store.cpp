#include "sticky_store.h"

#include <algorithm>
#include <cstring>
#include <string>
#include <utility>
#include <vector>

#include "cJSON.h"
#include "esp_log.h"
#include "esp_partition.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "study_pack.h"

namespace {

constexpr char kTag[] = "shifen_store";

constexpr size_t kSectorSize = 4096;
constexpr size_t kHeaderSize = 32;
constexpr size_t kPackSlotSize = 0x1A000;   // 106,496 bytes
constexpr size_t kStateSlotSize = 0x10000;  // 64 KiB
constexpr size_t kPackSlotA = 0;
constexpr size_t kPackSlotB = kPackSlotSize;
constexpr size_t kStateSlotA = 2U * kPackSlotSize;               // 0x34000
constexpr size_t kStateSlotB = kStateSlotA + kStateSlotSize;     // 0x44000
constexpr size_t kPartitionRequired = kStateSlotB + kStateSlotSize;  // 0x54000
constexpr uint32_t kMagicPack = 0x314B5053U;   // "SPK1"
constexpr uint32_t kMagicState = 0x31545353U;  // "SST1"
constexpr uint16_t kVersion = 1;
constexpr uint16_t kKindPack = 1;
constexpr uint16_t kKindState = 2;
constexpr size_t kMaxSuppressedStored = 256;
constexpr size_t kMaxEventsStored = 512;

#pragma pack(push, 1)
struct SlotHeader {
    uint32_t magic;
    uint16_t version;
    uint16_t kind;
    uint32_t length;
    uint32_t crc32;
    uint32_t generation;
    uint32_t reserved;
    uint32_t reserved2;
};
#pragma pack(pop)
static_assert(sizeof(SlotHeader) == 28, "unexpected header padding");

struct PersistedState {
    std::string pack_id;
    uint32_t next_seq = 1;
    int64_t last_sync_at = 0;
    std::vector<std::string> suppressed;
    std::vector<StoredEvent> events;
};

struct StoreRuntime {
    SemaphoreHandle_t mutex = nullptr;
    const esp_partition_t *partition = nullptr;
    bool available = false;

    bool has_pack = false;
    std::string pack_json;
    std::string pack_id;  // derived from the stored pack JSON
    int pack_slot = -1;
    uint32_t pack_generation = 0;

    PersistedState state;
    int state_slot = -1;
    uint32_t state_generation = 0;

    std::string last_error;
};

StoreRuntime g_store;

struct Guard {
    explicit Guard(SemaphoreHandle_t mutex) : mutex_(mutex) {
        if (mutex_ != nullptr) {
            xSemaphoreTake(mutex_, portMAX_DELAY);
        }
    }
    ~Guard() {
        if (mutex_ != nullptr) {
            xSemaphoreGive(mutex_);
        }
    }
    Guard(const Guard &) = delete;
    Guard &operator=(const Guard &) = delete;
private:
    SemaphoreHandle_t mutex_;
};

uint32_t crc32_update(uint32_t crc, const uint8_t *data, size_t length)
{
    crc = ~crc;
    for (size_t i = 0; i < length; ++i) {
        crc ^= data[i];
        for (int bit = 0; bit < 8; ++bit) {
            crc = (crc >> 1) ^ (0xEDB88320U & (0U - (crc & 1U)));
        }
    }
    return ~crc;
}

uint32_t crc32_bytes(const uint8_t *data, size_t length)
{
    return crc32_update(0, data, length);
}

size_t slot_offset_for(bool pack, int index)
{
    return pack ? (index == 0 ? kPackSlotA : kPackSlotB)
                : (index == 0 ? kStateSlotA : kStateSlotB);
}

struct LoadedSlot {
    bool valid = false;
    uint32_t generation = 0;
    std::vector<uint8_t> payload;
};

LoadedSlot load_slot(const esp_partition_t *partition, size_t offset,
                     size_t slot_size, uint32_t expected_magic, uint16_t kind)
{
    LoadedSlot result;
    SlotHeader header = {};
    if (esp_partition_read(partition, offset, &header, sizeof(header)) != ESP_OK) {
        return result;
    }
    if (header.magic != expected_magic || header.version != kVersion ||
        header.kind != kind) {
        return result;
    }
    if (header.length == 0 || header.length > slot_size - kHeaderSize) {
        return result;
    }
    result.payload.resize(header.length);
    if (esp_partition_read(partition, offset + kHeaderSize, result.payload.data(),
                           header.length) != ESP_OK) {
        return result;
    }
    if (crc32_bytes(result.payload.data(), result.payload.size()) != header.crc32) {
        ESP_LOGW(kTag, "record CRC mismatch at 0x%x; ignoring slot", (unsigned)offset);
        return result;
    }
    result.valid = true;
    result.generation = header.generation;
    return result;
}

bool write_record(const esp_partition_t *partition, size_t offset,
                  size_t slot_size, uint32_t magic, uint16_t kind,
                  uint32_t generation, const uint8_t *payload, size_t length,
                  std::string &error)
{
    if (length == 0 || length + kHeaderSize > slot_size) {
        error = "record too large for its slot";
        return false;
    }
    if (generation == 0) {
        generation = 1;
    }
    esp_err_t err = esp_partition_erase_range(partition, offset, slot_size);
    if (err != ESP_OK) {
        error = std::string("flash erase failed: ") + esp_err_to_name(err);
        return false;
    }
    // Payload first, header last. Chunks are zero-padded to a 4-byte boundary;
    // the header length and CRC always cover only the real payload.
    std::vector<uint8_t> chunk(kSectorSize);
    size_t written = 0;
    while (written < length) {
        const size_t piece = std::min(kSectorSize, length - written);
        std::memset(chunk.data(), 0, chunk.size());
        std::memcpy(chunk.data(), payload + written, piece);
        const size_t write_size = (piece + 3U) & ~static_cast<size_t>(3U);
        err = esp_partition_write(partition, offset + kHeaderSize + written,
                                  chunk.data(), write_size);
        if (err != ESP_OK) {
            error = std::string("flash write failed: ") + esp_err_to_name(err);
            return false;
        }
        written += piece;
    }
    SlotHeader header = {};
    header.magic = magic;
    header.version = kVersion;
    header.kind = kind;
    header.length = static_cast<uint32_t>(length);
    header.crc32 = crc32_bytes(payload, length);
    header.generation = generation;
    uint8_t header_bytes[kHeaderSize] = {};
    std::memcpy(header_bytes, &header, sizeof(header));
    err = esp_partition_write(partition, offset, header_bytes, kHeaderSize);
    if (err != ESP_OK) {
        error = std::string("header write failed: ") + esp_err_to_name(err);
        return false;
    }
    return true;
}

bool build_state_json(const PersistedState &state, std::string &out,
                      std::string &error)
{
    cJSON *root = cJSON_CreateObject();
    if (root == nullptr) {
        error = "out of memory";
        return false;
    }
    cJSON_AddNumberToObject(root, "v", 1);
    cJSON_AddNumberToObject(root, "nextSeq", static_cast<double>(state.next_seq));
    cJSON_AddStringToObject(root, "packId", state.pack_id.c_str());
    cJSON_AddNumberToObject(root, "lastSyncAt",
                            static_cast<double>(state.last_sync_at));
    cJSON *suppressed = cJSON_AddArrayToObject(root, "suppressed");
    for (const std::string &id : state.suppressed) {
        cJSON_AddItemToArray(suppressed, cJSON_CreateString(id.c_str()));
    }
    cJSON *events = cJSON_AddArrayToObject(root, "events");
    bool ok = true;
    for (const StoredEvent &event : state.events) {
        cJSON *item = cJSON_ParseWithLength(event.json.c_str(), event.json.size());
        if (item == nullptr) {
            ok = false;
            error = "stored event is not valid JSON";
            break;
        }
        cJSON_AddItemToArray(events, item);
    }
    if (!ok) {
        cJSON_Delete(root);
        return false;
    }
    char *printed = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    if (printed == nullptr) {
        error = "out of memory serializing state";
        return false;
    }
    out.assign(printed, std::strlen(printed));
    cJSON_free(printed);
    return true;
}

bool parse_state_json(const uint8_t *data, size_t length, PersistedState &out)
{
    cJSON *root = cJSON_ParseWithLength(reinterpret_cast<const char *>(data),
                                        length);
    if (root == nullptr) {
        return false;
    }
    bool ok = false;
    PersistedState state;
    do {
        if (!cJSON_IsObject(root)) {
            break;
        }
        const cJSON *version = cJSON_GetObjectItemCaseSensitive(root, "v");
        if (!cJSON_IsNumber(version) || version->valuedouble != 1.0) {
            break;
        }
        const cJSON *next_seq = cJSON_GetObjectItemCaseSensitive(root, "nextSeq");
        if (cJSON_IsNumber(next_seq) && next_seq->valuedouble >= 1.0) {
            const double value = next_seq->valuedouble;
            state.next_seq = value >= 4294967295.0
                                 ? 4294967295U
                                 : static_cast<uint32_t>(value);
        }
        const cJSON *pack_id = cJSON_GetObjectItemCaseSensitive(root, "packId");
        if (cJSON_IsString(pack_id) && pack_id->valuestring != nullptr) {
            state.pack_id.assign(pack_id->valuestring);
            if (state.pack_id.size() > 160) {
                state.pack_id.resize(160);
            }
        }
        const cJSON *last_sync = cJSON_GetObjectItemCaseSensitive(root, "lastSyncAt");
        if (cJSON_IsNumber(last_sync)) {
            state.last_sync_at = static_cast<int64_t>(last_sync->valuedouble);
        }
        const cJSON *suppressed = cJSON_GetObjectItemCaseSensitive(root, "suppressed");
        if (cJSON_IsArray(suppressed)) {
            const int count = cJSON_GetArraySize(suppressed);
            for (int i = 0; i < count &&
                            state.suppressed.size() < kMaxSuppressedStored; ++i) {
                const cJSON *item = cJSON_GetArrayItem(suppressed, i);
                if (cJSON_IsString(item) && item->valuestring != nullptr &&
                    item->valuestring[0] != '\0') {
                    state.suppressed.emplace_back(item->valuestring);
                }
            }
        }
        const cJSON *events = cJSON_GetObjectItemCaseSensitive(root, "events");
        uint32_t max_seq = 0;
        if (cJSON_IsArray(events)) {
            const int count = cJSON_GetArraySize(events);
            for (int i = 0; i < count && state.events.size() < kMaxEventsStored; ++i) {
                const cJSON *item = cJSON_GetArrayItem(events, i);
                if (!cJSON_IsObject(item)) {
                    continue;
                }
                const cJSON *seq = cJSON_GetObjectItemCaseSensitive(item, "seq");
                if (!cJSON_IsNumber(seq) || seq->valuedouble < 1.0) {
                    continue;
                }
                StoredEvent event;
                event.seq = static_cast<uint32_t>(seq->valuedouble);
                char *printed = cJSON_PrintUnformatted(item);
                if (printed == nullptr) {
                    continue;
                }
                event.json.assign(printed);
                cJSON_free(printed);
                max_seq = std::max(max_seq, event.seq);
                state.events.push_back(std::move(event));
            }
        }
        std::sort(state.events.begin(), state.events.end(),
                  [](const StoredEvent &a, const StoredEvent &b) {
                      return a.seq < b.seq;
                  });
        if (max_seq != 0 && max_seq < 0xFFFFFFFFU &&
            state.next_seq <= max_seq) {
            state.next_seq = max_seq + 1U;
        }
        ok = true;
    } while (false);
    cJSON_Delete(root);
    if (ok) {
        out = std::move(state);
    }
    return ok;
}

bool parse_pack_id(const std::vector<uint8_t> &payload, std::string &out)
{
    cJSON *root = cJSON_ParseWithLength(
        reinterpret_cast<const char *>(payload.data()), payload.size());
    if (root == nullptr) {
        return false;
    }
    bool ok = false;
    const cJSON *pack_id = cJSON_GetObjectItemCaseSensitive(root, "packId");
    if (cJSON_IsString(pack_id) && pack_id->valuestring != nullptr &&
        pack_id->valuestring[0] != '\0') {
        out.assign(pack_id->valuestring);
        if (out.size() <= 160) {
            ok = true;
        } else {
            out.clear();
        }
    }
    cJSON_Delete(root);
    return ok;
}

bool commit_state_locked(const PersistedState &next, std::string &error)
{
    std::string json;
    if (!build_state_json(next, json, error)) {
        return false;
    }
    if (json.size() > kStickyMaxStateBytes) {
        error = "result queue capacity exceeded; sync with the phone first";
        return false;
    }
    const int target = g_store.state_slot == 0 ? 1 : 0;
    const uint32_t generation =
        g_store.state_generation == 0xFFFFFFFFU ? 1U : g_store.state_generation + 1U;
    if (!write_record(g_store.partition, slot_offset_for(false, target),
                      kStateSlotSize, kMagicState, kKindState, generation,
                      reinterpret_cast<const uint8_t *>(json.data()), json.size(),
                      error)) {
        return false;
    }
    g_store.state = next;
    g_store.state_slot = target;
    g_store.state_generation = generation;
    g_store.last_error.clear();
    return true;
}

bool suppressed_contains(const std::vector<std::string> &ids, const std::string &id)
{
    return std::find(ids.begin(), ids.end(), id) != ids.end();
}

}  // namespace

esp_err_t sticky_store_init()
{
    if (g_store.mutex == nullptr) {
        g_store.mutex = xSemaphoreCreateMutex();
        if (g_store.mutex == nullptr) {
            return ESP_ERR_NO_MEM;
        }
    }
    Guard guard(g_store.mutex);
    if (g_store.partition != nullptr) {
        return ESP_OK;
    }
    const esp_partition_t *partition = esp_partition_find_first(
        ESP_PARTITION_TYPE_DATA, static_cast<esp_partition_subtype_t>(0x40),
        "shifen");
    if (partition == nullptr) {
        g_store.last_error = "data partition 'shifen' not found";
        ESP_LOGE(kTag, "%s", g_store.last_error.c_str());
        return ESP_ERR_NOT_FOUND;
    }
    if (partition->size < kPartitionRequired) {
        g_store.last_error = "data partition 'shifen' is too small";
        ESP_LOGE(kTag, "%s (%u bytes)", g_store.last_error.c_str(),
                 (unsigned)partition->size);
        return ESP_ERR_INVALID_SIZE;
    }
    g_store.partition = partition;
    g_store.available = true;
    g_store.last_error.clear();

    // ---- latest valid pack (fall back to the other slot if a newer one is
    // unreadable) -----------------------------------------------------------
    LoadedSlot pack_slots[2] = {
        load_slot(partition, kPackSlotA, kPackSlotSize, kMagicPack, kKindPack),
        load_slot(partition, kPackSlotB, kPackSlotSize, kMagicPack, kKindPack),
    };
    int order[2] = {0, 1};
    if (pack_slots[1].generation > pack_slots[0].generation) {
        order[0] = 1;
        order[1] = 0;
    }
    std::string pack_id;
    for (int index : order) {
        if (!pack_slots[index].valid) {
            continue;
        }
        if (!parse_pack_id(pack_slots[index].payload, pack_id)) {
            ESP_LOGW(kTag, "pack slot %d is not a valid pack; trying next", index);
            pack_id.clear();
            continue;
        }
        g_store.has_pack = true;
        g_store.pack_json.assign(
            reinterpret_cast<const char *>(pack_slots[index].payload.data()),
            pack_slots[index].payload.size());
        g_store.pack_id = pack_id;
        g_store.pack_slot = index;
        g_store.pack_generation = pack_slots[index].generation;
        break;
    }

    // ---- result state ------------------------------------------------------
    LoadedSlot state_slots[2] = {
        load_slot(partition, kStateSlotA, kStateSlotSize, kMagicState, kKindState),
        load_slot(partition, kStateSlotB, kStateSlotSize, kMagicState, kKindState),
    };
    int state_order[2] = {0, 1};
    if (state_slots[1].generation > state_slots[0].generation) {
        state_order[0] = 1;
        state_order[1] = 0;
    }
    PersistedState state;
    bool have_state = false;
    for (int index : state_order) {
        if (!state_slots[index].valid) {
            continue;
        }
        if (!parse_state_json(state_slots[index].payload.data(),
                              state_slots[index].payload.size(), state)) {
            ESP_LOGW(kTag, "state slot %d is not valid state; trying next", index);
            continue;
        }
        g_store.state_slot = index;
        g_store.state_generation = state_slots[index].generation;
        have_state = true;
        break;
    }
    if (!have_state) {
        state = PersistedState();
    }

    // Reconcile the two independent A/B records. If the state still talks
    // about a different pack, only the per-pack suppression resets.
    if (g_store.has_pack) {
        if (state.pack_id != g_store.pack_id) {
            state.pack_id = g_store.pack_id;
            state.suppressed.clear();
        }
    } else {
        state.pack_id.clear();
        state.suppressed.clear();
    }
    g_store.state = std::move(state);

    if (g_store.has_pack && !have_state) {
        std::string why;
        if (!commit_state_locked(g_store.state, why)) {
            g_store.last_error = "initial state save failed: " + why;
            ESP_LOGW(kTag, "%s", g_store.last_error.c_str());
        }
    }

    ESP_LOGI(kTag,
             "ready: pack=%d (%u bytes, slot %d, gen %u), events=%u, nextSeq=%u, suppressed=%u, stateSlot=%d",
             g_store.has_pack, (unsigned)g_store.pack_json.size(),
             g_store.pack_slot, (unsigned)g_store.pack_generation,
             (unsigned)g_store.state.events.size(),
             (unsigned)g_store.state.next_seq,
             (unsigned)g_store.state.suppressed.size(), g_store.state_slot);
    return ESP_OK;
}

bool sticky_store_available()
{
    if (g_store.mutex == nullptr) {
        return false;
    }
    Guard guard(g_store.mutex);
    return g_store.available;
}

StickyStoreInfo sticky_store_info()
{
    StickyStoreInfo info;
    if (g_store.mutex == nullptr) {
        info.lastError = "store not initialized";
        return info;
    }
    Guard guard(g_store.mutex);
    info.available = g_store.available;
    info.hasPack = g_store.has_pack;
    info.lastError = g_store.last_error;
    info.packId = g_store.has_pack ? g_store.pack_id : std::string();
    info.lastSyncAt = g_store.state.last_sync_at;
    info.pendingEvents = static_cast<uint32_t>(g_store.state.events.size());
    info.lastSeq = g_store.state.next_seq > 0 ? g_store.state.next_seq - 1U : 0U;
    info.packGeneration = g_store.pack_generation;
    info.stateGeneration = g_store.state_generation;
    return info;
}

bool sticky_store_get_snapshot(StickySnapshot &out)
{
    if (g_store.mutex == nullptr) {
        return false;
    }
    Guard guard(g_store.mutex);
    out = StickySnapshot();
    out.hasPack = g_store.has_pack;
    out.packJson = g_store.pack_json;
    out.packId = g_store.has_pack ? g_store.pack_id : std::string();
    out.nextSeq = g_store.state.next_seq;
    out.lastSeq = g_store.state.next_seq > 0 ? g_store.state.next_seq - 1U : 0U;
    out.lastSyncAt = g_store.state.last_sync_at;
    out.suppressed = g_store.state.suppressed;
    out.events = g_store.state.events;
    out.lastError = g_store.last_error;
    return g_store.available;
}

bool sticky_store_get_pack(std::string &out_json)
{
    if (g_store.mutex == nullptr) {
        return false;
    }
    Guard guard(g_store.mutex);
    if (!g_store.available || !g_store.has_pack) {
        return false;
    }
    out_json = g_store.pack_json;
    return true;
}

bool sticky_store_replace_pack(const char *json, size_t len,
                               const std::string &pack_id, int64_t now_ms,
                               std::string &error)
{
    error.clear();
    if (g_store.mutex == nullptr) {
        error = "store not initialized";
        return false;
    }
    Guard guard(g_store.mutex);
    if (!g_store.available) {
        error = "storage unavailable: " + g_store.last_error;
        return false;
    }
    if (json == nullptr || len == 0) {
        error = "empty pack";
        return false;
    }
    if (len > kShifenMaxPackBytes) {
        error = "pack too large";
        return false;
    }
    if (len + kHeaderSize > kPackSlotSize) {
        error = "pack does not fit in the data partition";
        return false;
    }
    if (pack_id.empty() || pack_id.size() > 160) {
        error = "invalid packId";
        return false;
    }

    const int target = g_store.pack_slot == 0 ? 1 : 0;
    const uint32_t generation =
        g_store.pack_generation == 0xFFFFFFFFU ? 1U : g_store.pack_generation + 1U;
    std::string why;
    if (!write_record(g_store.partition, slot_offset_for(true, target),
                      kPackSlotSize, kMagicPack, kKindPack, generation,
                      reinterpret_cast<const uint8_t *>(json), len, why)) {
        error = "pack save failed: " + why;
        g_store.last_error = error;
        return false;
    }
    g_store.has_pack = true;
    g_store.pack_json.assign(json, len);
    g_store.pack_id = pack_id;
    g_store.pack_slot = target;
    g_store.pack_generation = generation;

    PersistedState next = g_store.state;
    const bool same_pack = next.pack_id == pack_id;
    next.pack_id = pack_id;
    next.last_sync_at = now_ms;
    if (!same_pack) {
        next.suppressed.clear();
    }
    if (!commit_state_locked(next, why)) {
        // The pack itself is safely stored. Keep the runtime state aligned
        // with what a reboot would derive, but report the failed state write.
        g_store.state = next;
        g_store.last_error = why;
        error = "pack saved, but sync state was not saved: " + why;
        return false;
    }
    return true;
}

bool sticky_store_append_review(const std::string &issue_id,
                                const std::string &base_revision,
                                const std::string &rating, int64_t device_at,
                                uint32_t &seq_out, std::string &error)
{
    error.clear();
    seq_out = 0;
    if (g_store.mutex == nullptr) {
        error = "store not initialized";
        return false;
    }
    Guard guard(g_store.mutex);
    if (!g_store.available) {
        error = "storage unavailable: " + g_store.last_error;
        return false;
    }
    if (!g_store.has_pack || g_store.state.pack_id != g_store.pack_id) {
        error = "no current pack";
        return false;
    }
    if (rating != "good" && rating != "hard" && rating != "again") {
        error = "invalid rating";
        return false;
    }
    if (issue_id.empty() || issue_id.size() > 160 || base_revision.empty() ||
        base_revision.size() > 256) {
        error = "invalid issue id or revision";
        return false;
    }
    if (suppressed_contains(g_store.state.suppressed, issue_id)) {
        error = "issue already confirmed for this pack";
        return false;
    }
    if (g_store.state.events.size() >= kStickyMaxEvents) {
        error = "result queue full; sync with the phone first";
        return false;
    }
    const uint32_t seq = g_store.state.next_seq == 0 ? 1U : g_store.state.next_seq;
    if (seq == 0xFFFFFFFFU) {
        error = "result sequence exhausted";
        return false;
    }

    cJSON *root = cJSON_CreateObject();
    if (root == nullptr) {
        error = "out of memory";
        return false;
    }
    cJSON_AddNumberToObject(root, "seq", static_cast<double>(seq));
    cJSON_AddStringToObject(root, "kind", "review");
    cJSON_AddStringToObject(root, "packId", g_store.pack_id.c_str());
    cJSON_AddStringToObject(root, "issueId", issue_id.c_str());
    cJSON_AddStringToObject(root, "baseRevision", base_revision.c_str());
    cJSON_AddStringToObject(root, "rating", rating.c_str());
    cJSON_AddNumberToObject(root, "deviceAt", static_cast<double>(device_at));
    char *printed = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    if (printed == nullptr) {
        error = "out of memory serializing result";
        return false;
    }
    std::string json(printed);
    cJSON_free(printed);

    PersistedState next = g_store.state;
    next.events.push_back(StoredEvent{seq, std::move(json)});
    next.suppressed.push_back(issue_id);
    next.next_seq = seq + 1U;
    std::string why;
    if (!commit_state_locked(next, why)) {
        error = why;
        g_store.last_error = why;
        return false;
    }
    seq_out = seq;
    return true;
}

bool sticky_store_ack(uint32_t upto_seq, int &removed, std::string &error)
{
    error.clear();
    removed = 0;
    if (g_store.mutex == nullptr) {
        error = "store not initialized";
        return false;
    }
    Guard guard(g_store.mutex);
    if (!g_store.available) {
        error = "storage unavailable: " + g_store.last_error;
        return false;
    }
    PersistedState next = g_store.state;
    const size_t before = next.events.size();
    next.events.erase(
        std::remove_if(next.events.begin(), next.events.end(),
                       [upto_seq](const StoredEvent &event) {
                           return event.seq <= upto_seq;
                       }),
        next.events.end());
    removed = static_cast<int>(before - next.events.size());
    if (removed == 0) {
        return true;
    }
    std::string why;
    if (!commit_state_locked(next, why)) {
        error = why;
        g_store.last_error = why;
        return false;
    }
    return true;
}

bool sticky_store_results_json(std::string &out_json)
{
    std::string pack_id;
    uint32_t last_seq = 0;
    std::vector<StoredEvent> events;
    {
        if (g_store.mutex == nullptr) {
            return false;
        }
        Guard guard(g_store.mutex);
        if (!g_store.available) {
            return false;
        }
        pack_id = g_store.has_pack ? g_store.pack_id : std::string();
        last_seq = g_store.state.next_seq > 0 ? g_store.state.next_seq - 1U : 0U;
        events = g_store.state.events;
    }
    cJSON *root = cJSON_CreateObject();
    if (root == nullptr) {
        return false;
    }
    cJSON_AddStringToObject(root, "packId", pack_id.c_str());
    cJSON *array = cJSON_AddArrayToObject(root, "events");
    for (const StoredEvent &event : events) {
        cJSON *item = cJSON_ParseWithLength(event.json.c_str(), event.json.size());
        if (item != nullptr) {
            cJSON_AddItemToArray(array, item);
        }
    }
    cJSON_AddNumberToObject(root, "lastSeq", static_cast<double>(last_seq));
    char *printed = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    if (printed == nullptr) {
        return false;
    }
    out_json.assign(printed);
    cJSON_free(printed);
    return true;
}
