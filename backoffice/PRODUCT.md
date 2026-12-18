# Product

<!-- impeccable:product-schema 1 -->

Scope: `backoffice` only — the internal admin tool. The two public tenant sites
have their own records in `websites/*`. Requirements and platform-wide decisions
live in the repo root `CLAUDE.md`.

## Platform

web

## Users

Roughly ten people, all internal, all of whom already know the tool. Three roles,
ranked, held per tenant:

- **contributor** — writes and drafts their own articles
- **editor** — reviews others' work, manages the taxonomy, publishes
- **admin** — the above, plus managing the tenant's authors

An author belongs to **exactly one tenant** and never chooses it — tenancy is
resolved server-side from their identity. There is no cross-tenant view for them.

Separately and outside that model: the **platform admin**, an operator who creates
tenants. They have no tenant and, deliberately, no access to any tenant's article
content. They are a different user with a different screen, not a super-user.

Confirmed 2026-08-09: the workflow is a **newsroom with a review flow** —
contributors submit, editors review and publish. Volume is high enough that
finding *what needs attention* matters more than a calm single-writer editor.

## Product Purpose

One backoffice managing several independently-branded publications. Authors write
in a rich editor and publish immediately; the public sites are separate Nuxt
projects that read from the same API.

Success is throughput: an editor should be able to open this and know within a few
seconds what is waiting on them.

## Operating Context

- **Desktop-first, usable on tablet.** Confirmed 2026-08-09. Designed for a
  laptop; degrades to tablet. A phone should render a readable dashboard, but
  writing and reviewing on one is not a supported path.
- Used daily by the same people. **Novelty is a cost and familiarity is the
  feature.**
- The backoffice runs on managed hosting, separate from the API. During a backend
  outage the public sites keep serving from cache while this tool is unavailable —
  so "the admin is down" never means "the sites are down", and the UI should not
  imply otherwise.
- Uploads go from the browser straight to object storage, never through this app's
  server routes.

## Capabilities and Constraints

Built today: login (Kratos), session, sign-out, principal resolution, and a
read-only dashboard. **Nothing editorial exists yet** — articles, categories,
media, and authors are unbuilt.

Durable constraints, all from the repo root `CLAUDE.md`:

- **No business logic here.** It renders, validates for UX, and calls the API. If
  it needs to know whether an article can be published, it asks.
- **Role-based hiding is cosmetic.** The API enforces permissions; a hidden button
  is a courtesy, not a control.
- **Article structure is fixed platform-wide.** Only the category taxonomy differs
  per tenant. There is no content-type builder.
- `excerpt` and `cover_image` are **mandatory to publish** — they feed the social
  share preview. This must read as a visible requirement while writing, not as an
  error at the moment of publishing.
- Content is TipTap block JSON, not HTML. A custom node needs a matching renderer
  in every site project, so adding one is a platform change.
- Preview renders on the tenant's own site, not here — building a second renderer
  guarantees preview drifts from live output.
- **Publishing is immediate.** Scheduled publishing was removed by decision; there
  is no future-dated state.

### Open decision — the review flow has no state to stand on

Raised 2026-08-09, **not resolved.** The confirmed workflow is contributors
submitting for editorial review, but `articles.status` is `draft | published` and
nothing else. There is no `in_review`, no submitted-at, and no reviewer.

So "submit for review" currently has to be a social act — a contributor stops
editing and tells someone. The dashboard can surface *drafts by other authors* for
an editor, which is a useful approximation, but it cannot distinguish "unfinished"
from "waiting on you", and those are different queues.

Making it real is a schema change (a status value plus a timestamp, at minimum)
and touches the status lifecycle doc, the aggregate, and the public/admin split.
**Do not add it as a UI-only state** — a review queue the API does not know about
is a lie the moment two editors use it.

## Brand Commitments

- **"Artical"** is the product name and wordmark. Confirmed intentional
  2026-08-09, not a misspelling of "Article".
- **This tool must not read like the publications it manages.** Both tenant sites
  run a near-black ground with a grotesque and a green-family accent. An admin
  that looks like a third sibling of them is the failure mode: it is a tool, and
  the sites are where brand and aesthetic risk belong.
- No shared theme package or component library with the sites, in either
  direction.

### Standing preference: midnight — chosen 2026-12-18 (replaces the category standard)

The user redesigned the backoffice from two references: a **cosy, midnight-blue,
restrained glass** look. This replaces the 2026-08-09 "category standard" (light
ground, Vercel-dashboard bar), which is kept in git history only.

- **Dark only.** One theme, `color-scheme: dark`; there is no theme switch, so
  the profile menu offers none. Tokens live once, in `app/assets/css/main.css`
  (`@theme`), and every page inherits them.
- **Palette** (sampled from the reference, revised the same day): page
  #041229 is the DARKEST layer; sidebar #0F2345 and panels (#12284D → #0C1D3B
  gradient) sit visibly above it — that step is what reads as layered. Two
  blues with two jobs: **primary** #2B72DC for fills (button, selected range,
  bars, icons) with white text, **accent** #7CC4F6 for link text. Text
  #F4F8FF / #C3D3EA / #93A9C9. Status: green #87D1AF, amber #E8B878, rose
  #EF94A0, with solid pill fills #327F66 / #9A6A2A carrying white text.
  Every pairing measured against WCAG AA; the reference's #438FFA button
  with white text (3.2:1) was darkened to a #3584EE → #2265CC gradient.
- **Glass outside, dense inside.** Translucent panels with a faint rim; tables
  and forms inside them stay flat and dense. Glass is decoration on the frame,
  never on the data.
- **A very faint pointer light** (`usePointerLight`): a soft glow follows the
  mouse and lights the nearest card edges. Off for touch and for
  `prefers-reduced-motion`. It must stay faint — it is ambience, not feedback.
- **Inter**, self-hosted (`@fontsource-variable/inter`), no third-party font
  request. Monospace stays reserved for identifiers.
- **Shell**: left sidebar (collapsible to a rail at ≥1024px, a drawer below),
  account menu top right; profile and password open as dialogs over the page.

Still true from the constraint above: the publications run near-black with a
grotesque and a **green** accent. This tool is navy with Inter and a **blue**
accent — dark, but not a third sibling of them. Keep that distance when adding
colour.

## Evidence on Hand

- Real seeded content: two tenants, one author each, five published and two draft
  articles per tenant, four media rows. Enough to design against real densities
  rather than lorem.
- The two live sites at `websites/*`, each with their own `DESIGN.md` recording
  what they actually look like — the anti-reference for this project.
- No production usage, no analytics, no real editorial volume yet. **Do not
  fabricate throughput numbers, user counts, or performance claims.**

## Product Principles

1. **Throughput over impression.** The same ten people every day. Time-to-answer
   beats delight; a screen that is merely pleasant has failed.
2. **Say what state something is in, plainly.** Status confusion means the wrong
   thing goes public. Never convey status by colour alone.
3. **The editor is the product; everything else is navigation to it.**
4. **Density is a feature.** These are lists to scan, not content to be sold.
5. **Never imply an authority this tool does not have.** It is a client of the
   API. Hidden buttons, optimistic states, and client-side filters are not
   controls.

## Accessibility & Inclusion

No externally required standard established. Product-specific needs that follow
from daily all-day use: visible keyboard focus throughout, keyboard paths for
repeated actions (save, publish), status never carried by colour alone, and real
contrast in both light and dark.
