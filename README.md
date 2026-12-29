# ReinforcedExam 强化考试智能体 · reTerminal Sticky V1.0 firmware

**使用指南 / User guide:** [简体中文](docs/USER-GUIDE.zh-CN.md) · [English](docs/USER-GUIDE.en.md)

ESP-IDF v5.4 firmware for the **Seeed reTerminal Sticky V1.0** that turns the
device into the **ReinforcedExam 强化考试智能体** study assistant terminal: a **480×800 portrait** four-gray touch
dashboard, a self-hosted SoftAP + HTTP sync API, and durable study-pack /
review-result storage in internal flash (no SD card required).

- Firmware version: `1.0.0-shifen` (`GET /api/ping`)
- Board: ESP32-S3, 32 MB flash, 8 MB octal PSRAM, 4-level gray e-paper
- Build / preflight evidence, storage design, gaps: [BUILD-NOTES.md](BUILD-NOTES.md)
- The official dashboard READMEs are kept in `backup/official-dashboard-README*.md`.
  The old official sources remain in `main/app`, `main/pages` and
  `main/devices` for reference but are not linked into this firmware.

## 功能截图 / Screenshots

点击任意缩略图打开原始 PNG。Click any thumbnail to open the full-resolution PNG.
截图说明见[中文指南](docs/USER-GUIDE.zh-CN.md#1-功能截图) / [English guide](docs/USER-GUIDE.en.md#1-feature-screenshots).

**手机端 · Phone workbook**

| 上传试卷 Upload | 拍卷与诊断 Capture | 复盘 Review |
| --- | --- | --- |
| <a href="docs/screenshots/phone-upload.png"><img src="docs/screenshots/phone-upload.png" width="120" alt="手机端上传界面"></a> | <a href="docs/screenshots/phone-capture.png"><img src="docs/screenshots/phone-capture.png" width="120" alt="手机端拍卷与诊断"></a> | <a href="docs/screenshots/phone-review.png"><img src="docs/screenshots/phone-review.png" width="120" alt="手机端复盘"></a> |
| 练习 Practice | 终端同步 Terminal | 档案 Archive |
| <a href="docs/screenshots/phone-practice.png"><img src="docs/screenshots/phone-practice.png" width="120" alt="手机端练习"></a> | <a href="docs/screenshots/phone-terminal.png"><img src="docs/screenshots/phone-terminal.png" width="120" alt="手机端终端同步"></a> | <a href="docs/screenshots/phone-archive.png"><img src="docs/screenshots/phone-archive.png" width="120" alt="手机端档案"></a> |
| 备份 Backup | | |
| <a href="docs/screenshots/phone-backup.png"><img src="docs/screenshots/phone-backup.png" width="120" alt="手机端备份"></a> | | |

**reTerminal Sticky 终端**

| 今日 Today | 计划 Plan | 记忆确认题目 Review question |
| --- | --- | --- |
| <a href="docs/screenshots/terminal-today.png"><img src="docs/screenshots/terminal-today.png" width="120" alt="终端今日页"></a> | <a href="docs/screenshots/terminal-plan.png"><img src="docs/screenshots/terminal-plan.png" width="120" alt="终端计划页"></a> | <a href="docs/screenshots/terminal-review-question.png"><img src="docs/screenshots/terminal-review-question.png" width="120" alt="终端记忆确认题目"></a> |
| 记忆确认答案 Review answer | 待确认列表 Due list | 记录 Records |
| <a href="docs/screenshots/terminal-review-answer.png"><img src="docs/screenshots/terminal-review-answer.png" width="120" alt="终端记忆确认答案"></a> | <a href="docs/screenshots/terminal-review-list.png"><img src="docs/screenshots/terminal-review-list.png" width="120" alt="终端待确认列表"></a> | <a href="docs/screenshots/terminal-records.png"><img src="docs/screenshots/terminal-records.png" width="120" alt="终端记录页"></a> |

## Build

ESP-IDF v5.4 is expected at `E:\Espressif\esp-idf-v5.4` with tools at
`E:\Espressif\idf-tools` (any normal v5.4 installation works).

```powershell
cd E:\works\08-Random\shifen-sticky
$env:IDF_PATH='E:\Espressif\esp-idf-v5.4'
$env:IDF_TOOLS_PATH='E:\Espressif\idf-tools'
. "$env:IDF_PATH\export.ps1"
idf.py set-target esp32s3   # first setup / intentional target reset (rewrites sdkconfig)
idf.py build
```

Artifacts (default build directory `build/`):

- App: `build\shifen_sticky_firmware.bin` (offset `0x10000`, partition `factory`, 4 MB)
- Bootloader: `build\bootloader\bootloader.bin` (`0x0`)
- Partition table: `build\partition_table\partition-table.bin` (`0x8000`)

Flash (⚠️ this replaces the running firmware and rewrites the partition table;
not executed while preparing this drop):

```powershell
idf.py -p PORT flash monitor     # substitute the authorized serial port; Ctrl+] exits monitor
```

The new partition layout adds a 512 KiB `shifen` data partition at `0x410000`.
`idf.py flash` writes the bootloader, partition table and app together. A
factory image backup already exists at `backup\sticky-factory-2026-12-28.bin`.

## What works (first usable version)

### UI — 480×800 portrait, Gray4, touch

Bottom tabs (120×68 px touch targets): **今日 / 计划 / 记忆确认 / 记录**.
All actionable targets are at least 56 px high; taps are detected on GT911
release and horizontal swipes (`sticky_touch`'s existing classifier) also
switch tabs.

The framebuffer is now a logical 480×800 portrait Canvas, rotated in software
onto the panel's native 800×480 output; GT911 tap coordinates are transformed
to the same portrait space. Plan shows 3 cards per page and the due-review
list shows 6 issues per page to use the taller screen.

- **今日** — exam title/date, headline, "最大提升机会" title + why, active main
  task title/detail/minutes, pending issue count and unfinished task count.
  Empty state tells the user to sync from the phone.
- **计划** — paginated `trainingPlan` cards (day, title, detail, minutes,
  check) two per page, plus a read-only task summary
  (`任务 1/4 已完成 · 待办 3 项 · 待确认 6 题`).
- **记忆确认** — paginated list of due issues not yet confirmed for the
  current pack. Tap an issue → question → **显示答案** → answer + advice →
  **记住了 / 有点模糊 / 忘了**. Each rating appends a `review` result event
  and suppresses that issue for the same `packId`; after the last issue the
  page says "现在没有待确认的记忆". Tapping the active 记忆确认 tab returns to
  the list.
- **记录** — pending result count, recent confirmations (title, rating,
  relative device time), stored pack id, last sync time, and the phone-sync
  box with **SSID, WPA2 password and `http://192.168.4.1`**.

Chinese text uses embedded 1-bpp bitmap fonts generated from Noto Sans SC
(SIL OFL 1.1): 16 px Medium and 24 px Bold, 7,565 glyphs (ASCII + full GB2312
+ common punctuation/symbols). Missing glyphs fall back to `?`. Font generator:
`tools/gen_cjk_font.py`; license: `main/ui/fonts/OFL.txt`; data:
`main/ui/cjk16.bin`, `main/ui/cjk24.bin`.

### SoftAP + HTTP at 192.168.4.1

- SSID: `Shifen-Sticky-XXXX` (X = last two bytes of the Wi-Fi STA MAC, uppercase hex)
- WPA2-PSK password: 8 random characters from a 56-char alphabet, generated once
  and stored in NVS (`shifen/ap_pass`); shown on the 记录 page. It is not
  written to logs. If NVS is unavailable a deterministic per-device fallback
  is used in RAM only.
- HTTP on port 80 with `Access-Control-Allow-Origin: *` on every handler
  (including errors), `Cache-Control: no-store`, and `OPTIONS` → 204 with
  `Access-Control-Allow-Headers: Content-Type`.

| Method | Path | Result |
|---|---|---|
| GET | `/api/ping` | `{"ok":true,"device":"sticky","firmware":"1.0.0-shifen","packId":"…","lastSyncAt":1798450000000}` |
| POST | `/api/pack` | validate + persist pack → `{"ok":true,"packId":"…"}` |
| GET | `/api/pack` | stored pack JSON verbatim; `404 {"ok":false,"error":"no_pack…"}` when empty |
| GET | `/api/results` | `{"packId":"…","events":[…],"lastSeq":N}` |
| POST | `/api/results/ack` | body `{"uptoSeq":N}` → removes events with `seq <= N`, keeps later ones → `{"ok":true}` |
| GET | `/` | tiny Chinese/ASCII connect-info + API index page |

Review event format (exactly what the phone's `applyStickyEvents` expects):

```json
{"seq":1,"kind":"review","packId":"cycle-1-3","issueId":"issue-001",
 "baseRevision":"1:3:1798450000000","rating":"good","deviceAt":1798451000000}
```

Validation: `schemaVersion == 1`, non-empty `packId`, object `exam` with
non-empty `title`, bounded array sizes (issues ≤ 64, tasks ≤ 32, plan ≤ 24…),
unique issue ids, required issue `id`/`revision`, and 96 KiB body limit
(413 with clear JSON error). Errors are `{"ok":false,"error":"…"}` with
4xx/5xx status. Pack replacement: same `packId` keeps the per-pack suppression
set and queued events; a new `packId` clears only the suppression set — old
unacknowledged events are kept until acked. `lastSeq` is the highest sequence
number ever allocated and does not rewind on ack or pack change.

CORS preflight example (phone runs from `file://`, so `Origin: null`):

```powershell
curl.exe -i -X OPTIONS http://192.168.4.1/api/pack -H "Origin: null" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: content-type"
curl.exe -s http://192.168.4.1/api/ping
curl.exe -s -X POST http://192.168.4.1/api/pack -H "Content-Type: application/json" --data-binary "@test/host/sample_pack.json"
curl.exe -s http://192.168.4.1/api/results
curl.exe -s -X POST http://192.168.4.1/api/results/ack -H "Content-Type: application/json" -d "{\"uptoSeq\":1}"
```

### Persistence — dedicated `shifen` data partition

A custom partition table (`partitions.csv`) replaces the baseline
`singleapp_large` layout:

| Name | Type/Subtype | Offset | Size |
|---|---|---|---|
| nvs | data/nvs | 0x9000 | 0x6000 |
| phy_init | data/phy | 0xF000 | 0x1000 |
| factory | app/factory | 0x10000 | 0x400000 (4 MB) |
| shifen | data/0x40 | 0x410000 | 0x80000 (512 KiB) |

Inside `shifen`: two pack slots of 0x1A000 bytes (payload ≤ 96 KiB) and two
state slots of 0x10000 bytes (payload ≤ 60 KiB), each with a 32-byte header
(magic, version, kind, length, CRC32, generation) stored **last**. Every update
erases/writes the *inactive* slot, so the previous valid record survives a
power cut mid-write; on boot the highest valid generation wins (if the newest
slot is corrupt the other one is used). Pack and state are separate A/B pairs;
if a pack write succeeded but the state write did not, the boot-time
reconciliation resets only the per-pack suppression set, never the events.

State holds `packId`, `nextSeq` (starts at 1, persisted across reboot and ack),
`lastSyncAt`, `suppressed` issue ids, and pending event JSON. Limits: 256
pending events, 256 suppression ids, 60 KiB state JSON; when the queue or state
capacity is full the API returns an error and nothing is silently dropped.
`deviceAt` / `lastSyncAt` are epoch-ms from the PCF8563 RTC when valid, otherwise
from the firmware build timestamp (approximate, UTC). Scheduling remains on the
phone; the device clock never drives Ebbinghaus dates.

## Source map

| File | Role |
|---|---|
| `main/main.cpp` | `app_main()` → `shifen_app_start()` |
| `main/shifen_app.cpp/.h` | boot sequence, snapshot reload, tap/swipe dispatch, render→refresh loop, cJSON PSRAM hooks |
| `main/shifen_ui.cpp/.h` | pure 800×480 rendering, layout, hotzones (generated on render) |
| `main/ui/cjk_font.cpp/.h` | embedded font parser, UTF-8 decode, measure/wrap/ellipsis, bitmap blit |
| `main/study_pack.cpp/.h` | bounded cJSON study-pack model + schema validation |
| `main/sticky_store.cpp/.h` | `shifen` partition A/B snapshots, CRC32, suppression, events, ack |
| `main/sync_server.cpp/.h` | NVS password, SoftAP, HTTP handlers, CORS, 413 handling |
| `main/shifen_time.cpp/.h` | RTC/build-time epoch-ms helper |
| `main/devices/sticky_touch.cpp/.h` | official GT911 polling + release tap callback (`sticky_touch_set_tap_callback`) |
| `main/devices/sticky_display.cpp`, `sticky_sht40.cpp`, `sticky_rtc.cpp`, `sticky_charger.cpp`, `board/board.cpp` | unchanged official power/display/sensor/clock/charger code |
| `partitions.csv`, `sdkconfig.defaults` | custom partition table, 32 MB flash, octal PSRAM, 12 KiB main stack |
| `tools/gen_cjk_font.py` | reproducible OFL bitmap-font generator |
| `test/host/*` | host tests, stubs and screenshot renderer (not compiled into firmware) |

Official vendor components (`components/seeed_epaper`, `gt911`, …) were not
modified. `sticky_touch` only gained the optional tap hook: a release whose
movement is ≤ 28 px in both axes invokes the callback; the existing ≥ 120 px
horizontal swipe path is unchanged and the app maps swipes to previous/next tab.
Automatic SSD1677/SSD2677 detection, the display adapter and PSRAM config are
intact. Touch input is posted from the polling task to a 1-slot queue (latest
tap wins) — no refresh, flash or network work happens in the callback. One main
task serializes render and full Gray4 refresh; network handlers only update the
store and set an atomic dirty flag. Display standby is entered after 1 s idle.

## Host-side verification (no ESP32 required)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File test\host\run_host_tests.ps1
```

- `study_pack_test.exe`: 30 checks, 0 failures (validation / bounds / fallbacks)
- `store_test.exe` phases `write → verify → corrupt → fallback` in separate
  processes over a simulated 512 KiB NOR flash: 44 + 18 + 2 + 9 = 73 checks,
  0 failures (atomic slots, reboot, monotonic seq, same/new packId suppression,
  partial ack, corrupt-newest-slot fallback)
- `ui_preview.exe`: 14 host-rendered 800×480 screens with the real Canvas/CJK
  code → `build-host/preview/*.ppm` (+ `.png` when Pillow is available);
  every generated hotzone is ≥ 56 px high and inside the screen.
  These are host layout checks, **not** evidence of panel output.

## Not verified here / known gaps

- **Nothing was flashed or booted on hardware** while preparing this drop (no
  writes to COM30). Boot, panel detection, first paint, touch, SoftAP, CORS
  from a real phone and reboot persistence still need the main agent's
  on-device verification.
- Task check-off (task result events) is deferred — the Plan page is read-only.
- No deep sleep / power-button UI (board power hold and charger enable are kept).
- Confirmed issues are not browsable again within the same pack; no "browse all"
  mode. Pagination is 4 issues / 2 plan days per page.
- Text is clipped with ellipsis when beyond layout limits; characters outside
  GB2312 + the added punctuation/symbol set render as `?` (no emoji coverage).
- `deviceAt`/`lastSyncAt` are approximate if the PCF8563 is absent/invalid.
- If display init fails the firmware logs it and stays headless (HTTP still
  starts); there is no retry UI. If SoftAP/HTTP setup fails the UI reports it
  and remains usable offline.
- Fixed AP channel 1, max 2 clients, no mDNS/STA mode.
