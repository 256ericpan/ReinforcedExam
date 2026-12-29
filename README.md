<div align="center">
  <img src="docs/assets/banner.svg" alt="ReinforcedExam 强化考试智能体" width="100%">
</div>

<h1 align="center">ReinforcedExam 强化考试智能体</h1>

<p align="center"><strong>从自己的试卷出发，用最小的精力拿回最值得的几分。</strong></p>

<p align="center">
  <a href="docs/USER-GUIDE.zh-CN.md">中文使用指南</a> ·
  <a href="docs/USER-GUIDE.en.md">English User Guide</a> ·
  <a href="docs/SCREENSHOTS.md">全部截图</a> ·
  <a href="docs/DEVELOPMENT.md">开发与架构</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/ESP--IDF-v5.4-1f6e5b?style=flat-square" alt="ESP-IDF v5.4">
  <img src="https://img.shields.io/badge/board-reTerminal%20Sticky%20V1.0-1f6e5b?style=flat-square" alt="reTerminal Sticky V1.0">
  <img src="https://img.shields.io/badge/display-480x800%20Gray4-1f6e5b?style=flat-square" alt="480x800 Gray4">
  <img src="https://img.shields.io/badge/firmware-1.0.0--shifen-1f6e5b?style=flat-square" alt="firmware 1.0.0-shifen">
  <img src="https://img.shields.io/badge/license-MIT-1f6e5b?style=flat-square" alt="MIT license">
  <img src="https://img.shields.io/badge/host%20tests-PASS-ef895d?style=flat-square" alt="host tests pass">
</p>

面向中学生的 **「试卷 → 诊断 → 最小行动 → 记忆确认」** 学习闭环。手机负责从自己的卷子里看见问题，reTerminal Sticky 电子纸终端负责每天只提醒当前最值得做的那一件小事；记忆结果回到手机，进入下一次复习。

## 为什么它更省力

- **不用抄错题本。** 拍下原卷、答题卡或老师讲评（最多 12 张），DeepSeek 自动整理失分点、考点、错因和练法，再收进问题本。
- **不用研究整页报告。** 复盘页顶部只展示「今天只做这一件」：到期记忆确认 → 未通过自测的弱项 → 主线任务，点一下就开始。
- **不用一直在手机前。** 学习包和记忆确认同步到 480×800 竖屏电子纸，离线也能看题、想答案、做确认；下一次同步把结果带回手机。
- **数据留在自己手里。** 手机 localStorage / IndexedDB 本地保存；Sticky 只用自带 SoftAP + HTTP 通信，不保存 API Key。

```mermaid
flowchart LR
    A["自己的周测<br/>原卷 / 答题卡 / 讲评"] --> B["手机 · 周测本<br/>诊断 → 知识图谱 → 问题本"]
    B -->|"最小行动"| C["今天只做这一件<br/>1 分钟记忆确认 / 自测 / 主线任务"]
    C -->|"POST /api/pack"| D["Sticky · 电子纸<br/>今日 / 计划 / 记忆确认"]
    D -->|"GET /api/results"| B
    D --- E["内部 flash<br/>A/B 快照 · CRC32"]
```

## 界面预览

点击缩略图打开原图；也可以从[全部 13 张截图](docs/SCREENSHOTS.md)中浏览。

| 手机 · 上传试卷 | 手机 · 复盘：今天只做这一件 |
| --- | --- |
| <a href="docs/screenshots/phone-upload.png"><img src="docs/screenshots/phone-upload.png" width="148" alt="手机端上传界面"></a> | <a href="docs/screenshots/phone-review.png"><img src="docs/screenshots/phone-review.png" width="148" alt="手机端复盘页"></a> |
| **Sticky · 今日** | **Sticky · 记忆确认答案** |
| <a href="docs/screenshots/terminal-today.png"><img src="docs/screenshots/terminal-today.png" width="148" alt="Sticky 今日页"></a> | <a href="docs/screenshots/terminal-review-answer.png"><img src="docs/screenshots/terminal-review-answer.png" width="148" alt="Sticky 记忆确认答案页"></a> |

> 截图由真实 UI 代码和示例数据生成。手机上传图里的试卷为合成占位图，不包含真实考生信息。

## 两端，各做一件事

| 手机 · 周测本 | reTerminal Sticky · 学习终端 |
| --- | --- |
| **拍卷**：单张也能开始，最多 12 张；自动抽取分数、总分和科目（看不清的会标 AI 估分） | **今日**：标题、最大提升机会、今日主动作、待确认数 |
| **复盘**：33 个考点三态图谱（确定会 / 不会 / 待测）、1 分钟自测、5–7 天训练计划 | **计划**：每页 3 张训练日卡；学习包来自手机 |
| **练习**：自动收题、艾宾浩斯间隔、`记住了 / 有点模糊 / 忘了`、手动标记已解决 | **记忆确认**：每页 6 题；点开 → 看题 → 显示答案 → 评分 |
| **档案**：原卷照片、详细报告、重新分析、删除；**备份**：JSON 导出 / 恢复 | **记录**：待回传、最近确认、热点名 / 密码 / 地址 |
| **终端同步**：拉结果 → 校验合并 → ACK → 下发新学习包 | **离线**：数据落内部 flash，重启不丢；不保存密钥 |

## 三步用起来

1. **拍** — 用手机打开 `ReinforcedExam.html` 单文件版，在「拍卷」里选择原卷 / 答题卡，点「让 DeepSeek 看图诊断」。
2. **做** — 进「复盘」，从顶部「今天只做这一件」开始；完成后卡片会自动换到下一件最小的事。
3. **同步** — 手机 Wi-Fi 连接 `Shifen-Sticky-XXXX`（密码在终端「记录」页）→ 手机「终端」→「与 Sticky 同步」。同步后切回原 Wi-Fi。

详细步骤、截图和 FAQ：[中文](docs/USER-GUIDE.zh-CN.md) · [English](docs/USER-GUIDE.en.md)。

## 构建固件

需要 ESP-IDF v5.4；普通 v5.4 环境即可。

```powershell
idf.py set-target esp32s3   # 首次配置；会重写 sdkconfig
idf.py build
idf.py -p PORT flash monitor   # PORT 填实际串口，例如 COM30
```

主要产物：`build/shifen_sticky_firmware.bin`（factory 0x10000，4 MB）。`idf.py flash` 写 bootloader、分区表和 app，不擦除 `shifen` 数据分区。接口、分区、A/B 持久化、源码地图和本机验证步骤都在[开发与架构](docs/DEVELOPMENT.md)。

```powershell
# 无需 ESP32 的 host 检查（MinGW g++ + ESP-IDF 的 cJSON）
powershell -NoProfile -ExecutionPolicy Bypass -File test\host\run_host_tests.ps1
```

## 当前状态

- ✅ **480×800 竖屏 UI**：四页、热区 ≥56 px、点击 / 水平滑动切换
- ✅ **真机闭环**：手机同步 → Sticky 做记忆确认 → 手机拉回并合并（「收到 1 条记录，采用 1 条」）；下一包题目从 7 变 6
- ✅ **掉电安全**：pack / state 各自 A/B 槽 + CRC32；重启恢复，superseded 事件不丢
- ✅ **Host 验证**：study pack 30 checks、store 73 checks、UI 14 个预览 0 failures
- ⏳ 计划页仍是只读（任务勾选回传待做）；深度睡眠 / 电源键菜单未实现
- ℹ️ 品牌改名后的固件已在本机编译通过；Sticky 的 COM30 重新接上后需补烧录

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [中文使用指南](docs/USER-GUIDE.zh-CN.md) | 适合学生 / 家长：逐步使用、截图、FAQ、限制 |
| [English User Guide](docs/USER-GUIDE.en.md) | Same guide in English |
| [功能截图](docs/SCREENSHOTS.md) | 手机端 7 张 + Sticky 6 张，点击小图看原图 |
| [开发与架构](docs/DEVELOPMENT.md) | 数据流、HTTP API、分区与持久化、源码地图、构建 / 验证 |
| [BUILD-NOTES.md](BUILD-NOTES.md) | 首次交付时的构建证据与历史记录 |

## 许可与致谢

- 本仓库的项目源码采用 [MIT License](LICENSE)。
- 硬件与部分板级驱动来自 Seeed reTerminal Sticky 的 OSHW 工程；`components/` 保留原组件的许可文件。
- 中文字体基于 **Noto Sans SC**，SIL Open Font License 1.1；见 [`main/ui/fonts/OFL.txt`](main/ui/fonts/OFL.txt)。
