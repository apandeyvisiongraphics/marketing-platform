---
name: artifact-to-webapp
description: Convert one artifact in legacy/ into features of our web platform, using the analyst, backend, frontend, tester, reviewer and data-migrator agents in order.
---

# Artifact to web app

Input: the artifact file name in `legacy/`. Ask if it is missing.

1. **Spec.** Run the analyst agent. It writes `docs/SPEC.md`. Show the person the feature list and the open questions, then STOP and wait for approval. Do not continue without it.
2. **Foundation.** Branch `feat/<artifact>-foundation`: the first migrations and shared schemas from the spec. PR.
3. **Features, one at a time, most important first.** For each feature use the new-feature skill: one branch, one PR.
   - Backend and frontend agents may run at the same time once the schemas are merged into `packages/shared`.
4. **Data.** Run the data-migrator agent with the person's export, as its own branch and PR.
5. **Parity.** The tester agent runs the whole end-to-end suite and writes `docs/PARITY.md`: one table, every feature, legacy result, new result, pass or fail.
6. **Report.** Tell the person what passes, what is untested, what differs and what needs their decision.

Never skip the approval in step 1. Never mark a feature done without a passing test.
