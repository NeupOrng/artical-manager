# Independent review

A review is a second look at a change by something that didn't write it: the
`/code-review` command, the `tenant-isolation-audit` skill, a reviewer agent when
the user asks for one, or a person. This file says **when** to get one, **what to
hand it**, and **what the findings must look like**, whichever of those does it.

## When

Get one before calling the work done when the change touches any of:

- auth, guards, identity headers, Kong or Oathkeeper config;
- a repository, a query, or anything that takes a `tenantId` — run
  `tenant-isolation-audit` as well;
- a public endpoint or DTO;
- the schema or a migration;
- the worker's claim/poll loop.

Skip it for changes whose tests and your own diff read already cover the risk: a
copy change, a style tweak, a doc edit.

## What to hand the reviewer

A reviewer that has to rediscover the task reviews the wrong thing. Give it:

- **Goal and acceptance criteria** — from the approved proposal (Step 4), not
  re-derived.
- **The diff** — the commit range or `git diff` command, or the diff itself if
  the reviewer can't run git.
- **The decisions it must hold the change to** — name the root `CLAUDE.md`
  sections and `core-engine/docs/` files that apply. A generic reviewer doesn't
  know that a public endpoint sharing a DTO with admin is a defect here.
- **Where you're least sure** — the one or two places you'd look first.

It does not need the conversation or your reasoning.

## Severity

| | Meaning here | Examples |
|---|---|---|
| **P0** | Data crosses a boundary it must not, or identity can be forged | one tenant reads another's row; a forged `X-Kratos-Identity-Id` survives to NestJS; a draft is served publicly |
| **P1** | The feature is broken, or a rule in root `CLAUDE.md` is violated | every request 401s; an aggregate returns zero; a repository method with an optional `tenantId`; an endpoint changed without `api-reference.md` |
| **P2** | A real defect with bounded impact | a missing refusal test; an edge case (empty category, deactivated author) handled wrong; a missing isolation test |
| **P3** | Minor, non-blocking | naming, a clearer error message, a small simplification |

P0 and P1 are fixed before the work is called done. P2 is fixed or explicitly
reported to the user as left open. P3 is the author's call. Style preference is
not a finding.

## Output format

Ask for findings in this shape, and report them to the user in it:

```
VERDICT: APPROVED | CHANGES_REQUIRED

FINDINGS:
- [P1] path/to/changed-file.ts:42 — what is wrong;
  why it matters here; the direction of the fix.

AREAS NOT VERIFIED:
- e.g. "did not run the integration tests", "gaming-site not checked",
  or "None".
```

Rules for the findings:

- Each one names a severity, a `path:line` (or the nearest symbol), the impact,
  and a fix direction. No essay, no rewritten implementation.
- Each one rests on evidence in the diff or the code it calls. A risk that might
  exist is listed under **Areas not verified**, not as a finding.
- **Areas not verified is never omitted.** An approval that doesn't say what it
  didn't check reads as a full sign-off.

## After the fixes

Re-review only what the fixes changed. One correction round is normal; if a
second round still finds P0/P1 issues, stop and take it back to the user rather
than looping.
