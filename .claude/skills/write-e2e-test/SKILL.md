---
name: write-e2e-test
description: Write a Playwright end-to-end test for one feature, using the legacy page as the expected behaviour.
---

# Write an end-to-end test

1. Open the legacy page in the browser and do the feature by hand. Write down what is shown and what is saved.
2. Create `tests/e2e/<feature>.spec.ts`. Follow `tests/e2e/smoke.spec.ts` as the style example.
3. One behaviour per test, with a plain-English name (for example "a manager can add a client").
4. Find things by role, label or visible text. Never by CSS class.
5. Sign in with the dev login as the right user for the role being tested. Test the forbidden case too (for example a member who must not see an admin button).
6. Prepare data in the test or rely on the seed data. Never rely on another test having run first.
7. Run `bash scripts/e2e-fresh.sh tests/e2e/<feature>.spec.ts` (a new, empty database, as in CI) and show the result. If it fails, report it with the steps to reproduce. Do not change application code.
