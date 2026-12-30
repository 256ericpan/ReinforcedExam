# 开发与架构 · Development

[项目主页](../README.md) · [中文使用指南](USER-GUIDE.zh-CN.md) · [English user guide](USER-GUIDE.en.md) · [功能截图](SCREENSHOTS.md)

本文档面向修改固件或调用同步接口的开发者；第一次使用请看 [中文使用指南](USER-GUIDE.zh-CN.md)。

## 1. 硬件与固件

| 项目 | 值 |
| --- | --- |
| 目标板 | Seeed reTerminal Sticky V1.0 |
| SoC / 存储 | ESP32-S3，32 MB flash，8 MB octal PSRAM |
| 屏幕 | 800×480 四级灰阶电子纸；逻辑画布为 480×800 竖屏 |
| 触摸 | GT911 |
| 固件 | ESP-IDF v5.4，版本 `1.0.0-shifen`（`GET /api/ping`） |

主要硬件驱动沿用官方 OSHW 组件。`sticky_touch` 增加了可选 tap 回调：按下后移动不超过 28 px 的释放算点击；现有的 ≥120 px 水平滑动仍映射为上一页/下一页。触摸回调只把坐标投递到一个单槽队列，不执行刷新、flash 或网络操作。

## 2. 数据流

```mermaid
flowchart LR
    P["手机 · 周测本<br/>拍卷 / 诊断 / 问题本"] -->|"POST /api/pack"| S["Sticky · 电子纸<br/>今日 / 计划 / 记忆确认"]
    S -->|"GET /api/results"| P
    P -->|"合并结果 · ACK · 新 pack"| S
    S --- F["内部 flash<br/>A/B 学习包 + A/B 状态"]
```

一次手机端「与 Sticky 同步」是严格顺序的事务：

1. `GET /api/results` 拉回设备上的记忆确认事件；
2. 按 `baseRevision` / `baseDone` 校验并合并到手机问题本 / 本周任务；
3. 保存成功后 `POST /api/results/ack` 确认已处理的序号；
4. 用合并后的状态生成并 `POST /api/pack` 最新学习包。

## 3. 终端 UI

逻辑 Canvas 为 **480×800 竖屏**；`sticky_display.cpp` 在发送面板前做竖屏到 800×480 原生帧缓冲的软件旋转，`sticky_touch.cpp` 将 GT911 坐标变换到同一竖屏坐标系。

- 顶部黑条 44 px：产品名 + 热点 / 待回传 / 同步状态；
- 底部四标签：**今日 / 计划 / 记忆确认 / 记录**，每个触控区 120×68 px；
- 所有可点击区高度 ≥56 px；点击和水平滑动均可切换标签；
- **今日**：试卷标题 / 日期、最大提升机会、今日主动作、待确认与未完成任务数；
- **计划**：每页 3 个训练日卡片（标题、说明、分钟、检查），任务概览只读；
- **记忆确认**：每页 6 道到期问题；点题 → 看题 → 显示答案 → `记住了 / 有点模糊 / 忘了`；同一 `packId` 内已确认的题不再显示；
- **记录**：待回传、最近确认、packId、上次同步时间、SoftAP 名称 / 密码 / `http://192.168.4.1`。

中文点阵字体来自 Noto Sans SC（SIL OFL 1.1）：16 px Medium + 24 px Bold，GB2312 常用字和标点共 7,565 字形；字体缺失字符显示 `?`，不支持 emoji。字体生成器：`tools/gen_cjk_font.py`；许可：[`main/ui/fonts/OFL.txt`](../main/ui/fonts/OFL.txt)。

### 省电与休眠状态机

- 电池供电（`sticky_charger_read()` 报外部供电不存在）且连续 **2 分钟**没有触摸、按键或 HTTP 引起的数据刷新时，`shifen_app.cpp` 进入深度睡眠；
- 进入前：`ui_render_sleep()` 画休眠页 → 灰度全刷 → `sticky_touch_stop()` → `sticky_display_sleep()` → `sticky_power_enter_deep_sleep()`；
- `sticky_power_enter_deep_sleep()` 是官方底层，保留电源保持 / 锁定，设置 **AI 键（GPIO4）** 为 EXT1 低电平唤醒源；UP/DOWN 键仍用于翻页，但不作为唤醒源；
- 唤醒后系统从 app_main 正常启动，从 `shifen` 分区恢复学习包、事件和状态，UI 从「今日」开始；
- **USB / 外部供电时不自动休眠**，方便配网与调试；长按 AI 键约 2 秒仍可手动休眠；
- 深度睡眠会停止 Wi-Fi、触摸轮询和屏幕刷新，电量保留由硬件电源保持电路决定。

## 4. SoftAP + HTTP 同步接口

- 热点：`Shifen-Sticky-XXXX`（XXXX 为 STA MAC 末两字节大写十六进制）；
- WPA2-PSK 密码：首次启动生成 8 位随机密码并保存到 NVS；显示在终端「记录」页，不写日志；
- HTTP 端口 80；所有响应包含 `Access-Control-Allow-Origin: *` 与 `Cache-Control: no-store`；
- `OPTIONS` 返回 204，允许 `Content-Type`。

| Method | Path | 说明 |
| --- | --- | --- |
| GET | `/api/ping` | 设备状态、固件版本、当前 packId、上次同步时间 |
| GET | `/api/pack` | 当前学习包 JSON；无包返回 404 |
| POST | `/api/pack` | 校验并保存学习包；92/96 KiB 限制，超限返回 413 |
| GET | `/api/results` | `{"packId","events":[…],"lastSeq":N}` |
| POST | `/api/results/ack` | `{"uptoSeq":N}` 只删除 `seq <= N` 的事件 |
| GET | `/` | 极简中文配网 / API 索引页 |

学习包校验：`schemaVersion == 1`、非空 `packId`、非空 `exam.title`；issues ≤64、tasks ≤32、plan ≤24；issue id 唯一且有 `id`/`revision`。错误为 `{"ok":false,"error":"…"}` 并带明确 HTTP 状态码。

记忆确认事件格式：

```json
{"seq":1,"kind":"review","packId":"cycle-1-3","issueId":"issue-001",
 "baseRevision":"1:3:1798450000000","rating":"good","deviceAt":1798451000000}
```

同 `packId` 重新下发保留已确认抑制表与未确认事件；新 `packId` 只清抑制表，不丢未确认事件。`lastSeq` 是已分配的最大序号，ack 和换包都不会回退。

## 5. 持久化

自定义分区表（`partitions.csv`）：

| 名称 | 类型/子类型 | 偏移 | 大小 |
| --- | --- | --- | --- |
| nvs | data/nvs | `0x9000` | `0x6000` |
| phy_init | data/phy | `0xF000` | `0x1000` |
| factory | app/factory | `0x10000` | `0x400000`（4 MB） |
| shifen | data/0x40 | `0x410000` | `0x80000`（512 KiB） |

`shifen` 内有两份 pack 槽（各 0x1A000，payload ≤96 KiB）与两份 state 槽（各 0x10000，payload ≤60 KiB）。每条记录含 32 字节头：magic、version、kind、length、CRC32、generation（存放在末尾）。每次写入空闲槽：写一半断电时旧记录仍有效；启动时选择 generation 最大且校验通过的槽。pack 与 state 是独立的 A/B；若 pack 写成功而 state 没有，启动校准只重置当前 pack 的抑制表，不丢 events。

state 持久化 `packId`、`nextSeq`（从 1 开始，跨重启和 ack 单调）、`lastSyncAt`、`suppressed` issue id 表、待确认事件 JSON。上限：256 个事件、256 个抑制 id、60 KiB 状态 JSON；容量满时 API 返回错误，不静默丢数据。`deviceAt`/`lastSyncAt` 优先取 PCF8563 RTC；RTC 无效时用固件构建时间近似。**艾宾浩斯调度始终用手机合并时的时钟，设备时间只用于展示。**

## 6. 源码地图

| 路径 | 职责 |
| --- | --- |
| `main/main.cpp` | `app_main()` → `shifen_app_run()` |
| `main/shifen_app.cpp/.h` | 启动、恢复快照、触摸/按键/滑动分发、渲染循环、自动休眠计时、cJSON PSRAM hooks |
| `main/shifen_ui.cpp/.h` | 纯 480×800 渲染、布局、热区、休眠页 |
| `main/ui/cjk_font.cpp/.h` + `cjk16.bin` / `cjk24.bin` | 嵌入点阵字体解析、UTF-8 解码、测量 / 换行 / 省略号、blit |
| `main/study_pack.cpp/.h` | 有界 cJSON 学习包模型与校验 |
| `main/sticky_store.cpp/.h` | `shifen` 分区 A/B 快照、CRC32、抑制表、事件、ack |
| `main/sync_server.cpp/.h` | NVS 密码、SoftAP、HTTP 路由、CORS、413 |
| `main/shifen_time.cpp/.h` | RTC / 构建时间 epoch-ms |
| `main/devices/sticky_display.cpp/.h` | 显示初始化、480×800→面板旋转、Gray4 全刷、休眠 |
| `main/devices/sticky_touch.cpp/.h` | GT911 轮询、竖屏坐标变换、tap 回调 |
| `main/devices/sticky_buttons.cpp/.h` | 官方 UP / DOWN / AI 按钮驱动；AI 长按发出 `EnterDeepSleep` |
| `main/devices/sticky_power.cpp/.h` | 官方深度睡眠入口与 AI 键 EXT1 唤醒 |
| `partitions.csv`, `sdkconfig.defaults` | 分区表、32 MB flash、octal PSRAM、12 KiB main stack |
| `test/host/*` | 主机端验证与 UI 预览（不编入固件） |
| `docs/app/` | 手机 PWA 运行文件镜像；GitHub Pages 部署自 `main` 的 `/docs`，根 `docs/index.html` 跳转到 `app/phone.html` |
| `components/*`, `main/devices/sticky_{rtc,sht40,charger}.cpp` | 官方板级 / 传感器 / 充电驱动，基本未改 |

## 7. 构建与烧录

需要 ESP-IDF v5.4（当前开发环境位于 `E:\Espressif\esp-idf-v5.4`，工具在 `E:\Espressif\idf-tools`；普通 v5.4 安装也可）。

```powershell
idf.py set-target esp32s3   # 首次配置；会重写 sdkconfig
idf.py build
idf.py -p PORT flash        # PORT 填实际授权串口，例如 COM30
```

产物在 `build/`：

- app：`build/shifen_sticky_firmware.bin`（0x10000，factory，4 MB）
- bootloader：`build/bootloader/bootloader.bin`（0x0）
- 分区表：`build/partition_table/partition-table.bin`（0x8000）

`idf.py flash` 会写 bootloader、分区表和 app，但不擦除 `shifen` 数据分区；如换到新板/恢复出厂请先备份整片 flash，不要拿个人设备备份当发布物。

## 8. 验证

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File test\host\run_host_tests.ps1
```

- `study_pack_test.exe`：30 checks，0 failures（学习包校验 / 边界 / 容忍回退）
- `store_test.exe` `write → verify → corrupt → fallback`：44 + 18 + 2 + 9 = 73 checks，0 failures（A/B 槽、CRC、重启、单调 seq、同/新 packId、部分 ack、损坏回退）
- `ui_preview.exe`：15 个 host 预览画面（含休眠页）+ 热区检查（≥56 px 高且都在画面内），0 failures；输出在 `build-host/preview/`

真机已验证：ESP32-S3 rev0.2 / 8 MB PSRAM / 32 MB flash、SSD1677、GT911、SoftAP `Shifen-Sticky-XXXX`、从 `shifen` 分区重启恢复、真实手机 `file://` 单文件同步、`记住了` 由设备回到手机（手机显示「收到 1 条记录，采用 1 条」，设备事件队列清空，下一包问题数从 7 变 6）。竖屏 480×800 固件也已烧录启动通过。**改版前**的完整合并镜像（SHA-256 `B2DD2E53FFC3BF50B117B62DBBA71B4EFA56BF0F7383A8118FE78B171EFE3B0C`）已通过 COM30 烧录到 0x0：启动日志确认 8 MB PSRAM、SSD1677、GT911、SoftAP、原有学习包（8592 bytes）与 UI 首帧正常。自动休眠、USB 供电保持和 AI 键长按 / 唤醒尚待人工实际操作验证。

**应援团文案改版（2026-12-30）**：`idf.py build` 成功，`idf.py merge-bin` 生成新的完整镜像 `release/ReinforcedExam-1.0.0-full.bin`：2,139,200 bytes，SHA-256 `576CD152E233B2C5FB1063002C1F899ED3437BC1CEF655D3A783F822F441F844`；首字节 `E9`、`0x8000` 分区表 magic `AA 50`，host 15 个预览画面通过。界面保留了应援团视觉，但撤掉了战争隐喻、空喊口号和过度鸡血文案，改为具体、克制、不评判的鼓励。**这个新镜像尚未烧入真机验证**：构建时 COM30 不在线，唯一的 COM20 是 MAC `28:84:85:22:dd:40` 的另一块 ESP32-S3，不能当 Sticky 烧录。重新接上 Sticky 后，需先 `0x0` 烧入当前 release 镜像并确认启动与中文文案显示正常，才能勾选投稿表单的“真机实测”。

## 9. 已知边界与后续

- 终端「计划」页是只读的；任务勾选回传（task events）未实现，记忆确认事件正常回传；
- 自动休眠（电池供电 2 分钟无操作）与 AI 键唤醒已实现、编译并烧录到真机，但断电 / 按键的完整操作链尚未人工复核；没有屏上可调的超时 / 电源菜单；USB 供电时不自动休眠；
- 同一 packId 内已确认题目不能重看，也没有“浏览全部 / 再测”；
- 中文只覆盖 GB2312 + 额外标点，不支持 emoji；超出文本用省略号截断；
- RTC 无效时 `deviceAt` / `lastSyncAt` 为近似时间；
- 显示初始化失败时只在日志记录并继续 headless HTTP；SoftAP/HTTP 失败时界面可见并仍可离线使用；
- AP 固定 channel 1、最多 2 个客户端，无 mDNS / STA 模式；
- 手机端源码在配套的 `study-helper` 工程里（`src/phone*.js`），本仓库是终端固件与使用文档；手机端单文件构建目前不随这个固件仓库分发。

更早的首次交付记录与构建证据见 [BUILD-NOTES.md](../BUILD-NOTES.md)（历史记录；以本文档和 README 的现状为准）。
