# Debugging a defect

Use this when something is broken and the cause is not obvious. A bug whose cause
you can see in the diff doesn't need it — fix it and add the test.

The rule underneath every step: **change one thing at a time, and believe only
what you observed.** Most wasted afternoons here came from fixing a guess.

## 1. Pin down the symptom

Write down, before touching code:

- the exact request or action, the exact response or error, and where you saw it
  (browser, `curl`, worker log, test output);
- which tenant and which principal (author role, platform admin, anonymous);
- expected behaviour vs actual behaviour, in one line each.

"Media is broken" is not a symptom. "`POST /admin/v1/media/presign` through Kong
returns 401 for an editor on technology-site; the same session lists articles
fine" is.

## 2. Reproduce it — through the real path

Reproduce where the user hit it, which almost always means **through the
gateway** (`:8000`), not the API port. A bug that disappears when you go around
Kong is a gateway, Oathkeeper or header bug — that is the finding, not a reason to
test the direct path instead.

Before believing any reproduction against the stack, rule out the two things that
lie most often:

- **A stale image.** A running container serves the code it was built with.
  Rebuild before concluding a fix "didn't work" — and before concluding the bug
  still exists.
- **Stale ISR / edge cache** on the sites. A page can be serving output from
  before your change; check the response headers or revalidate before judging.

If you cannot reproduce it, say so plainly with what you tried, and stop guessing.
Report the next diagnostic step instead of shipping a speculative fix.

## 3. Rank a few hypotheses

List two to four candidate causes, most-evidenced first. In this stack, check the
seams before the logic — they are where bugs have actually lived:

| Symptom | Look first at |
|---|---|
| 401 / 403 on a route nobody edited | Kong plugins and Oathkeeper rules for that route; which header the guard reads; whether the header is stripped/set at the edge |
| Empty list instead of an error | a `tenant_id` that didn't resolve, or a principal of the wrong kind (platform admin vs author) |
| Works in unit tests, broken on the stack | module wiring, a provider bound in one module only, `@core/*` alias missing from `vitest.config.ts`, serialization (`bigint` as string, `Date` vs ISO) |
| Upload stuck in `processing` | the worker's poll/claim loop and reclaim after restart, not the API |
| Draft visible publicly | the public controller/DTO path — it must not share code with admin |
| Share preview wrong | whether `og:` tags are in the server HTML (view source), not devtools |
| Count is always zero | the aggregation itself — a shape-only assertion would have passed |

## 4. Isolate with the smallest experiment

One `curl`, one log line, one query, one failing test — whichever separates your
top two hypotheses fastest. Change one variable per run. If an experiment doesn't
move you, discard that hypothesis and take the next; don't stack changes.

Recent commits are evidence: `git log -p` on the files and config involved
(including `infrastructure/` gateway config) is often quicker than reading code.

## 5. Fix the cause, not the symptom

- Don't loosen validation, catch-and-ignore an error, or add a fallback that hides
  the failure. That moves the bug somewhere quieter.
- Don't make a guard accept a second header "to be safe". Identity comes from the
  one header Oathkeeper sets (root `CLAUDE.md` §5).
- Keep the fix as narrow as the cause. A bug fix is not the moment for a refactor;
  note the refactor and propose it separately.

If the real fix crosses a settled decision, stop and surface it — same as Step 2
of the main workflow.

## 6. Prove it with a regression test at the right layer

Write the test that **fails before the fix and passes after** — run it both ways.
Put it at the layer the bug lived in:

- logic bug → domain or application unit test;
- query or scoping bug → repository test with the two-tenant isolation pattern;
- seam bug (auth, wiring, serialization, gateway) → integration test through Kong,
  plus the Bruno request. A unit test cannot catch a seam bug, so it cannot guard
  against it either.

Then re-run the original reproduction from step 2 against a rebuilt stack.

## 7. Write down what made it hard

If the cause was non-obvious — a silent failure, a platform limit, an ordering
dependency — add it to the relevant doc (Step 9 of the main workflow). If it fits
the table in step 3, add a row there.
