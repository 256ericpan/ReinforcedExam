#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "esp_err.h"

// Durable state for ReinforcedExam 强化考试智能体.  Everything lives on the dedicated "shifen"
// data partition (0x80000 bytes):
//
//   pack  slot A / B : 0x1A000 each (32-byte header + <= 96 KiB pack JSON)
//   state slot A / B : 0x10000 each (32-byte header + <= 60 KiB state JSON)
//
// Each record is written to the inactive slot: erase, payload, CRC-protected
// header last.  The highest valid generation wins after reboot, so a power
// loss in the middle of a write leaves the previous record usable.  Packs and
// state live in separate A/B pairs; a pack id mismatch after an unbalanced
// write resets only the per-pack suppression set, never queued events.

struct StoredEvent {
    uint32_t seq = 0;
    std::string json;
};

struct StickySnapshot {
    bool hasPack = false;
    std::string packJson;
    std::string packId;
    uint32_t nextSeq = 1;
    uint32_t lastSeq = 0;
    int64_t lastSyncAt = 0;
    std::vector<std::string> suppressed;
    std::vector<StoredEvent> events;
    std::string lastError;
};

struct StickyStoreInfo {
    bool available = false;
    bool hasPack = false;
    std::string lastError;
    std::string packId;
    int64_t lastSyncAt = 0;
    uint32_t pendingEvents = 0;
    uint32_t lastSeq = 0;
    uint32_t packGeneration = 0;
    uint32_t stateGeneration = 0;
};

constexpr size_t kStickyMaxEvents = 256;
constexpr size_t kStickyMaxStateBytes = 60U * 1024U;

esp_err_t sticky_store_init();
bool sticky_store_available();
StickyStoreInfo sticky_store_info();

// Copies the most recent pack plus the pending results/suppression state.
bool sticky_store_get_snapshot(StickySnapshot &out);
// Copies the stored raw pack JSON (false when no pack is stored).
bool sticky_store_get_pack(std::string &out_json);

// Validates capacity, writes the pack to the inactive slot, then updates the
// state: same packId keeps the suppression set, a new packId clears it while
// keeping every unacknowledged result event.
bool sticky_store_replace_pack(const char *json, size_t len,
                               const std::string &pack_id, int64_t now_ms,
                               std::string &error);

// Appends a review event and suppresses the issue for the current pack.
bool sticky_store_append_review(const std::string &issue_id,
                                const std::string &base_revision,
                                const std::string &rating, int64_t device_at,
                                uint32_t &seq_out, std::string &error);

// Removes events with seq <= upto_seq, keeps newer ones. Idempotent.
bool sticky_store_ack(uint32_t upto_seq, int &removed, std::string &error);

// Builds {"packId":"...","events":[...],"lastSeq":N}.
bool sticky_store_results_json(std::string &out_json);
