# ReinforcedExam · User Guide (English)

[简体中文](USER-GUIDE.zh-CN.md) · [Project README](../README.md) · [Why it works](METHOD.en.md) · [All screenshots](SCREENSHOTS.md) · [Development & architecture](DEVELOPMENT.md)

**ReinforcedExam** (“ReinforcedExam 强化考试智能体”) is a grade-9 study loop made of two parts:

- **Phone workbook**: photograph exam papers and answer sheets → DeepSeek diagnosis → knowledge-graph review → an issue bank with memory checks → reports and supplies.
- **reTerminal Sticky terminal**: a 480×800 portrait e-paper companion that syncs the current study pack, shows today’s action and the training plan, and lets you confirm memory on-device. Results come back to the phone on the next sync.

> Screenshots below render the same UI code with sample/mock data. They contain no real student names or private records.
>
> The Chinese UI now uses an original **hot-blooded cheer-squad manga theme** (crimson/yellow/ink, hard ink borders, halftone and shout-out slogans). Only the stage energy of a cheer manga is borrowed; all artwork and copy are original. The workflow and data format are unchanged. English headings below translate the new Chinese labels.

## 1. Feature screenshots

> Click any thumbnail to open the full image. Seven phone screenshots and six Sticky terminal screenshots.

### Phone workbook

**Upload screen: take a photo or pick from the album, up to 12 photos, remove any photo individually**  
(The three thumbnails below are synthetic paper placeholders, not a real student’s exam.)

<a href="screenshots/phone-upload.png"><img src="screenshots/phone-upload.png" width="150" alt="Phone upload screen with three selected synthetic sample photos"></a>

| Capture & diagnosis | Review: three-state knowledge graph | Training: Ebbinghaus memory checks |
| --- | --- | --- |
| <a href="screenshots/phone-capture.png"><img src="screenshots/phone-capture.png" width="120" alt="Phone capture and diagnosis"></a> | <a href="screenshots/phone-review.png"><img src="screenshots/phone-review.png" width="120" alt="Review page"></a> | <a href="screenshots/phone-practice.png"><img src="screenshots/phone-practice.png" width="120" alt="Practice page"></a> |

| Support terminal: Sticky sync | Battle history | Supply station and model connection |
| --- | --- | --- |
| <a href="screenshots/phone-terminal.png"><img src="screenshots/phone-terminal.png" width="120" alt="Terminal sync card"></a> | <a href="screenshots/phone-archive.png"><img src="screenshots/phone-archive.png" width="120" alt="Archive list"></a> | <a href="screenshots/phone-backup.png"><img src="screenshots/phone-backup.png" width="120" alt="Backup page"></a> |

### reTerminal Sticky terminal

| Today report | Hot-blooded training | Memory cheer · question |
| --- | --- | --- |
| <a href="screenshots/terminal-today.png"><img src="screenshots/terminal-today.png" width="120" alt="Terminal Today page"></a> | <a href="screenshots/terminal-plan.png"><img src="screenshots/terminal-plan.png" width="120" alt="Terminal Plan page"></a> | <a href="screenshots/terminal-review-question.png"><img src="screenshots/terminal-review-question.png" width="120" alt="Terminal review question"></a> |

| Memory cheer · answer & rating | Due list | Battle records and hotspot details |
| --- | --- | --- |
| <a href="screenshots/terminal-review-answer.png"><img src="screenshots/terminal-review-answer.png" width="120" alt="Terminal review answer"></a> | <a href="screenshots/terminal-review-list.png"><img src="screenshots/terminal-review-list.png" width="120" alt="Terminal due list"></a> | <a href="screenshots/terminal-records.png"><img src="screenshots/terminal-records.png" width="120" alt="Terminal Records page"></a> |

## 2. Quick start

1. **Open the phone app**: visit the [ReinforcedExam web app](https://256ericpan.github.io/ReinforcedExam/) on the phone. Chrome and other install-capable browsers will show an install / add-to-home-screen option. For offline use, the `ReinforcedExam.html` single-file build is also available, and the companion `study-helper` local server can serve `phone.html`.
2. **Connect the model**: go to **补给 (Supplies) → 接通 AI 军师 (Connect the AI strategist)**, enter your DeepSeek API key and model (default `deepseek-flash`), save and test. The key stays in this phone’s local storage; it is not put into backups or sent to Sticky.
3. **Diagnose a paper**: open **拍卷 (Capture)**, take or pick photos of the question paper, answer sheet and teacher notes, then tap **开战！让 AI 军师看穿这份战报**. Open **翻看整张试卷的作战复盘** for the report.
4. **Review and train**: **复盘 (Review)** shows the knowledge graph, counter-attack hotspots, self-tests and hot-blooded training. **特训 (Training)** schedules memory cheers. **战史 (Battle history)** lets you reopen saved papers.
5. **Sync to Sticky**: connect the phone’s Wi-Fi to `Shifen-Sticky-XXXX` (password on the terminal’s Records page), open **应援 (Support)** on the phone and tap **与应援终端同步！**.

> The phone has no internet while joined to the Sticky hotspot. Switch back to your normal Wi-Fi after syncing. Reviewing the synced pack on the terminal works offline.

## 3. Phone workbook

### Capture (up to 12 photos)

- Photograph question pages, answer sheets and teacher annotations. Photos are compressed locally and sent to DeepSeek only when you tap diagnose.
- The date is filled from the first photo’s file date. Exam title, subjects, scores and full marks are filled from the paper when readable. A two-subject paper with 9 photos works in one upload.
- If no total score is legible, the model re-scores from the marked paper and rubric. Those values are marked `≈` and **AI 估分**; they are estimates, not official grades.
- Missing required fields are reported and nothing is overwritten. After a successful diagnosis the photos are cleared from memory; a compressed copy for the archive is kept separately in the phone’s IndexedDB and is not included in backups.
- A Chinese-only paper does not require a Politics (道法) score.

### Review (复盘)

- Every one of the 33 curriculum nodes gets a current-period state:
  - **确定会 / mastered**: clear correct-answer evidence on this paper, or a passed 1-minute self-test;
  - **不会 / weak**: lost marks on this paper, or a failed self-test;
  - **待测 / untested**: not covered or not enough evidence — it does not mean “cannot do it”.
- Tap **1 分钟自测** on a weak spot. A dialog opens immediately with a loading state while DeepSeek writes two short questions. Reveal the answers and mark **答对！燃一笔！** or **还差把火**; the node state updates.
- The page also shows the No.1 comeback opportunity, today’s support mission, 5–7-day battle route, weekly mission list and burn record.
- **Today’s only mission** (minimum-action card): the app does not leave a tired student staring at a dashboard. It offers exactly one next step, in this order: an overdue 1-minute memory check → an unpassed weak knowledge node → the week’s main task. The button opens that check, self-test or task directly. When the step is done the card automatically moves to the next smallest useful thing, or says there is nothing left to add today.
- Archive opens with **打开试卷详细分析** directly visible. It shows argumentative-reading and essay analysis, per-question notes, the training plan, linked issues and locally stored photos. Use **用新 prompt 重新分析** (essay / argumentation / basics / sprint presets or a custom prompt) or **删除这份档案**.

### Practice: issue bank + Ebbinghaus

- Diagnosed issues are added to Practice with evidence, advice, a recall question and an answer.
- Review intervals: **5 min → 30 min → 12 h → 1 day → 2 days → 4 days → 7 days → 15 days → 30 days**.
- **记住了，燃！** advances the stage; **还差把火** schedules a short retry; **再燃一次！** resets the stage. You can also mark an issue as conquered; conquered items stay in the **已经拿下！** list.

### Terminal: Sticky sync

The **与应援终端同步！** button performs one transaction:

1. Pull results from Sticky: `GET http://192.168.4.1/api/results`.
2. Validate them against the phone’s current state (revision/task conflict checks), merge and persist.
3. Acknowledge the processed results to Sticky.
4. Generate and push a fresh study pack: up to 30 due open issues plus tasks and the training plan.

Repeated syncs do not apply the same review twice; stale revision or conflicting task events are skipped. The old student iframe remains under **应援** for now as a transitional page.

### Archive and backup

- Archive card titles are **exam title + date**. Opening one shows the complete report and locally saved photos.
- Re-analysis reuses the locally saved photos. If the record has no photos (old record, another phone, cleared browser), the app asks you to upload again.
- Deleting an archive removes the record and its local photos, while Practice issues remain. Deleting the current paper marks it archived so later task changes do not silently re-create the record.
- Backup exports a JSON file that can be shared to a cloud drive. It includes the current state, history and the practice issue bank; it does **not** include your API key or photos.

## 4. Sticky terminal

### Screen layout

- Black top bar: product name + hotspot/sync status.
- Four touch tabs: **今日战报 Today report / 热血特训 Hot-blooded training / 记忆应援 Memory cheer / 战绩记录 Battle records**.
- Touch targets are at least 56 px high. Taps and horizontal swipe navigation are supported.

### Pages

- **今日战报**: exam title and date, No.1 comeback opportunity, today’s support mission, due count; shows sync guidance when no pack exists.
- **热血特训**: three training-day cards per page with title, detail, minutes and check; task completion summary below.
- **记忆应援**: due list with six questions per page. Tap → read question → **亮出答案！** → choose **记住了！ / 还差把火 / 再燃一次**. The same issue is not shown again within the same packId; each rating is queued on the device for the next sync.
- **战绩记录**: pending count, recent confirmations, pack ID, last sync time, and the **hotspot name, password and `http://192.168.4.1`**.

### Connecting

1. Power on Sticky. If the screen says **应援暂停！蓄力中**, press the **AI button** (满血复活) to wake it. The top bar should then show **应援中**, and the phone can see `Shifen-Sticky-XXXX`.
2. Join that Wi-Fi network on the phone; the password is on the terminal’s Records page.
3. On the phone open **应援** → **与应援终端同步！**.
4. Wait for **同步完成：Sticky 上现在是……**. You can then reconnect the phone to its usual Wi-Fi.

### State and timing

- The latest pack, pending result events, the per-pack “already confirmed” set and sequence counters live in a dedicated internal-flash `shifen` partition and survive reboot.
- The terminal’s `deviceAt` is display-only. **Ebbinghaus scheduling uses the phone’s clock when the result is merged during sync.**
- Only issues due at pack-generation time are sent. Time passing while offline does not unlock new issues; sync again to get the next due set.
- Sticky never calls DeepSeek, needs no internet, and stores no API key.

### Power saving and sleep

- **On battery, after about 2 minutes without input**: Sticky enters deep sleep automatically. The Wi-Fi hotspot, touch polling and display refresh stop; the e-paper keeps a sleep notice on screen.
- **Manually**: hold the **AI button for about 2 seconds** to sleep immediately. A short AI press refreshes the current page.
- **Wake**: press the **AI button**. The device boots back to **今日战报**; the study pack, queued results and memory-check history are in flash and are not lost.
- **On external USB power** Sticky does not sleep automatically and the hotspot stays available for setup/debugging. After unplugging, the two-minute idle timer starts from the last touch, button press or sync-driven update.
- If the hotspot disappears, wake with the AI button. No reconfiguration is needed.

## 5. FAQ

**The phone cannot reach Sticky.**  
Press the **AI button** to wake Sticky and wait for **应援中**; check that Wi-Fi is connected to `Shifen-Sticky-XXXX` and that the terminal shows the hotspot is up on its **战绩记录** page. No internet while on this hotspot is expected. If the screen says **应援暂停！蓄力中**, press the AI button to wake it. If the HTTPS-installed PWA is blocked by mixed-content/private-network policy, use the single-file `file://` build.

**The hotspot disappeared after a while — is it broken?**  
No. On battery, about two idle minutes triggers deep sleep to save power and the hotspot closes. Press the AI button to wake and restore it. With USB power attached it does not auto-sleep.

**Tapping 1 分钟自测 shows no questions.**  
The dialog opens immediately and shows a loading state. If the API key is missing or the request fails, the message appears inside the dialog. Check **补给 → 接通 AI 军师** and retry.

**A self-test passed — why did the graph state change?**  
A passed self-test changes that node from weak to mastered for the current period; the next exam validates it again. A failed self-test keeps it weak.

**Can I edit the phone archive from Sticky?**  
No. Sticky is for reviewing, memory cheers and returning results. Diagnosis, reports, archives and re-analysis stay on the phone.

**Can I tick tasks on Sticky?**  
The first terminal version has a read-only Plan page; task ticking stays in the phone’s weekly list. Memory-check results do sync back normally.

**Does re-analysis keep the old report?**  
It replaces the archive report. If this is the current week’s paper, the phone’s current tasks and cards are also refreshed; previous checkmarks are not kept.

**Do photos or personal records enter GitHub?**  
No. The repository contains source code, documentation, licences and sample screenshots made from mock data only.

## 6. Current limitations

- 480×800 four-level grayscale e-paper; the first full refresh takes about 1–2 seconds. Navigation and rating wait for the refresh.
- Chinese glyphs cover common GB2312 characters plus extra punctuation; emoji are not supported.
- The terminal holds the current pack/issue state; historical reports stay in the phone archive.
- Task check-off on the terminal is not implemented; a deeper terminal settings page is future work.
- Automatic sleep (battery, 2-minute idle) is implemented and compiles; the real-world battery gain still needs a flash and a device check.
- The single-file `file://` build is the primary phone path verified for real-device sync.

## 7. Development

- Firmware source and build: [README](../README.md) · [BUILD-NOTES](../BUILD-NOTES.md)
- The phone app source lives in the companion `study-helper` project; the large single-file phone build is distributed separately.
- Fonts: Noto Sans SC, SIL OFL 1.1; licence: [`main/ui/fonts/OFL.txt`](../main/ui/fonts/OFL.txt).
