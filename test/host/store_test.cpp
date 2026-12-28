// Host-side persistence protocol test for sticky_store.cpp.
//
// Run the phases in separate processes so each process initializes the store
// from the saved simulated flash, which models a reboot:
//   store_test write    flash.bin   (start with a non-existent flash.bin)
//   store_test verify   flash.bin
//   store_test corrupt  flash.bin   (kill the newest state slot header)
//   store_test fallback flash.bin
//
// Build with MinGW g++ plus test/host/stubs (see BUILD-NOTES.md).

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <string>
#include <vector>

#include "cJSON.h"
#include "esp_partition.h"
#include "sticky_store.h"
#include "study_pack.h"

extern uint8_t g_host_flash[];

namespace {

int g_checks = 0;
int g_failures = 0;

void check(bool condition, const char *what)
{
    ++g_checks;
    if (condition) {
        std::printf("ok   %s\n", what);
    } else {
        ++g_failures;
        std::printf("FAIL %s\n", what);
    }
}

bool load_flash(const std::string &path)
{
    std::ifstream input(path, std::ios::binary);
    if (!input) {
        std::memset(g_host_flash, 0xFF, kHostFlashSize);
        return false;
    }
    input.read(reinterpret_cast<char *>(g_host_flash), kHostFlashSize);
    return true;
}

bool save_flash(const std::string &path)
{
    std::ofstream output(path, std::ios::binary | std::ios::trunc);
    if (!output) {
        return false;
    }
    output.write(reinterpret_cast<const char *>(g_host_flash), kHostFlashSize);
    return static_cast<bool>(output);
}

bool read_text(const std::string &path, std::string &out)
{
    std::ifstream input(path, std::ios::binary);
    if (!input) {
        return false;
    }
    out.assign((std::istreambuf_iterator<char>(input)),
               std::istreambuf_iterator<char>());
    return true;
}

std::string replace_first(std::string text, const std::string &from,
                          const std::string &to)
{
    const size_t position = text.find(from);
    if (position != std::string::npos) {
        text.replace(position, from.size(), to);
    }
    return text;
}

void dump_snapshot(const char *label, const StickySnapshot &snap)
{
    std::printf("   [%s] hasPack=%d packId=%s nextSeq=%u lastSeq=%u lastSyncAt=%lld "
                "suppressed=%zu events=%zu lastError=%s\n",
                label, snap.hasPack, snap.packId.c_str(), snap.nextSeq,
                snap.lastSeq, static_cast<long long>(snap.lastSyncAt),
                snap.suppressed.size(), snap.events.size(),
                snap.lastError.c_str());
}

bool check_event_field(const cJSON *event, const char *key, const char *expected)
{
    const cJSON *value = cJSON_GetObjectItemCaseSensitive(event, key);
    return cJSON_IsString(value) && value->valuestring != nullptr &&
           std::strcmp(value->valuestring, expected) == 0;
}

void phase_write(const std::string &flash_path)
{
    const std::string pack_path = "test/host/sample_pack.json";
    std::string pack;
    check(read_text(pack_path, pack), "read sample pack fixture");
    StudyPack parsed;
    std::string parse_error;
    check(parse_study_pack(pack.c_str(), pack.size(), parsed, parse_error),
          "sample pack parses");
    check(parsed.packId == "cycle-1-3", "sample packId is cycle-1-3");

    check(sticky_store_init() == ESP_OK, "first init OK");
    StickyStoreInfo info = sticky_store_info();
    check(info.available && !info.hasPack, "fresh store available, empty");

    std::string error;
    check(sticky_store_replace_pack(pack.c_str(), pack.size(), parsed.packId,
                                    1000, error),
          "replace pack (cycle-1-3)");
    StickySnapshot snap;
    sticky_store_get_snapshot(snap);
    dump_snapshot("after first pack", snap);
    check(snap.hasPack && snap.packId == "cycle-1-3", "pack persisted in snapshot");
    check(snap.nextSeq == 1 && snap.lastSeq == 0, "seq starts at 1");
    check(snap.lastSyncAt == 1000, "lastSyncAt stored");
    check(snap.packJson.size() == pack.size(), "raw pack JSON stored verbatim");

    std::string too_big(96U * 1024U + 1U, ' ');
    check(!sticky_store_replace_pack(too_big.c_str(), too_big.size(), "big",
                                     1001, error),
          "oversize pack rejected");
    check(error.find("too large") != std::string::npos, "oversize error mentions too large");

    uint32_t seq = 0;
    check(sticky_store_append_review("issue-001", "1:3:1798450000000", "good",
                                     2000, seq, error) &&
              seq == 1,
          "first review gets seq 1");
    check(!sticky_store_append_review("issue-001", "1:3:1798450000000", "hard",
                                      2001, seq, error),
          "duplicate confirmation rejected");
    check(error.find("already confirmed") != std::string::npos,
          "duplicate error explains suppression");
    check(sticky_store_append_review("issue-002", "2:5:1798450100000", "hard",
                                     2500, seq, error) &&
              seq == 2,
          "second review gets seq 2");
    check(!sticky_store_append_review("issue-003", "0:1:1798449000000",
                                      "maybe", 2501, seq, error),
          "invalid rating rejected");

    sticky_store_get_snapshot(snap);
    check(snap.nextSeq == 3 && snap.lastSeq == 2, "nextSeq/lastSeq after two reviews");
    check(snap.suppressed.size() == 2 && snap.events.size() == 2,
          "two suppressions and two events");
    check(snap.events[0].seq == 1 && snap.events[1].seq == 2,
          "events ordered by seq");

    std::string results;
    check(sticky_store_results_json(results), "results JSON built");
    cJSON *root = cJSON_ParseWithLength(results.c_str(), results.size());
    check(root != nullptr && cJSON_IsObject(root), "results JSON parses");
    if (root != nullptr) {
        const cJSON *pid = cJSON_GetObjectItemCaseSensitive(root, "packId");
        const cJSON *events = cJSON_GetObjectItemCaseSensitive(root, "events");
        const cJSON *last = cJSON_GetObjectItemCaseSensitive(root, "lastSeq");
        check(cJSON_IsString(pid) && std::strcmp(pid->valuestring, "cycle-1-3") == 0,
              "results.packId");
        check(cJSON_IsArray(events) && cJSON_GetArraySize(events) == 2,
              "results.events length 2");
        check(cJSON_IsNumber(last) && last->valuedouble == 2, "results.lastSeq 2");
        if (cJSON_IsArray(events) && cJSON_GetArraySize(events) == 2) {
            const cJSON *first = cJSON_GetArrayItem(events, 0);
            const cJSON *second = cJSON_GetArrayItem(events, 1);
            const cJSON *first_seq = cJSON_GetObjectItemCaseSensitive(first, "seq");
            const cJSON *second_seq = cJSON_GetObjectItemCaseSensitive(second, "seq");
            check(cJSON_IsNumber(first_seq) && first_seq->valuedouble == 1 &&
                      cJSON_IsNumber(second_seq) && second_seq->valuedouble == 2,
                  "event seq numbers");
            check(check_event_field(first, "kind", "review") &&
                      check_event_field(first, "packId", "cycle-1-3") &&
                      check_event_field(first, "issueId", "issue-001") &&
                      check_event_field(first, "baseRevision", "1:3:1798450000000") &&
                      check_event_field(first, "rating", "good"),
                  "event 1 has the exact review fields");
            const cJSON *at = cJSON_GetObjectItemCaseSensitive(first, "deviceAt");
            check(cJSON_IsNumber(at) && at->valuedouble == 2000, "event.deviceAt");
            check(check_event_field(second, "issueId", "issue-002") &&
                      check_event_field(second, "rating", "hard"),
                  "event 2 fields");
        }
        cJSON_Delete(root);
    }

    int removed = -1;
    check(sticky_store_ack(1, removed, error) && removed == 1,
          "ack(1) removes only seq 1");
    check(sticky_store_ack(1, removed, error) && removed == 0,
          "ack(1) again is idempotent");
    check(sticky_store_ack(0, removed, error) && removed == 0,
          "ack(0) removes nothing");
    sticky_store_get_snapshot(snap);
    check(snap.events.size() == 1 && snap.events[0].seq == 2,
          "seq 2 kept after ack(1)");
    check(snap.nextSeq == 3, "ack does not rewind nextSeq");
    check(snap.suppressed.size() == 2, "ack does not clear suppression");

    check(sticky_store_replace_pack(pack.c_str(), pack.size(), "cycle-1-3",
                                    3000, error),
          "re-send same pack");
    sticky_store_get_snapshot(snap);
    check(snap.suppressed.size() == 2 && snap.events.size() == 1,
          "same packId keeps suppression and pending events");
    check(snap.lastSyncAt == 3000, "same packId updates lastSyncAt");

    const std::string pack2 = replace_first(pack, "cycle-1-3", "cycle-1-4");
    const bool pack2_parses = [&]() {
        StudyPack temp;
        std::string why;
        return parse_study_pack(pack2.c_str(), pack2.size(), temp, why) &&
               temp.packId == "cycle-1-4";
    }();
    check(pack2_parses, "pack2 JSON has new packId");
    check(sticky_store_replace_pack(pack2.c_str(), pack2.size(), "cycle-1-4",
                                    4000, error),
          "replace with new packId");
    sticky_store_get_snapshot(snap);
    dump_snapshot("after new pack", snap);
    check(snap.packId == "cycle-1-4" && snap.suppressed.empty(),
          "new packId clears suppression");
    check(snap.events.size() == 1 && snap.events[0].seq == 2 &&
              snap.events[0].json.find("cycle-1-3") != std::string::npos,
          "old-pack event is kept until the phone acks it");
    check(snap.nextSeq == 3, "seq continues across pack change");

    check(save_flash(flash_path), "save simulated flash after write phase");
}

void phase_verify(const std::string &flash_path)
{
    load_flash(flash_path);
    check(sticky_store_init() == ESP_OK, "re-init from simulated reboot OK");
    StickyStoreInfo info = sticky_store_info();
    StickySnapshot snap;
    sticky_store_get_snapshot(snap);
    dump_snapshot("after reboot", snap);
    check(info.hasPack && info.packId == "cycle-1-4", "pack survived reboot");
    check(snap.nextSeq == 3 && snap.lastSeq == 2, "nextSeq survived reboot");
    check(snap.suppressed.empty(), "cleared suppression survived reboot");
    check(snap.events.size() == 1 && snap.events[0].seq == 2 &&
              snap.events[0].json.find("cycle-1-3") != std::string::npos,
          "pending old-pack event survived reboot");
    check(snap.lastSyncAt == 4000, "lastSyncAt survived reboot");

    std::string pack;
    read_text("test/host/sample_pack.json", pack);
    const std::string pack3 = replace_first(pack, "cycle-1-3", "cycle-1-5");
    std::string error;
    uint32_t seq = 0;
    check(sticky_store_append_review("issue-003", "0:1:1798449000000", "again",
                                     5000, seq, error) &&
              seq == 3,
          "seq 3 after reboot (monotonic)");
    sticky_store_get_snapshot(snap);
    check(snap.suppressed.size() == 1 && snap.suppressed[0] == "issue-003",
          "new suppression after reboot");

    int removed = 0;
    check(sticky_store_ack(2, removed, error) && removed == 1,
          "ack(2) removes the old-pack seq 2, keeps seq 3");
    sticky_store_get_snapshot(snap);
    check(snap.events.size() == 1 && snap.events[0].seq == 3,
          "seq 3 kept by ack(2)");
    check(sticky_store_ack(3, removed, error) && removed == 1 &&
              snap.events.size() == 1,
          "ack(3) removes seq 3");
    sticky_store_get_snapshot(snap);
    check(snap.events.empty(), "all acknowledged events gone");
    std::string results;
    sticky_store_results_json(results);
    cJSON *root = cJSON_ParseWithLength(results.c_str(), results.size());
    check(root != nullptr, "empty results JSON parses");
    if (root != nullptr) {
        const cJSON *last = cJSON_GetObjectItemCaseSensitive(root, "lastSeq");
        const cJSON *events = cJSON_GetObjectItemCaseSensitive(root, "events");
        check(cJSON_IsNumber(last) && last->valuedouble == 3,
              "lastSeq stays 3 after ack");
        check(cJSON_IsArray(events) && cJSON_GetArraySize(events) == 0,
              "results events is an empty array");
        cJSON_Delete(root);
    }

    check(sticky_store_replace_pack(pack3.c_str(), pack3.size(), "cycle-1-5",
                                    6000, error),
          "replace with cycle-1-5");
    sticky_store_get_snapshot(snap);
    check(snap.packId == "cycle-1-5" && snap.suppressed.empty() &&
              snap.nextSeq == 4 && snap.lastSyncAt == 6000,
          "new pack keeps seq and clears suppression");
    check(save_flash(flash_path), "save simulated flash after verify phase");
}

constexpr size_t kStateA = 0x34000;
constexpr size_t kStateB = 0x44000;

void phase_corrupt(const std::string &flash_path)
{
    load_flash(flash_path);
    uint32_t magic_a = 0, magic_b = 0, gen_a = 0, gen_b = 0;
    std::memcpy(&magic_a, g_host_flash + kStateA, 4);
    std::memcpy(&magic_b, g_host_flash + kStateB, 4);
    std::memcpy(&gen_a, g_host_flash + kStateA + 16, 4);
    std::memcpy(&gen_b, g_host_flash + kStateB + 16, 4);
    std::printf("state slots: A magic=%08x gen=%u, B magic=%08x gen=%u\n",
                magic_a, gen_a, magic_b, gen_b);
    check(magic_a == 0x31545353U && magic_b == 0x31545353U,
          "both state slots hold valid magic before corruption");
    const size_t victim = gen_a >= gen_b ? kStateA : kStateB;
    std::memset(g_host_flash + victim, 0, 4);  // kill newest state header
    std::printf("corrupted state header at offset 0x%zx\n", victim);
    check(save_flash(flash_path), "save corrupted flash");
}

void phase_fallback(const std::string &flash_path)
{
    load_flash(flash_path);
    check(sticky_store_init() == ESP_OK, "init after newest state slot corruption");
    StickyStoreInfo info = sticky_store_info();
    StickySnapshot snap;
    sticky_store_get_snapshot(snap);
    dump_snapshot("fallback", snap);
    check(info.hasPack && info.packId == "cycle-1-5",
          "pack still loads when newest state slot is corrupt");
    check(snap.packId == "cycle-1-5", "reconciled state uses current packId");
    check(snap.suppressed.empty(), "suppression reset when older state belonged to older pack");
    check(snap.nextSeq == 4, "older state nextSeq kept (4)");
    check(snap.events.empty(), "older state had no pending events");
    std::string error;
    uint32_t seq = 0;
    check(sticky_store_append_review("issue-001", "1:3:1798450000000", "good",
                                     7000, seq, error) &&
              seq == 4,
          "review after fallback appends seq 4");
    sticky_store_get_snapshot(snap);
    check(snap.events.size() == 1 && snap.suppressed.size() == 1,
          "state write works again after fallback");
    check(save_flash(flash_path), "save flash after fallback phase");
}

}  // namespace

int main(int argc, char **argv)
{
    if (argc < 3) {
        std::fprintf(stderr, "usage: store_test <write|verify|corrupt|fallback> <flash.bin>\n");
        return 2;
    }
    const std::string phase = argv[1];
    const std::string flash_path = argv[2];
    if (phase == "write") {
        load_flash(flash_path);  // caller removes the file for a fresh run
        phase_write(flash_path);
    } else if (phase == "verify") {
        phase_verify(flash_path);
    } else if (phase == "corrupt") {
        phase_corrupt(flash_path);
    } else if (phase == "fallback") {
        phase_fallback(flash_path);
    } else {
        std::fprintf(stderr, "unknown phase %s\n", phase.c_str());
        return 2;
    }
    std::printf("phase %s: %d checks, %d failures\n", phase.c_str(), g_checks,
                g_failures);
    return g_failures == 0 ? 0 : 1;
}
