<div align="center">
  <img src="docs/assets/banner.svg" alt="ReinforcedExam 强化考试智能体" width="100%">
</div>

<h1 align="center">ReinforcedExam 强化考试智能体</h1>

<p align="center"><strong>今天也为你应援。看见你已经做到的，再陪你走好下一小步。</strong><br>从自己的试卷出发，用最小的精力拿回最值得的几分。</p>

<p align="center">
  <a href="https://256ericpan.github.io/ReinforcedExam/"><strong>▶ 在线使用手机 App</strong></a> ·
  <a href="docs/USER-GUIDE.zh-CN.md">中文使用指南</a> ·
  <a href="docs/USER-GUIDE.en.md">English User Guide</a> ·
  <a href="docs/METHOD.md">学习方法</a> ·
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

手机端和 Sticky 终端换上了原创的 **应援团漫画皮肤**：红黄应援色、硬边墨线、斜纹和分镜式排版。它不把考试写成战争，也不喊空洞的“打鸡血”口号；应援落在具体的地方——看见已经做到的、把下一步缩小到做得到、允许累的时候停一下。所有图形和文字均为本项目原创。

## 学习方法：把精力留给真正产生学习的环节

> **学得更少，不是偷懒。** 是把时间从“看起来在学”移到真正留下记忆、转化成得分能力的环节。

传统周测复盘里，很多时间花在不产生学习的操作上：抄错题、分类、纠结先做哪一项、凭感觉决定多久复习。学习科学更支持的，是**先回忆再看答案、隔一段时间再提取、针对具体弱项得到具体反馈**。AI 时代的变革，不是让机器替学生思考，而是把原本昂贵、稀缺的个性化诊断与反馈循环变得日常可负担：

| 学习原理 | 研究告诉我们 | ReinforcedExam 怎么做 |
| --- | --- | --- |
| **提取练习** | 学后做回忆测验比反复阅读更有利于长期保持（Roediger & Karpicke, 2006） | 先看问题；自己作答后才点「显示答案」，再看懂再自评 |
| **间隔效应** | 分散练习的长期效果优于集中突击（Cepeda 等，2006） | 每道问题有独立到期时间：5 分钟 → 30 分钟 → 12 小时 → … → 30 天；评分会调整间隔 |
| **有效反馈** | 要说明目标、当前差距和下一步（Hattie & Timperley, 2007） | 原卷证据 + 错因 + 练法 + 参考答案；不确定的分数标 `≈`，没有证据的考点标「待测」 |
| **针对弱项的练习** | 明确目标、针对弱点、及时纠错比泛泛重复更有效（Ericsson 等，1993） | 失分最高的少数考点优先；1 分钟 2 题自测；今日只做一件 |
| **元认知校准** | 学生容易把“看着眼熟”当会，并且更常选择重读（Karpicke 等，2009） | 三态图谱；只有答对 / 自测通过才算确定会；自己的评分进入下一次调度 |
| **认知负荷** | 工作记忆有限，无关选择和干扰会挤占学习资源（Sweller, 1988） | 手机只展示一个下一步；电子纸没有信息流和弹窗，每次只面对一道题 |

**省下来的时间来自三处：** ① AI 把卷面变成分类好的问题清单，省去抄题和归档；② 系统只给一个下一步，省去选择；③ 每道错题自动排期，省去临时翻找和重复复习已会内容。省下的时间不应该再加一套卷子，而该用于少量、可检验的主动提取，以及休息。

完整论证、一个可检验的时间预算、效果该如何测量与局限性见 **[学习方法：把时间花在真正改变成绩的地方](docs/METHOD.md)**（[English summary](docs/METHOD.en.md)）。其中引用的研究支持的是学习机制；本项目尚未做随机对照试验，不把功能截图和 host 测试当作提分证据。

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
| **拍卷**：单张也能开始，最多 12 张；自动抽取分数、总分和科目（看不清的会标 AI 估分） | **今日**：标题、这周最值得补的地方、今天先做这一件、待复习数 |
| **复盘**：33 个考点三态图谱（确定会 / 不会 / 待测）、1 分钟自测、5–7 天训练计划 | **计划**：每页 3 张训练日卡；学习包来自手机 |
| **练习**：自动收题、艾宾浩斯间隔、`记住了 / 有点模糊 / 忘了`、手动标记已掌握 | **记忆确认**：每页 6 题；点开 → 看题 → 显示答案 → 评分 |
| **档案**：原卷照片、详细报告、重新分析、删除；**备份**：JSON 导出 / 恢复 | **记录**：待回传、最近确认、热点名 / 密码 / 地址 |
| **终端同步**：拉结果 → 校验合并 → ACK → 下发新学习包 | **离线**：数据落内部 flash，重启不丢；不保存密钥 |

## 三步用起来

1. **拍** — 手机打开[在线版 App](https://256ericpan.github.io/ReinforcedExam/)（可添加到主屏幕），或在无网络/单文件场景打开 `ReinforcedExam.html`；在「拍卷」里选择原卷 / 答题卡，点「让 DeepSeek 帮我看看」。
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
- 🎨 **应援团漫画主题**：手机周测本、内嵌旧学生端与 Sticky 文案统一为不评判、不说教的鼓励语气；手机 E2E 与 host 预览全部通过
- ✅ **真机闭环**：手机同步 → Sticky 做记忆确认 → 手机拉回并合并（「收到 1 条记录，采用 1 条」）；下一包题目从 7 变 6
- ✅ **掉电安全**：pack / state 各自 A/B 槽 + CRC32；重启恢复，superseded 事件不丢
- 🧪 **省电（已烧录并确认启动，待操作复测）**：电池供电时无操作 2 分钟自动深睡、关闭热点；长按 AI 键约 2 秒可手动休眠；按 AI 键唤醒；接 USB 供电时不自动休眠
- ✅ **Host 验证**：study pack 30 checks、store 73 checks、UI 15 个预览 0 failures
- ⏳ 计划页仍是只读（任务勾选回传待做）；更深的终端设置菜单未实现
- ℹ️ **烧录状态**：改版前的完整合并包（SHA-256 `B2DD2E53…EFE3B0C`）已通过 COM30 烧录，PSRAM / 屏幕 / 触摸 / SoftAP / 原学习包 / 启动首帧均正常；自动休眠与 AI 键唤醒仍需实际拔线 / 按键验证。**本次应援团文案改版已重新编译并合并为 `release/ReinforcedExam-1.0.0-full.bin`（2,139,200 bytes，SHA-256 `576CD152…41F844`），但当前 COM30 不在线，新包尚未烧入真机验证。**

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [在线手机 App](https://256ericpan.github.io/ReinforcedExam/) | GitHub Pages 上的可安装 PWA 入口；`docs/app/` 同步保存运行文件 |
| [中文使用指南](docs/USER-GUIDE.zh-CN.md) | 适合学生 / 家长：逐步使用、截图、FAQ、限制 |
| [English User Guide](docs/USER-GUIDE.en.md) | Same guide in English |
| [学习方法](docs/METHOD.md) · [English summary](docs/METHOD.en.md) | 提取、间隔、反馈、刻意练习等依据；时间花在哪里；如何验证效果 |
| [功能截图](docs/SCREENSHOTS.md) | 手机端 7 张 + Sticky 6 张，点击小图看原图 |
| [开发与架构](docs/DEVELOPMENT.md) | 数据流、HTTP API、分区与持久化、源码地图、构建 / 验证 |
| [BUILD-NOTES.md](BUILD-NOTES.md) | 首次交付时的构建证据与历史记录 |

## 许可与致谢

- 本仓库的项目源码采用 [MIT License](LICENSE)。
- 硬件与部分板级驱动来自 Seeed reTerminal Sticky 的 OSHW 工程；`components/` 保留原组件的许可文件。
- 中文字体基于 **Noto Sans SC**，SIL Open Font License 1.1；见 [`main/ui/fonts/OFL.txt`](main/ui/fonts/OFL.txt)。
