# ReinforcedExam 强化考试智能体 — BUILD NOTES / 交付记录

> **历史交付记录（首次可用版本）**：其中“尚未烧录”等早期状态已被后续真机验证与迭代更新。当前状态、构建步骤与已知边界请以 [README](README.md) 和 [开发与架构](docs/DEVELOPMENT.md) 为准。

- 日期：2026-12-28
- 固件版本号：`1.0.0-shifen`（`GET /api/ping` 的 `firmware` 字段）
- 工程目录：`E:\works\08-Random\shifen-sticky`
- 结论：**ESP-IDF v5.4 构建通过 + PSRAM 预检通过 + host 逻辑测试通过**。
  **未烧录、未上电启动、未写真机** —— 按要求没有写 COM30；真机现象尚未验证。

## 1. 工具链与构建（已实际执行）

```powershell
cd E:\works\08-Random\shifen-sticky
$env:IDF_PATH='E:\Espressif\esp-idf-v5.4'
$env:IDF_TOOLS_PATH='E:\Espressif\idf-tools'
. "$env:IDF_PATH\export.ps1"
idf.py --version          # ESP-IDF v5.4-dirty（v5.4 checkout）
idf.py set-target esp32s3 # exit 0，重新生成 sdkconfig（旧 sdkconfig 备份在 backup/sdkconfig.baseline）
idf.py build              # exit 0
```

日志：`logs\set-target.log`、`logs\build.log`、`logs\preflight.txt`、`logs\size.log`、
`logs\host-tests.log`。最后一次 `idf.py build` 无 error、无 warning
（`Select-String 'error:|FAILED:|warning:' logs\build.log` 为空）。

- 实际 build 目录：`E:\works\08-Random\shifen-sticky\build`
- 应用镜像：`build\shifen_sticky_firmware.bin` — **2,051,696 bytes (0x1f4e70)**
  （4 MiB factory 分区余量约 0x20b190 字节 ≈ 51%）
- Bootloader：`build\bootloader\bootloader.bin`（0x0，21008 bytes）
- 分区表：`build\partition_table\partition-table.bin`（0x8000，3072 bytes）
- `build\flasher_args.json`：bootloader 0x0、partition table 0x8000、app 0x10000，
  flash mode dio / 32MB / 80m。
- 重要：`sdkconfig.defaults` 改为自定义分区表；旧 `sdkconfig` 已被 `set-target` 重置为
  新默认值。`partitions.csv` 的注释必须保持 ASCII（Windows 下 IDF 的 partition
  tool 用 ANSI 编码读取该文件，中文注释曾导致 `UnicodeDecodeError`；已修复）。

### 模数选择（与基线可共存）

- `sdkconfig.defaults`：`esp32s3`、`CONFIG_ESPTOOLPY_FLASHSIZE_32MB=y`、
  `CONFIG_PARTITION_TABLE_CUSTOM=y` + `partitions.csv`、`SPIRAM=y`、
  `SPIRAM_MODE_OCT=y`、`SPIRAM_SPEED_80M=y`、`CONFIG_ESP_MAIN_TASK_STACK_SIZE=12288`、
  `FREERTOS_HZ=1000`、`GPIO_CTRL_FUNC_IN_IRAM=y`、`ESP_CONSOLE_SECONDARY_NONE=y`、
  `IDF_EXPERIMENTAL_FEATURES=y`。其余 PSRAM boot init / USE_MALLOC 等由 IDF 默认生成。
- `main/CMakeLists.txt` 现在只编译 ReinforcedExam 强化考试智能体 需要的源码（见 README 的 source map），
  不再链接旧 dashboard 的 pages/app 逻辑；旧源码留在原处作参考，未修改其内容
  （`sticky_touch.cpp/.h` 是唯一改动过的官方设备文件：仅增加可选 tap 回调）。
- `main/REQUIRES` 显式包含 `esp_psram`、`esp_http_server`、`esp_wifi`、`esp_netif`、
  `esp_event`、`nvs_flash`、`esp_partition`、`json`、`seeed_epaper`、`gt911` 等；
  `EMBED_FILES "ui/cjk16.bin" "ui/cjk24.bin"` 把字库嵌入固件（符号
  `_binary_cjk16_bin_start` 等，位于 flash 地址 0x3c… 区间）。
- 未改 `components/seeed_epaper`、`components/gt911` 等 vendor 组件；SSD1677/SSD2677
  自动探测与 180° 适配、board power latch、PSRAM 配置保持原样。

### PSRAM 预检（官方 skill 要求，已通过）

来源：`logs\preflight.txt`（每次最终 build 后重跑）

```
project target: esp32s3
esp_psram in build_components: True (of 112 components)
CONFIG_SPIRAM=1
CONFIG_SPIRAM_MODE_OCT=1
CONFIG_SPIRAM_BOOT_INIT=1
CONFIG_SPIRAM_USE_MALLOC=1
CONFIG_SPIRAM_USE_CAPS_ALLOC=<absent>
map: 0x4200c3e4 esp_psram_init
app bin: 2051696 bytes (0x1f4e70)
```

即：`build/project_description.json` 的 `target == esp32s3`、`build_components`
包含 `esp_psram`；`build/config/sdkconfig.h` 的四个 PSRAM 必需配置均为 1；
`build/shifen_sticky_firmware.map` 中 `esp_psram_init` 有链接地址。
真机 PSRAM 检测/堆初始化仍需启动日志确认。

## 2. 分区与持久化设计

`partitions.csv`（新布局，总占用到 0x490000）：

| Name | Type/Subtype | Offset | Size | 说明 |
|---|---|---|---|---|
| nvs | data/nvs | 0x9000 | 0x6000 (24 KiB) | WiFi NVS + `shifen/ap_pass`（仅 AP 密码） |
| phy_init | data/phy | 0xF000 | 0x1000 | PHY 校准数据 |
| factory | app/factory | 0x10000 | 0x400000 (4 MiB) | 应用 |
| shifen | data/0x40 | 0x410000 | 0x80000 (512 KiB) | 学习包、事件队列、抑制集合、seq |

已从 `build/partition_table/partition-table.bin` 解析确认上述 4 条记录（type/subtype/
offset/size 名均正确）。旧的 `singleapp_large` 布局已被替换；官方 flash 配置中的
32MB flash 足以覆盖。

`main/sticky_store.cpp` 的 `shifen` 分区内部布局（不使用 SD、不依赖文件系统）：

- Pack slot A @ +0x00000、B @ +0x1A000（各 106,496 bytes，payload ≤ 96 KiB = 98,304）
- State slot A @ +0x34000、B @ +0x44000（各 65,536 bytes，payload ≤ 60 KiB = 61,440）
- 每槽 32-byte header：magic (`SPK1`/`SST1`)、version=1、kind、length、CRC32、
  generation、reserved。payload 以 4KB 分块、4-byte 对齐写入（末块补零）；**header 最后写**。
- 每次更新：擦除并写“非活动”槽 → 重算 generation（旧最大 +1）→ 成功后切换。
  上电同时校验 magic/length/CRC32/generation，选 generation 最大的**有效**槽；
  最新槽损坏时回退到另一个槽（host test 覆盖）。
- Pack 是收到的合法 pack JSON 原文（原样持久化并在 `GET /api/pack` 原样返回）。
- State JSON（cJSON）：`{"v":1,"nextSeq":N,"packId":"…","lastSyncAt":…,"suppressed":[…],"events":[…]}`
  - `nextSeq`：下一个待分配 seq，从 1 起；重启/ack/换 pack 都不回退；载入时与事件最大 seq 取 max+1。
  - `suppressed`：本 pack 已确认的 issueId（换 `packId` 清空；同 `packId` 重发保留）。
  - `events`：待回传 result 事件（含旧 pack 事件），最多 256 条；`ack(uptoSeq)` 仅移除
    `seq ≤ uptoSeq`，保留更大 seq；ack 幂等。state JSON 超过 60 KiB 或事件超 256 时
    接口明确报 500 错误（不静默丢事件/不回滚旧数据）。
- 写包顺序：先写 pack 槽 → 再写 state（`packId`, `lastSyncAt`, 新 pack 时清
  suppressed）。若 pack 写成功而 state 写失败：接口返回 500 并通知 UI 刷新，运行内存
  按将要落盘的状态对齐；下次启动 `packId` 对不上时只重置 suppressed、保留 events。
- 首次启动/两槽都坏：运行内存当空状态；AP/HTTP 仍工作。`sticky_store_init()` 找不到
  分区或太小 → 记录 `last_error`，其余逻辑照常启动，UI 显示 `注意：…`，API 返回
  500 storage unavailable。

容量依据：手机 `buildStickyPack` 最多 30 issues × 约 300 字段字节、8 天 plan、6 tasks；
实测样例（6 issues / 7 天 / 4 tasks）约 8 KB 量级，96 KiB 请求上限留有充足余量。

## 3. SoftAP / HTTP 实现要点

`main/sync_server.cpp`：

- NVS：`nvs_flash_init()`（NO_FREE_PAGES / NEW_VERSION 时 erase+init），namespace
  `shifen` key `ap_pass`；8 字符随机密码（`ABCDEFGHJKLMNPQRSTUVWXYZ23456789abcdefghijkmnpqrstuvwxyz`），
  存入 NVS；NVS 失败时用 MAC 派生 fallback（只在 RAM）。**不打印密码日志**。
- SSID `Shifen-Sticky-` + `esp_read_mac(ESP_MAC_WIFI_STA)` 的最后两字节大写十六进制
  （`XXYY`，共 4 hex 字符）；`esp_read_mac` 失败则随机。
- `esp_netif_init()` → `esp_event_loop_create_default()` → `esp_netif_create_default_wifi_ap()`
  → `esp_wifi_init` (`WIFI_INIT_CONFIG_DEFAULT`) → `set_mode(WIFI_MODE_AP)` →
  AP config（channel 1，WPA2_PSK，max_connection 2，pmf required=false）→ `esp_wifi_start()`。
  默认 AP netif 地址即 192.168.4.1（gateway/DHCP 由 IDF 默认 AP 配置提供）。
- HTTP：`httpd_start`（port 80，task stack 16384，`max_uri_handlers=20`，
  `max_resp_headers=16`，`lru_purge_enable=true`，`uri_match_fn=httpd_uri_match_wildcard`，
  recv/send timeout 8s，max_open_sockets 4）。
- 路由注册顺序（先精确后通配，`httpd_find_uri_handler` 取首个 method 匹配）：
  `GET /api/ping`、`GET /api/pack`、`POST /api/pack`、`GET /api/results`、
  `POST /api/results/ack`、`GET /`，然后 `OPTIONS /*`→204 CORS，
  `GET/POST/PUT/DELETE/PATCH /*`→404（已知路径时 405）JSON。
  （注意：使用 wildcard matcher 时精确路由不匹配带 `?query` 的同一路径；手机端不
  使用 query，未做兼容。）
- 所有 JSON 响应：`Content-Type: application/json`，`Access-Control-Allow-Origin: *`，
  `Cache-Control: no-store`。错误 `{"ok":false,"error":"…"}`；状态码 400/404/405/413/500。
- 请求体读取：按 `req->content_len` 分配 `std::string`；> 96 KiB（pack）直接 413
  `pack_too_large: body exceeds 98304 bytes`，发完响应后 `httpd_sess_trigger_close`
  丢弃该连接（避免未读完的 body 破坏 keep-alive）；读取超时/错误同样关闭连接。
  ack body 上限 2048 bytes；`uptoSeq` 必须是非负整数（≤ 2^53，> uint32 max 视为全 ack）。
- `POST /api/pack`：`parse_study_pack()`（cJSON，白名单、字段长度上限、数组上限、
  issue id 唯一、revision 必须存在；错误含位置）→ `sticky_store_replace_pack()` →
  通知 UI → `{"ok":true,"packId"}`。`GET /api/pack` 无包时 404。
- `GET /api/ping`：仅 `ok/device/firmware/packId/lastSyncAt` 五字段；`lastSyncAt`
  是最近一次成功 POST pack 时的设备 epoch-ms（0 表示从未同步）；`packId` 空串表示无包。
- cJSON 内存：在 `shifen_app_start()` 最开头用 `cJSON_InitHooks` 把 cJSON 的
  malloc/free 指向 PSRAM（失败退回 internal）。96 KiB JSON 的解析树因此不占
  internal RAM，不挤占 WiFi/HTTP 缓冲和任务栈。
- 设备时间：`shifen_time.cpp`——PCF8563 读到有效时间则作为 UTC-like epoch 写入
  `settimeofday`；否则用 `__DATE__/__TIME__` 的构建时间（近似）并打 warning；
  **设备时间只用于 deviceAt / lastSyncAt 展示，调度完全在手机**。

## 4. UI / 交互实现摘要

- 新 `main/shifen_app.cpp`：启动顺序 `board_init` → `sticky_sht40_init`(可选) →
  `sticky_charger_init`(可选) → `sticky_display_init` → RTC 读时间 → `sticky_store_init`
  → `app_event_init` → tap queue(长度 1) → `sticky_touch_set_tap_callback(on_touch_tap)`
  → `sticky_touch_init` → `shifen_sync_start(post_state_changed)` → `reload_snapshot()`
  → 主循环。
- 主循环单任务串行：`ui_render` → `sticky_display_refresh()`（四灰全刷，每次导航/
  评分/状态变化都全刷）→ 下一轮；空闲 1s 后 `sticky_display_standby()`。刷新是阻塞的，
  期间 tap 只入 1 槽队列（`xQueueOverwrite`，最新 tap 生效）；状态变化由 HTTP 任务
  置 `std::atomic<bool>` dirty 标志，主循环在 120ms 轮询/每次唤醒时重载。
- 重新加载：`sticky_store_get_snapshot()` 复制 pack JSON + 状态；`parse_study_pack`
  再解析（96 KiB 上限，PSRAM cJSON）；受 suppressed 过滤出 due issue；若 packId 变化
  则重置 planPage/reviewPage/reviewView/toast；若正在看的 issue 已不在 due 则退回列表；
  页码按最新数量 clamp。
- 触摸：`devices/sticky_touch.cpp` 在原有“抬手”分支中：若是横滑（≥120px）仍发
  AppEvent（app 当作上一/下一 tab 的辅助导航）；否则若 |dx|≤28 且 |dy|≤28，则调用
  `s_tap_handler(last_x,last_y)`。坐标是官方转换后的 800×480 逻辑坐标。回调只做
  `xQueueOverwrite`。
- `shifen_ui.cpp`：只读渲染 + 由渲染生成的 `Hotzone` 列表；tap 命中从后往前遍历
  （tab 最后注册），无状态副作用发生在渲染期。布局（800×480）：
  - 顶部黑条 44px：左 24px “ReinforcedExam 强化考试智能体”，右 16px 状态（热点已开/未启动 + 待回传条数或已同步）
  - 底部 tab：y=407..479，4×200×73，active 黑底白字
  - Today：标题 24px + 日期右对齐 16；headline 能 2 行放 24px 则 24，否则 16×2 行；
    divider；“最大提升机会”+24px 标题+why 16px×2 行；“今日主动作”+24px 标题（右
    约 N 分钟）+detail 16px×2 行；底部统计 `待确认 N 题 · 未完成任务 M 个`；空包有同步提示
  - Plan：标题“训练计划”+页码；一行任务 summary；每页 2 张卡（每卡 764×117：
    `第 N 天 · M 分钟`、24px 标题、detail 16px×2 行、`检查：…` 16px 截断）；
    分页栏 56px 高按钮（上一页/下一页 + 第 x / y 页），只有多页时出现
  - Review：列表 header `待确认 N 题 · 本轮已确认 M 题`（右上 toast）；每页 4 行
    764×62（标题 24px 截断 + meta 16px `语文/道法 · 第 s 阶段 · 点按开始确认`），
    整行热区；分页同 Plan。详情：meta 行 (`记忆确认 · 第 x / y 题`, 右学科/阶段)、
    标题、divider；问题页“先看题，再想答案”+题目（24px 最多 6 行，放不下自动降
    16px 最多 8 行，均带省略号）；底部“返回列表”180×56 与“显示答案”574×56。
    答案页：题目 16px×2 行→“参考答案”24px 最多 3 行（放不下降 16px 最多 7 行）→
    可能的“提示：advice”16px（仅剩余空间允许时）；底部三个 249×62 按钮
    “记住了/有点模糊/忘了”，分别对应 event rating good/hard/again。评分成功后
    写入存储→抑制→回列表→右上 toast `已记录：…`；失败时错误显示在顶部黑条右侧
    `注意：保存失败：…`（不遮挡评分按钮，可直接重试）。点当前“记忆确认”tab
    可从详情回列表。无 due 时显示
    “现在没有待确认的记忆”+已确认数/提示。
  - Records：标题 24 + 右上 `待回传 N 条` 24；学习包 id + 上次同步相对时间 16；
    “最近确认”最多 4 条（标题16截断 + 右评级 + 相对时间/seq）；底部手机同步框
    （热点、密码、`地址 http://192.168.4.1`、操作提示）或 AP 启动失败原因。
  - 错误提示：`state.error` 或 `view.storageError` 非空时取代顶部黑条右侧的
    热点状态文字（白字，单行截断），不遮挡任何按钮；下一次操作会清除 action
    error，store lastError 只在成功写入后由 store 清除。
- 热区最小高度已由 host preview 程序校验（`Hotzone.h >= 56`，所有 hotzone 都在屏内）。
- 字库：`tools/gen_cjk_font.py` 用 `C:\Windows\Fonts\NotoSansSC-VF.ttf`
  （Google Noto Sans SC 可变字体，OFL 1.1；OFL 文本从
  `https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/LICENSE`
  取得并存于 `main/ui/fonts/OFL.txt`）。字符集 = ASCII 0x20–0x7E + GB2312 全量
  6763 汉字与符号 + 常用扩展标点/箭头/勾（含 – — “ ” … ✓ → · 等）= 7,565
  codepoints（字体 cmap 中实际存在的）。
  - 16px、weight Medium：box 16×21（含 descent+guard），数据 355,579 bytes
  - 24px、weight Bold：box 24×30，数据 718,699 bytes
  - 生成文件格式 `SFN1`：24-byte header（w,h,count, offsets）+ 升序 codepoint 表
    (u32) + advance 表 (u8) + 1bpp MSB-first 行优先位图；由 `ui/cjk_font.cpp`
    解析（不依赖文件名/磁盘文件；运行期直接读 flash 指针）。
  - 渲染器：UTF-8 解码（非法序列→U+FFFD 并单字节前进；控制字符替换/跳过零宽），
    缺字→`?`；按字体 advance 比例排 ASCII、全角字符按 1em；自动换行、
    单行 ellipsis、末行截断 ellipsis、按宽度选 24/16 字号；`draw_text_centered_box`
    用于按钮。**host preview 已用真实字库数据渲染 14 张 800×480 图**（见
    `build-host/preview/*.png`）。
- 行为取舍：没有任务勾选（无 task 事件）；没有深睡/电源键 UI；确认过的 issue 不在
  本轮列表再出现；超出 96 KiB 的 pack 直接拒绝。

## 5. Host 测试（已运行通过，非真机验证）

脚本：`test\host\run_host_tests.ps1`（gcc/g++ MinGW，cJSON 取自 IDF checkout，
Pillow 可选转 PNG）。`logs\host-tests.log` 为最后一次完整输出。

| 测试 | 结果 |
|---|---|
| `study_pack_test.exe`（样例解析、字段/数量正确性、坏 JSON、schema、缺字段、重复 id、65 issues、最小包、1.0、数字 revision→字符串、超长字段上限） | **30 checks, 0 failures** |
| `store_test.exe write`（新表→写包→评价→重复抑制→非法 rating→results JSON 字段→ack(1)幂等→同 packId 保留→新 packId 清抑制留事件→seq 连续） | **44 checks, 0 failures** |
| `store_test.exe verify`（模拟重启：载入 pack/seq/事件/抑制→seq=3 继续→ack(2) 留 seq3→ack(3)→新 pack 留 seq→lastSyncAt） | **18 checks, 0 failures** |
| `store_test.exe corrupt`（把最新 state 槽 header magic 清零） | 2 checks, 0 failures |
| `store_test.exe fallback`（回退旧 state 槽→与当前 pack 对账只重置 suppressed→还能成功以 seq=4 写入） | **9 checks, 0 failures** |
| `ui_preview.exe`（14 张 800×480 host 渲染：无包空态、Today、Plan 两页、Review 列表/问题/答案/长题目/评分后、Records、AP 失败+存储错误、无 due、顶部错误条） | hotzone 校验 **0 failures** |

store 测试的 flash 仿真（`test/host/store_stubs.cpp`）按 NOR 特性只允许 1→0 写、
擦除为 0xFF、写入地址/长度 4-byte 对齐；每个 phase 是独立进程读写 `build-host\flash.bin`，
因此确实重新走 `sticky_store_init()`。未覆盖：真实 flash 掉电窗口、真实并发、HTTP
协议栈、触摸驱动。

## 6. 真机联调建议（给 main agent）

1. 从项目目录（已激活 IDF 5.4）执行 `idf.py -p <PORT> flash monitor`，确认
   `build\shifen_sticky_firmware.bin` 与 bootloader/partition table 都被写入
   （partition table 必须更新，否则没有 `shifen` 分区）。本环境未执行此步。
2. 启动串口应看到（均为正常 INFO/WARN）：
   - `shifen_store: ready: pack=0 (0 bytes, slot -1, gen 0), events=0, nextSeq=1, suppressed=0, stateSlot=-1`
   - `shifen_sync: SoftAP ready: ssid=Shifen-Sticky-XXXX, url=http://192.168.4.1`
   - `shifen_app: clock source in use: rtc` 或 `build-timestamp`
   - `shifen_app: state: pack=0 packId= ...`
   - `shifen_app: painted page=0 reviewView=0 due=0 pending=0`
   - 触摸点按有 `sticky_touch: Tap: (x,y)` 日志；滑动有 `Swipe: ...` 日志。
   若显示 `display init failed` / `state: pack=0` 等可按日志定位。
3. 屏幕首帧应为左上“ReinforcedExam 强化考试智能体”、黑色状态条（热点已开 · 等待同步）、空状态提示、
   底部四 tab。底部“记录”页应显示真实 SSID 与 8 位密码。
4. 手机连接热点后（或电脑连热点）：
   ```powershell
   curl.exe -i http://192.168.4.1/api/ping
   curl.exe -i -X OPTIONS http://192.168.4.1/api/pack -H "Origin: null" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: content-type"
   curl.exe -i -X POST http://192.168.4.1/api/pack -H "Content-Type: application/json" --data-binary "@test\host\sample_pack.json"
   curl.exe -i http://192.168.4.1/api/pack
   curl.exe -i http://192.168.4.1/api/results
   ```
   期望：ping `ok:true, device:"sticky", firmware:"1.0.0-shifen", packId:"", lastSyncAt:0`；
   OPTIONS 204 且 `Access-Control-Allow-Origin: *` + `Access-Control-Allow-Headers: Content-Type`；
   POST pack 200 `{"ok":true,"packId":"cycle-1-3"}`；UI 自动重画 Today；
   GET results `{"packId":"cycle-1-3","events":[],"lastSeq":0}`。
5. 在“记忆确认”点一题→显示答案→点“记住了”，串口有 `review recorded: seq=1 rating=good`，
   屏幕回列表且该 issue 消失、toast、Records 待回传 1 条；`GET /api/results` 应含带
   `baseRevision`/`packId`/`deviceAt` 的事件；`POST /api/results/ack {"uptoSeq":1}` 后
   events 空、lastSeq 仍 1。重启后（或断电重上电）pack/事件/下一 seq 应保留。
6. 若需从“干净空状态”重测，可在获得授权后只擦除 `shifen` 分区（0x410000，0x80000），
   不要用整片擦除（会丢出厂备份/校准/NVS）；需要重新显示“空状态”也可以发新 packId 覆盖。
   本任务未执行任何擦除/写入。
7. 真机首次若屏幕黑/花：确认使用的是本 build 的 bootloader+分区表+app 整包烧录；
   查看 `sticky_display`/`shifen_app` 日志；PSRAM 预检已过，但真机 PSRAM 初始化仍需日志确认。

## 7. 变更文件清单

新增（main）：`shifen_app.cpp/.h`、`shifen_ui.cpp/.h`、`study_pack.cpp/.h`、
`sticky_store.cpp/.h`、`sync_server.cpp/.h`、`shifen_time.cpp/.h`、`shifen_version.h`、
`ui/cjk_font.cpp/.h`、`ui/cjk16.bin`、`ui/cjk24.bin`、`ui/fonts/OFL.txt`。

修改：`main/main.cpp`（入口改为 shifen_app_start）、`main/CMakeLists.txt`（新的
source/requirements/embed 列表）、`main/devices/sticky_touch.cpp/.h`（仅新增
`sticky_touch_set_tap_callback` 与 ≤28px 抬手 tap 分支）、根 `sdkconfig.defaults`
（自定义分区表、主栈 12288）、根 `sdkconfig`（由 set-target 重新生成）、根
`partitions.csv`（新增）、根 `README.md`（重写为ReinforcedExam 强化考试智能体说明；原官方 README 移到
`backup/official-dashboard-README*.md`）。`README-ZH.md` 也移入 `backup/`。

新增（工具/测试/文档/日志）：`tools/gen_cjk_font.py`、`test/host/*`（sample_pack.json、
ui_preview.cpp、study_pack_test.cpp、store_test.cpp、store_stubs.cpp、stubs/*、
run_host_tests.ps1）、`README.md`、`BUILD-NOTES.md`、`logs/*`、`build-host/*`
（包含 host 可执行文件、仿真 flash 和 preview PPM/PNG）。

未改动：`study-helper` 手机端、vendor `components/*`、`managed_components/*`、
旧 pages/app 源码。没有提交 git（项目本身不是 git 仓库）、没有 flash、没有写 COM30。

## 8. 已知缺口 / 未验证清单

- ❗ 真机：烧录、首次启动、显示首帧/四阶灰/刷新、GT911 tap 与滑动、SoftAP 可见性、
  手机 file:// → 192.168.4.1 的实际 CORS/preflight、断电重启持久化 —— **全部待 main agent
  在授权后验证**，本记录不声称通过。
- 任务勾选（task 事件）未实现；Plan 页任务为只读摘要。
- 不提供已完成 issue 浏览/重新打开；无复习到期本地调度（按设计归手机）。
- 无深睡/电源键菜单；板级 POWER_HOLD/POWER_LOCK 与充电使能在启动时保留。
- 无 emoji；GB2312 之外罕见汉字与未加入的符号显示为 `?`；过长文本有省略号截断。
- RTC 无效时 deviceAt/lastSyncAt/相对时间基于构建时间，仅展示用。
- 精确路由不匹配 `?query`；手机端不使用 query（未知路径与 query 仍由 wildcard 兜底为
  405/404，CORS 字段齐）。
- 若显示初始化失败，固件进入 headless（HTTP 仍可用），不重试显示；若 AP/HTTP 失败，
  UI 记录错误并保持离线功能。
- NVS 仅 24KB，已够 WiFi + 一个小字符串；若未来 NVS 不够可自建分区扩容。
