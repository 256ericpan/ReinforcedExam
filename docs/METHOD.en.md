# Learning method: spend time where it changes learning

[中文](METHOD.md) · [Project README](../README.md) · [English user guide](USER-GUIDE.en.md)

**Doing less is not laziness. It is moving time from “looking like study” to the activities that actually build durable memory and score.** ReinforcedExam does not try to make AI explain more questions. It uses AI to lower the cost of diagnosis, cataloguing, question generation, feedback and scheduling, so the student's limited attention goes to active retrieval, spacing, feedback and correction of specific weaknesses.

## The time leak in ordinary exam review

After a paper comes back, the useful information is concentrated: which questions lost marks, why, which knowledge point they test, and what to practise next. Yet students spend much of their time on operations that do not themselves produce learning: copying and sorting mistakes; deciding which of many tasks to start; remembering when to revisit something; and rereading answers or highlighting, which are popular but usually low-utility techniques (Dunlosky et al., 2013; Karpicke et al., 2009).

## What changes in the AI era

The scarce resource used to be timely, specific, individual feedback. AI cannot replace a teacher, but it can make part of that feedback loop affordable every day:

| Previously expensive step | What AI changes | In ReinforcedExam |
| --- | --- | --- |
| Read a marked paper and classify errors | A vision model extracts lost marks, error types, question numbers and knowledge nodes | Capture up to 12 photos → automatic extraction and per-question statistics |
| Make a short exercise for a weak point on demand | Generate two questions and reference answers for a chosen node | 1-minute self-test |
| Explain the gap and the next step | Immediate feedback tied to evidence | Issue cards keep `evidence`, `advice`, a recall question and answer |
| Decide when to revisit each issue | Dynamic per-issue scheduling | 5 min → 30 min → 12 h → 1 → 2 → 4 → 7 → 15 → 30 days |
| Decide what to do today | A deterministic priority instead of willpower | “One thing today”: due recall → unpassed weak node → main task |

This is the substantive change: **not a faster machine thinking for the student, but individual feedback loops becoming affordable as an everyday routine.** Bloom's (1984) discussion of one-to-one tutoring motivates the value of individualization; this project does not claim to reproduce its full effect.

## Six learning-science principles in the design

1. **Retrieval practice.** Roediger & Karpicke (2006) found that a recall test after study improves long-term retention relative to repeated reading; Karpicke & Blunt (2011) found retrieval practice outperformed elaborative concept mapping after a week. *In the product:* the question appears before the answer; the student reveals the answer and rates only after retrieving; 1-minute self-tests ask for oral or scratch work first; opening a report does not count as mastery.
2. **Spacing.** Cepeda et al. (2006) reviewed distributed practice across verbal-recall studies; longer retention intervals call for wider gaps. *In the product:* each issue has its own next-due time; `记住了` advances the stage, `有点模糊` shortens the next gap and `忘了` returns to the start. Scheduling uses the phone's clock when results merge; the terminal clock is display-only.
3. **Feedback about the gap and next step.** Hattie & Timperley (2007) emphasise feedback that answers where the learner is going, how they are going and where to next. *In the product:* evidence from the actual paper, a reason and an actionable method; reference answers with a short explanation; training plans state what to do and how to check it. Uncertain scores are labelled as AI estimates.
4. **Deliberate practice on a specific weakness.** Ericsson et al. (1993) describe focused tasks, immediate feedback and repetition with correction. *In the product:* the biggest opportunity and daily action come from evidence on this paper; weak nodes get a short self-test; a node passing a self-test is still re-tested by the next real paper.
5. **Metacognitive calibration.** Students often prefer rereading to retrieval (Karpicke et al., 2009) and can mistake familiarity for knowing. *In the product:* the three-state graph requires positive evidence for mastered, loss/failed-test evidence for weak, and marks everything else untested. A self-test pass is provisional until a later paper confirms it. The student's own rating changes scheduling.
6. **Lower extraneous cognitive load.** Sweller's cognitive-load theory (1988) reminds us that working memory is limited: navigation and choices consume resources that should go to recall. *In the product:* one spotlight action at a time; after it is done the next minimum action appears; the e-paper terminal offers a question, reveal/answer and three buttons, with no feed or notifications; automatically cataloguing and scheduling is removed from the student's working memory.

## Where the time savings come from

> Weekly extra study time = diagnosis/cataloguing + choosing what to do + effective retrieval/correction.
>
> AI compresses the first two. It should protect, not compress, the third.

The product removes copying, sorting and task triage. A purely illustrative budget (not a measured result): if a weekend used to include 30 minutes copying mistakes and 20 minutes deciding where to start, that time can become three 1-minute retrieval checks and one 10-minute rewrite. The saved time should also be used for rest, not filled with another test paper. The honest goal is to compress the “organising + hesitating” overhead and put scarce energy into a small number of verifiable recalls. The exact saving depends on paper length, model quality and the learner; measuring it is future work.

## How to test the claim

The science supports mechanisms, not the product's effect on grades by itself. Current device tests only show that sync, rating, persistence and reboot recovery work. To evaluate the learning method, measure delayed recall at 1 and 7 days, near transfer on a new paper for the same knowledge point, time from opening the app to the first retrieval attempt, weekly time cost, perceived workload and sustained use. A fair comparison needs a control condition with the same amount of time spent on ordinary review. The falsifiable prediction: if delayed retention, same-node performance on a new paper, or weekly time are not better under this method, the method should change. Screenshots and host tests are not evidence of score gains.

## Limits and risks

- AI may misread a question or score. The app exposes paper evidence and AI-estimate labels, and allows re-analysis; generated self-test questions must be checked against the reference answer.
- Students may mistake reading an answer for knowing it. Active recall and the three-state graph are countermeasures; only delayed tests can confirm this.
- The terminal reduces distraction but does not replace sleep, exercise, school teaching or a teacher's judgement.
- No specific score gain or minutes-saved number is claimed as measured here; the time budget is a testable design target.

## References

The full references with DOI links are in [METHOD.md](METHOD.md#7-参考文献): Roediger & Karpicke (2006); Karpicke & Blunt (2011); Cepeda et al. (2006); Dunlosky et al. (2013); Karpicke, Butler & Roediger (2009); Hattie & Timperley (2007); Ericsson, Krampe & Tesch-Römer (1993); Sweller (1988); Bjork & Bjork (2011); Bloom (1984).

> The cited work supports the learning mechanisms described above. This repository has not run a randomised controlled trial and does not claim to reproduce all effects reported in the literature.
