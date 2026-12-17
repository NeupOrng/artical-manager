# Breaking the work down and briefing coders

You are the director. You did Steps 1–4: you read the design and the code, you
settled the decisions with the user, and the proposal is approved. The `coder`
agent (`.claude/agents/coder.md`, a cheaper model) did none of that. It starts
with root `CLAUDE.md` and your brief and nothing else — not this conversation,
not this skill, not what you found in the code.

So the brief is where your judgement gets handed over. A coder given a vague
brief will fill the gaps with plausible guesses, and plausible guesses are the
exact failure this workflow exists to stop. **Every decision goes in the brief;
the coder decides nothing that matters.**

## 1. Break the work into tasks

Cut along the layer order from Step 5 — schema → domain → application →
infrastructure → transport → frontend → Bruno → docs — and along file ownership.

A good task:

- is one coherent piece a person would review as one diff — "Article domain:
  `markSponsored` + invariant + tests", not "add a field";
- owns a fixed, listed set of files that no other task touches at the same time;
- leaves `task check` green when it's finished, on its own;
- is small enough to brief completely. If the brief needs more than about a page,
  split the task.

Don't split what is naturally one change: a DTO and the controller method that
returns it belong together. Don't create a task for something you can do in two
edits yourself — briefing a coder costs more than that.

**Keep for yourself:** anything that needs judgement rather than execution —
the schema itself and reading the generated migration SQL, Kong/Oathkeeper
config, auth guards, anything you couldn't fully specify. Also everything that
touches the shared stack: rebuilding images, migrating, seeding, integration
runs through the gateway, the browser.

### Order and parallelism

Write down the dependency order before spawning anything.

- A task that needs another's output waits for it. Run it after, with the real
  names and signatures from the first coder's report in its brief — not the ones
  you expected.
- Tasks run in parallel only when their file lists are disjoint **and** neither
  needs the other. Backend and frontend often qualify once the API shape is fixed
  in `api-reference.md`; two backend layers usually don't.
- Watch the shared files: `nest-cli.json`, `tsconfig.json` paths,
  `vitest.config.ts`, `libs/database/src/schema/index.ts`, module files that bind
  providers, `api-reference.md`, `data-model.md`. Each belongs to exactly one task
  at a time — or to you, done before or after the coders.

## 2. Write each brief

Use this template. Fill every section; write "None" rather than leaving one out,
so the coder knows it wasn't forgotten.

```
TASK: <one line — what this task delivers>

CONTEXT
<2–5 sentences: the feature, where this task sits in it, what came before it.
Paste the actual names/signatures earlier tasks produced.>

READ FIRST
- <path> — <why: "copy this repository's shape", "the invariant lives here">
- .claude/skills/fullstack-feature/references/nestjs-patterns.md § <section>
- core-engine/docs/<rule doc>.md — <which rule applies>

FILES YOU OWN
- <path> (new | modify)
Touch nothing else. If you need to, stop and report.

DO
1. <concrete step — names, signatures, return types, error codes>
2. ...

DECISIONS ALREADY MADE
- <every choice you settled: naming, nullability, which error, which layer
  owns the check, what's out of scope>

DO NOT
- <the tempting wrong moves for this task: "don't add tenantId as optional",
  "don't reuse the admin DTO in the public controller", "don't touch the schema">

TESTS TO WRITE
- <file> — <the cases, including refusals and the two-tenant isolation case>

VERIFY
- cd core-engine && pnpm run typecheck
- cd core-engine && pnpm exec vitest run <path or pattern>
- <add pnpm run lint, or `cd backoffice && pnpm run typecheck`, as relevant>

DONE WHEN
- <observable acceptance criteria for this task alone>
```

What makes a brief good enough for a cheaper model:

- **Names, not intentions.** `findPublishedBySlug(tenantId: TenantId, slug:
  string): Promise<Article | null>` — not "a method to look up articles".
- **The example to copy.** Point at the closest existing file of the same kind.
  Copying a real file beats following a description of one.
- **The project-specific traps, written out.** The coder has the rules in root
  `CLAUDE.md`, but it won't know which one this task is most likely to break.
  Say it.
- **Verify commands that run without the stack.** Coders don't start or touch
  Docker. Anything that needs the running stack is yours, in Step 7.

## 3. Spawn

Use the Agent tool with `subagent_type: "coder"`, a short description, and the
brief as the prompt — nothing else. Don't paste the conversation in.

- **Sequential tasks:** one coder at a time, in dependency order.
- **Parallel tasks:** spawn them in the same message, only when the file lists
  are disjoint and there is no dependency.
- The coder's model is set in the agent file. Don't override it per call unless
  a task really needs more; if it does, that's usually a sign you should do the
  task yourself.

## 4. Check what comes back

A coder's report is a claim, not proof. For each one:

1. **Read the diff** for its files (`git diff -- <paths>`, plus any new files).
   Check it against the brief and the decisions: tenant scoping, layering, the
   public/admin split, nothing outside its file list.
2. **Re-run the brief's VERIFY commands yourself.** "PASS" in a report is not
   evidence.
3. **Act on the status:**
   - `DONE` and the diff holds up → next task.
   - `BLOCKED` → answer the question. If it's a real decision the user hasn't
     made, take it to the user (Step 3), don't make it up.
   - `PARTIAL`, or a diff with problems → send a follow-up to the same coder
     (SendMessage, so it keeps its context) with the specific fixes. If a second
     round still misses, do the fix yourself.
   - Anything under `DECISIONS` you disagree with → correct it now, before later
     tasks build on it.
4. Pass the real outcome — actual names, anything that changed from the plan — into
   the briefs that depend on it.

When every task is in, you carry on: run Step 6's integration tests (a coder may
have written them; only you run them, against the stack), Step 7, Step 8 review,
and Step 9 docs, unless you gave a doc to a task.
