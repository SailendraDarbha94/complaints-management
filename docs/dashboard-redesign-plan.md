# Dashboard, sidebar and Apple-style redesign: build plan

Status: ready to build. Written 2026-12-03 from the officer's request of the same day, the brief's decisions, and a read of the code; revised the same day after a review, with each point checked against the code and the dataviz validator. Paths are relative to the repository root unless marked otherwise. "Web" means `apps/web`.

The officer asked for four things:

1. A dashboard to land on after signing in, with a pie chart, a bar chart and totals. It replaces "Today" as the landing page.
2. A left sidebar linking to Cases, RTI and Archive, with Log out at the bottom.
3. An Archive of closed cases.
4. A clean, minimal, modern look that follows Apple's design guidelines.

Nothing the officer uses today goes away. The Today page stays, called **Follow-ups**. The printed case history and the issued copies stay exactly as they print today.

---

## 1. What the officer will see

### 1.1 The sidebar (every signed-in page except the two print pages)

**Wide screens (1024 px and up).** A fixed left column, 248 px wide, full height, in the solid `--sidebar-bg-solid`. It is not translucent: a fixed column has nothing scrolling behind it, so a blur would only tint the page grey it already sits on. Translucency is kept where something does pass behind: the narrow top bar and the menu sheet (below). Each section below is separated by a hairline.

- **Skip link.** The first focusable element on every framed page is a "Skip to content" link, visually hidden until focused, pointing at `#content` (when framed, the `.app-main` wrapper gets `id="content"` and `tabindex="-1"`; attributes only, so `{children}` does not remount, and the bare markup stays exactly as 5.1 tests it). Keyboard users otherwise tab through eight sidebar controls on every page (WCAG 2.4.1).
- **Top.** Two lines, 20 px from the top and 16 px from the sides. They are plain text (`<p>`/`<span>`), **not a heading**: each page's own large title stays its only `h1`.
  - "Complaints Register" (17 px, semibold)
  - "Karnataka State Dental Council" (12 px, secondary grey)
- **Navigation.** A `<nav aria-label="Main">` with seven items, in this order:

| # | Label | Goes to | Icon (inline SVG, see 1.1.1) | Shown as current when the address is |
|---|---|---|---|---|
| 1 | Dashboard | `/` | four rounded squares | exactly `/` |
| 2 | Cases | `/cases` | folder | `/cases` or anything under `/cases/` |
| 3 | Inward mail | `/intake` | tray | `/intake` or anything under it |
| 4 | RTI | `/rti` | document with lines | `/rti` or anything under it |
| 5 | Register | `/register` | closed book | `/register` |
| 6 | Archive | `/archive` | archive box | `/archive` |
| 7 | Follow-ups | `/today` | calendar with a tick | `/today` |

  - Each item has a hit area at least 44 px tall and 8 px corner radius. It shows a 20 px icon, a 12 px gap and the label at 15 px, weight 500.
  - **Current item:** a soft tint of the accent behind it (`--nav-active-bg`), label and icon in the accent colour (`--stamp`), label weight 600, and `aria-current="page"`.
  - **Hover:** a faint grey wash. **Keyboard focus:** the standard 2 px accent focus ring.
  - A closed case's page (`/cases/<id>`) highlights **Cases**, because the address cannot tell open from closed. This is accepted. The page's own crumbs do know, and lead back to the Archive (1.4).
- **Footer** (after a hairline, pinned to the bottom):
  - A 32 px circle with the officer's initials (accent text on accent tint), then the officer's name at 15 px semibold, cut off with "…" if too long. If the name is empty, the email is shown (the notice page already does this: `name || email`).
    - As built (step 5): `initials(name)` in `lib/nav.ts` takes the first and last words, skipping titles such as "Dr." ("Dr. Asha Rao" gives AR), one letter for a single word or an email address, and "?" when there is no letter at all. The name also carries a `title`, so the full name shows on hover when it is cut off.
  - Under it, a full-width, 44 px **Log out** button: bordered secondary style (hairline `--rule` border; its words identify it, so it does not need the 3:1 `--field-border`), with a "door and arrow" icon.
    - While the request is going: "Logging out…" with the existing spinner.
    - If it fails: "Log-out did not go through." in an alert line under the button.
  - The behaviour is today's SignOutButton (see 3.4).

**Narrow screens (below 1024 px: tablets and phones).** The column is replaced by a top bar, 52 px tall and translucent (`--sidebar-bg` with `--sidebar-blur`, because the page does scroll under it), sticky at the top:

- Left: a 44×44 **menu** button (three lines), labelled "Open menu".
- Centre: the current section's name, such as "Cases".
- The menu button opens a sheet from the left. It is a native `<dialog>` opened with `showModal()`, 300 px wide (at most 86 vw), with the same content as the wide sidebar.
  - It traps focus and closes on Escape, on a tap outside, on the close button ("Close menu", xmark icon, top right), and on any navigation (the address changes).
  - It slides in over 240 ms, or instantly when reduced motion is preferred.
  - As built (step 5): the sheet's content is rendered only while it is open, so the page never holds two copies of the navigation or two Log out buttons (the server markup has exactly one `<nav aria-label="Main">`). The menu button carries `aria-haspopup="dialog"`, `aria-expanded` and `aria-controls="app-drawer"`. Besides the closes listed above, the sheet also closes when the window grows to 1024 px or more (a `matchMedia` listener), and when a link to the page already on screen is followed (no navigation would close it). The page beside the sheet is dimmed by a spread `box-shadow` on the sheet, with a clear `::backdrop`, not by a tinted `::backdrop`: the sheet blurs what is behind it, so a dimmed `::backdrop` turned the light sheet grey (about `#e8e8ea`) and took the 12 px council line in `--ink-3` below 4.5:1. The clear `::backdrop` still catches the tap outside, which targets the dialog itself; a tap anywhere inside the sheet lands on `.app-drawer-body`, which fills it.

**Where there is no sidebar:**

- `/signin`
- The non-officer notice page
- `/cases/<id>/history` and `/cases/<id>/history/copies/<copyId>` (print pages)
- Any page when the visitor is not signed in as an officer

#### 1.1.1 Icons

All icons:

- Are inline SVG, `viewBox="0 0 24 24"`, rendered at 20×20 px.
- Use `fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"`, with `aria-hidden="true" focusable="false"`.
- Live in one file, `apps/web/app/components/icons.tsx`, as small components.
- Are drawn in the spirit of SF Symbols, not copied from them.

```
Dashboard  <rect x="3.5" y="3.5" width="7" height="7" rx="1.75"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.75"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.75"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.75"/>
Cases      <path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2h7.4a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>
Inward     <path d="M3.5 13.5 6 5.5h12l2.5 8v4a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M3.5 13.5h5l1 2h5l1-2h5"/>
RTI        <path d="M7 3.5h7l4.5 4.5v10.5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z"/><path d="M14 3.5V8h4.5M8.5 12.5h7M8.5 16h5"/>
Register   <path d="M6 19.5V4.5A1.5 1.5 0 0 1 7.5 3H19v15H7.5A1.5 1.5 0 0 0 6 19.5zm0 0A1.5 1.5 0 0 0 7.5 21H19v-3"/>
Archive    <rect x="3" y="4" width="18" height="4.5" rx="1.25"/><path d="M4.5 8.5v9.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8.5M10 12.5h4"/>
Follow-ups <rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4M9 14.5l2 2 4-4"/>
Log out    <path d="M14 4.5H7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h7"/><path d="M11 12h9.5M17.5 8.5 21 12l-3.5 3.5"/>
Menu       <path d="M4 7h16M4 12h16M4 17h16"/>
Close      <path d="M6 6l12 12M18 6 6 18"/>
Chevron    <path d="m9.5 6 6 6-6 6"/>
Alert      <circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5.5M12 16.4v.1"/>
```

### 1.2 The Dashboard (`/`, the landing page after sign-in)

The page is one column inside the content area. It has a maximum width of 1200 px, 32 px side padding on wide screens and 16 px on phones. Its `<main>` carries the class `dash`, which is also a size container (`container: dash / inline-size`); every responsive rule on the page keys off that container's width, not the viewport, so it behaves the same with or without the sidebar. From top to bottom:

**A. Header.**
- Large title **"Dashboard"**: 34 px, bold, letter-spacing −0.02 em.
- Under it, the council-local date, for example "Thursday, 3 December 2026" (15 px, secondary grey). The date comes from the API's `today`, never from the browser.

**B. Notices.** These are the same notices Today shows, so a broken reminder job is never missed:
- **Reminders stale** (only when `ticker.stale`): the existing red banner text, unchanged ("Last ran N hours ago. This list may be out of date." or "Have never run. Nothing on this list is being escalated.").
- **Reminders healthy:** no banner. A quiet footnote sits under the date instead: "Reminders last ran at 07:02 today." The day word comes from the difference, in whole IST calendar days, between the last run's IST date and `today`: 0 gives "today", 1 gives "yesterday", anything more prints the date ("on 1 December"). A plain today-or-yesterday switch is not enough: `stale` only turns on after 26 hours, so a run at 22:30 IST two days ago is still healthy at 00:30 IST today. This also fixes Today bug 1. The helper, `lastRanWords(lastSuccessAt, today)`, lives in a new pure `apps/web/lib/ticker-words.ts`, is shared by the Dashboard and Follow-ups, and is unit-tested for 0, 1 and 2 days, including that 22:30-to-00:30 case.
- **Demo data:** the existing amber banner, the same text, while it is still true (question Q4).

**C. "Needs you": four stat tiles.** Section label "Needs you" (13 px semibold, secondary grey). Every tile is a single link (whole card clickable, focus ring, faint hover lift) with three lines: label (13 px, weight 500, secondary), value (34 px, semibold, proportional figures), foot (13 px, tertiary grey; omitted when empty).

Tile grid (both tile rows, C and E): a CSS grid with a 12 px gap. **Four columns** when the `dash` container is at least 760 px wide; **two columns** below that, which is what a 375 px phone (container about 343 px, tiles about 165 px) and a 768 px tablet both get. Never three, so a row of four never leaves one tile orphaned. Labels may wrap to two lines; tiles in a row stretch to the same height.

| Tile label | Value (exact definition) | Value colour | Foot | Link |
|---|---|---|---|---|
| Follow-ups overdue | `queue.summary.overdue`: live follow-ups, not snoozed, `due_on < today`, case not on hold, cancelled or closed, RTI not closed (QueueService.today) | red if > 0, otherwise ink | "N more snoozed past their date" when `summary.snoozedOverdue > 0` | `/today` |
| Due today | `queue.summary.dueToday` | amber if > 0 | none | `/today` |
| Needs a decision | `queue.summary.needsDecision` (stages propose_ex_parte, propose_closure, no_next_step) | accent if > 0 | none | `/today` |
| Inward mail waiting | `mail_message.status = 'unfiled'`, counted with `count(*)`, not the 200-capped tray | ink | "N from an unconfirmed sender" when > 0 | `/intake` |

**D. "Needs attention": the short list.** A card headed "Needs attention", with the count, and a link at the right: "All follow-ups" → `/today`.
- **Rows.** The follow-ups in the groups needs_decision, overdue and due_today, in Today's order (group order, then `due_on` ascending, then escalation descending). At most **8** rows, then a footer link "and N more on Follow-ups" → `/today`.
- **Each row** is at least 56 px tall:
  1. A status pill, always with words:
     - "N days overdue" (red tint, red text; "1 day overdue" for one)
     - "Due today" (amber tint)
     - "Needs a decision" (accent tint)
  2. The item title (15 px, weight 500).
  3. A meta line (13 px, secondary): case number, or RTI number, or "No case"; then " · " and the party name if any; then " · statutory" as a **neutral** tag (not red; see 2.5).
  4. A chevron at the right.
- The whole row links to `/cases/{caseFileId}` when **both** `caseFileId` and `caseNumber` are set, else to `/rti/{rtiRequestId}` when **both** `rtiRequestId` and `rtiNo` are set, else it is not a link. This is the full condition in `today/page.tsx:186-201` (`item.caseFileId && item.caseNumber`, `item.rtiRequestId && item.rtiNo`); the meta line shows the same number the link is built from, so a link never appears without its label.
- **No action buttons here.** Done, Snooze and Drop stay on Follow-ups, so the dashboard never offers half of a page's actions.
- **Empty:** "Nothing is overdue or due today." plus the "All follow-ups" link.

**E. "At a glance": four stat tiles** (same tile design):

| Tile label | Value (exact definition) | Foot | Link |
|---|---|---|---|
| Open cases | `case_file` with `deleted_at IS NULL AND state <> 'closed'` | "N on hold" when > 0 (`on_hold`) | `/cases` |
| Notices awaiting a reply | `respondentsAwaitingReply`: respondents with `notice_state = 'awaiting_reply'` on open, non-cancelled cases | "on N cases" (`casesAwaitingReply`) when it differs from the value | `/cases` |
| RTI applications pending | `rti_request` with `closed_at IS NULL AND reply_despatched_on IS NULL` (the RTI page's own "open", `rti/page.tsx:41`) | "N due within 7 days" (`due_on` between today and today+7) and "N past the due date" (`due_on < today`). The second is in red text with the alert icon, because it is overdue. | `/rti` |
| Closed this year | closed, non-cancelled cases whose `closed_at`, read in IST, falls between 1 April of the current financial year and today | "since 1 April 2026" | `/archive` |

Why the reply tile is worded by notice, not "Awaiting a dentist's reply" as the brief suggested: the pie (F) has a slice called "Awaiting the dentist", which counts cases by **stage** (`state = 'awaiting_respondent_reply'`). This tile counts **notices** still unanswered, which is a different number: a respondent can be an establishment rather than a dentist, a case can carry two notices, and a case's stage and its notices are recorded separately. Two near-identical labels with different numbers would look like a mistake, so the tile names what it counts.

**F. Charts.** Two cards side by side when the `dash` container is at least 1100 px wide (two equal columns; as built, see step 6: 5fr / 7fr put the donut's card under 480 px), stacked otherwise. Each chart card is itself a size container (`container: chart / inline-size`) for the rules inside it. Each card has:
- A title (17 px semibold).
- A one-line subtitle (13 px, secondary).
- At the right, a two-segment control **Chart | Table** (`aria-pressed`). Table swaps the plot for an equivalent table. The choice is remembered per chart in `localStorage`, inside try/catch. The server always renders **Chart**; the stored choice is read and applied in a `useEffect` after hydration, never during render, so server and client markup match.

*Pie (drawn as a donut): "Open cases by stage."*
- Subtitle: "Every open case, by where it stands. Cancelled cases are not counted."
- **Data:** `byStage` = every OPEN_STATE in lifecycle order with its count (zeros kept), from `case_file` with `deleted_at IS NULL AND state <> 'closed'`. Cases on hold are counted in their stage.
- **Slices:** at most five, in this fixed order and colour:

  | Slice | Stages it holds | Colour token |
  |---|---|---|
  | Received | intake_received | `--stage-1` |
  | Awaiting documents | awaiting_complainant_documents | `--stage-2` |
  | Under scrutiny | under_scrutiny | `--stage-3` |
  | Awaiting the dentist | awaiting_respondent_reply | `--stage-4` |
  | Committee and after | ready_for_committee + awaiting_expert_report + awaiting_order_despatch | `--stage-5` |

  - The first four names are the existing STATE_WORDS. "Committee and after" is the one new phrase. It exists because the dataviz skill's documented blue ramp yields at most five validated ordinal steps on a white card; see 2.4 for exactly what was tried and why custom shades were not used (and Q1).
  - A slice keeps its colour whether or not others are zero, so colour follows the stage, never its rank.
  - Zero slices are not drawn.
- **Geometry:**
  - `viewBox 0 0 220 220`, outer radius 100, inner radius 64.
  - The SVG is drawn at its natural size, `width: 220px; height: 220px` (never `width: 100%`), so its text renders at the sizes stated here and is never scaled down. 220 px fits the narrowest card (about 311 px on a 375 px phone).
  - Slices run clockwise from 12 o'clock, separated by a 2 px gap in the card's surface colour (stroke `var(--surface)`, 2 px).
  - With only one non-zero slice, draw a full ring.
- **Centre:** the total, 28 px bold, with "open" under it (13 px, tertiary).
- **Direct labels:** the count is printed inside a slice only if the slice spans at least 28°.
  - **15 px, weight 600, tabular figures.** The in-slice counts are short numerals at APCA Lc 62 or more (2.4), which is enough at that size and weight; they must not be drawn smaller or lighter.
  - The ink is near-black on `--stage-1` in light mode (and on `--stage-4` and `--stage-5` in dark mode), white otherwise (APCA, 2.4).
  - A slice too small for its label carries the value in the legend, the tooltip and the table.
- **Legend:** to the right of the donut (below it when the `chart` container is under 480 px). One row per slice, in slice order:
  - a 10×10 swatch with radius 3,
  - the name (15 px, ink),
  - the count, right-aligned with tabular figures,
  - the share in tertiary grey, such as "31%". Shares use largest-remainder rounding so they add up to 100.
  - Under "Committee and after", indented sub-lines (13 px, secondary) for each non-zero part: "Ready for the committee 2", "Order to dispatch 1", and "Awaiting GDCRI N" when present. As built (review fixes): the share column is `calc(var(--fs-body) * 3.25)`, not `3.25em`, so a part's 13 px count lines up with the 15 px counts above it.
- **Tooltip** (hover, or keyboard focus with arrow keys; see 1.2.1): the value first, strong: "4 cases · 31%". Then the stage name, secondary. The folded slice lists its parts.
- **Table view:**
  - Columns: Stage | Cases | Share.
  - One row per OPEN_STATE, individually and not folded, with its STATE_WORDS label and zeros shown as 0.
  - Then a "Total open" row.
- **Empty** (no open cases): no donut. Show "No open cases." and a link "See the Archive" → `/archive`.
- **Accessible name** of the SVG (`role="img"`): "Open cases by stage: Received 2, Awaiting documents 3, …, total 13."

*Bar: "Cases received each month."*
- Subtitle: "The last 12 months, by the date each case reached the Council." (Q2 decides whether ethics notices and cases from the paper book count; the default counts every non-cancelled case.)
- **Data:** `byMonth` has exactly 12 rows, `YYYY-MM`, oldest first, ending with the current IST month, zero-filled.
  - Each case falls in the month of its first `received` milestone, read in Asia/Kolkata. A case with no milestone falls back to `created_at`.
  - Cancelled cases are excluded.
- **Geometry.** The plot scales with the card, so **no text is drawn inside the SVG**: an SVG scaled uniformly to a 311 px phone card (a factor of about 0.49 from 640) would shrink 11-12 px labels to about 5-6 px. Instead:
  - The figure is a CSS grid: a 36 px y-label column on the left, the plot to its right, and an HTML x-label row under the plot.
  - The plot `<svg>` holds only marks: gridlines, baseline, bars and the transparent hit bands. `viewBox 0 0 600 240`, `width: 100%`, `height: auto` (uniform scaling, aspect kept). Gridlines and the baseline use `vector-effect="non-scaling-stroke"` so they stay 1 CSS px at any width.
  - 12 equal bands of 50 units. Each bar is centred, 24 units wide (48% of a band), in `--chart-bar`, with a 4-unit rounded top and a square bottom, growing from the baseline. A zero month draws no bar.
  - Every label is an HTML element positioned with percentages computed on the server from the same scale (`left: (i + 0.5) / 12 × 100%`; `bottom: value / top × 100%`), so it stays aligned with its mark at any width while rendering at its real CSS size.
- **Y axis:**
  - Whole numbers only. `niceTicks(max)` chooses a step from 1, 2, 5, 10, 20, 50 and so on, so there are at most 5 ticks. The top tick is at least 4. As built (review fixes): the tallest month reaches at most 85% of the top tick (`20 × max ≤ 17 × top`, whole numbers), so its value label has room inside the plot; 14 now tops at 20, not 15.
  - Labels are HTML, 11 px, tertiary, tabular figures, right-aligned in the y-label column.
  - Hairline gridlines in `--rule-soft`, a baseline in `--rule`, all solid.
- **X labels:** HTML, "Jan", "Feb", … (12 px, tertiary). The first bar and every January carry the year on a second line ("Dec / 2025"). When the `chart` container is under 480 px, every other month label is hidden (`visibility: hidden`, so the row keeps its rhythm), but the first month, every January and the current month always show.
- **Direct labels:** HTML, 12 px, the value above the cap of the tallest month (the first one, if tied) and of the current month. Nowhere else. As built (review fixes): each sits on a small `--surface` pad, so a gridline it crosses passes under the figure.
- **Tooltip:** "4 cases" (strong), then "November 2026" (secondary). The current month reads "December 2026, so far". The hovered bar lightens to 85% opacity.
- **Table view:**
  - Columns: Month | Cases received.
  - The 12 rows, with the current month labelled "December 2026 (so far)".
  - Then a "Total" row.
- **Empty** (all twelve zero): no plot. Show "No cases received in the last 12 months." As built (review fixes): a chart card is a flex column and an empty chart's box fills it (`flex: 1`, at least 128 px, centred), so two empty cards side by side stand level.
- **Accessible name:** "Cases received each month, January 2026 to December 2026: …".

**G. Error state.** Any failure other than 401 shows an error card. Whether the sidebar is around it depends on which call failed:
- If the dashboard fetch (`/v1/dashboard`) failed but the session read worked, the frame is there (the layout's `frameIdentity()` succeeded), so the sidebar and Log out are available.
- If the session read itself failed (`/v1/auth/me`, so `officerOnly()` threw), `frameIdentity()` failed on the same call and returned `null`: there is **no frame**. For that case the card carries its own **Log out** button (the same `LogOutButton`), so the officer is never stranded. The page knows which case it is in, because the two calls sit in separate try/catch blocks, as on Today.

The card:
- Title: "The dashboard could not be loaded"
- Text: "Something went wrong while reading the register. Try again in a moment; if it keeps happening, tell whoever looks after this website."
- The error message in a muted `<pre>`.
- Links: "Try again" → `/` and "Follow-ups" → `/today`; plus Log out when the gate failed (above).
- Each catch calls `unstable_rethrow(err)` first, as `today/page.tsx` does, so Next's redirect and dynamic-rendering signals pass through.
- A 401 redirects to `/signin`, as every page does.

#### 1.2.1 The chart hover layer (small client component)

- One tooltip `div` per chart, positioned absolutely within the figure, with 8 px padding, 10 px radius, `--shadow-2` and the surface background.
- Text is set **only with `textContent`**, read from `data-tip-value` and `data-tip-label` attributes on each mark's hit area.
- **Hit targets (in CSS px):** each bar band is a transparent full-height rect one band wide, so its width is the plot width ÷ 12: about 23 px on a 375 px phone, 48 px or more once the plot is at least 576 px wide (a card of about 650 px). A full-height column of that width is easy to tap, but it is below 44 px on phones; that is accepted because the tooltip is an extra, and every value is also in the direct labels or the table view. Each slice is its own path, slightly wider than the painted slice through the 2 px gap; on the 220 px donut every slice of 28° or more is well over 44 px along its arc.
- **Keyboard:** the plot (`<svg>`) has `tabindex="0"`. Left and Right (or Up and Down) move to the previous or next mark and show its tooltip. Escape hides it. Moving focus away hides it. A visible focus ring sits on the plot, and the active mark gets a 2 px `--ink` outline.
- **Screen readers:** each figure has one visually hidden `<p aria-live="polite">` beside the plot. Whenever the keyboard moves to a mark, the same text the tooltip shows ("4 cases, 31%, Under scrutiny") is written into it with `textContent`, so the active mark is announced. It is cleared on Escape and on blur. Hover does not write to it, so mouse users do not cause chatter.
- Tooltips are an extra. Every value is also in a direct label, the legend or the table view.
- Put the logic in `apps/web/lib/chart-tips.ts` as a plain function, `attachChartTips(root: HTMLElement): () => void`, with no imports. The client component calls it in `useEffect`. The static preview (5.3) inlines `attachChartTips.toString()` so hover can be checked without signing in. As built (step 6), it inlines the three small helpers the function calls as well (`nextIndex`, `tipLines`, `liveText`, exported from the same file so they are unit-tested).

### 1.3 The Archive (`/archive`, new)

- Large title "Archive".
- Summary: "{n} closed cases, most recently closed first. A case cancelled as opened in error is not listed here; the register keeps it, marked cancelled." The second sentence is the Cases page's sentence today, word for word (`cases/page.tsx:48-49`).
- One grouped table card with these columns:
  - Sl.
  - Case no. (link `/cases/{id}`, with the existing "from the book" chip)
  - Complainant ("suo motu" when none, as today)
  - Grievance
  - Closed (`formatDate(closed_at)`)
  - Why closed (`CLOSURE_REASON_LABEL[closure_reason]`; new column, the data is already in the row). It is added by an `archive` prop on the shared `CaseTable` (3.2); the Cases page does not pass it and its columns are unchanged.
- Sorted by `closed_at` descending, then Sl. descending.
- **Data:** `fetchCases()` (GET /v1/cases, which already excludes cancelled cases), filtered to `state === 'closed'`. No new API.
- **Empty:** "No closed cases yet. A case appears here once it is closed."
- As built (step 4): the summary says "1 closed case" for one. Until step 8 removes the leading "Today /" crumb everywhere, the Archive carries "Today / Archive", like its sibling top-level pages, so it has a way back before the sidebar exists (step 5); step 8 drops its crumb bar with theirs. The Archive table is titled "Closed", as the old Closed table on Cases was.

### 1.4 Every existing page after the restyle

General rules, true on every page:

- The sidebar is on the left. Every page keeps its own header, now with a large title (28 px bold sans on detail pages, 34 px on the top-level pages). The monospace uppercase page title goes.
- The heavy 2 px ink rules under headers go. Panels become white **inset grouped cards** (12 px radius, no border in light mode, `--shadow-1`, a hairline border in dark mode) on the light grey page.
- Panel headers stop being grey bars and become a 17 px semibold title on the card itself, with the count in tertiary grey.
- Uppercase, letter-spaced, monospace micro-labels become sentence-case 13 px secondary text. **The words themselves do not change.**
- Monospace stays only for things that are truly verbatim: email headers, file names, raw identifiers in `<code>`. Case numbers, dates and counts use the body font with tabular figures. How, given that `.mono` itself is frozen (4.1 rule 3): the nine spans that hold verbatim text get an added class `verbatim` next to `mono` (email addresses and the envelope sender at `cases/[id]/page.tsx:580`, `intake/[id]/page.tsx:161, 164, 430, 433`, `intake/tray-actions.tsx:133`, `intake/tray-suggestion.tsx:170`; the file name at `cases/[id]/compose/composer.tsx:337`; the key name at `intake/assistant/page.tsx:333`). As built (step 8): twelve spans, not nine. The case page's is at line 586 now, and `intake/assistant/page.tsx` also shows `aiEnabled`, `MAIL_ASSISTANT=on` and `docs/mail-assistant.md` in `mono` (a setting, an environment variable and a file path, raw identifiers like the key name), so they are `verbatim` too; a verbatim span is set at 0.92em, because the mono face runs large beside the body font. Then `.ui .mono:not(.verbatim) { font-family: var(--f-body); }` switches the other 29 or so uses (dates, Sl., counts, case numbers) to the body font, keeping `.mono`'s tabular figures. The builder re-greps `\bmono\b` outside `cases/[id]/history/` before the change and classifies any new use the same way. `.ui` never reaches the history pages, so paper is untouched. Complaint and letter text blocks (`.rti-asked`, `.rti-letter`, `.copy-text`, `.complaint-text`) use the body font with `white-space: pre-wrap`. That makes Kannada text readable, since the mono stack has no Kannada face.
- Tables: 44 px rows, hairline separators between rows (no dotted or dashed rules), a sticky header with no fill, and row hover in `--fill-hover`.
- Buttons:
  - Primary: filled accent, white text, 8 px radius, 44 px tall.
  - Secondary: surface fill, hairline border.
  - Text buttons: accent text with a 44 px hit area.
- Chips: 6 px radius, 12 px, weight 500, soft tint with strong text. Colours follow 2.5.
- Native controls: `accent-color: var(--stamp)` and `color-scheme: light dark`, so checkboxes, radios, date and file inputs match the theme.
- Banners: a rounded tinted card with an icon, a bold lead word (the old `.tag` text, no longer uppercase) and the sentence. No coloured border.

**Breadcrumbs.**
- The leading "Today /" crumb is removed from every page that has the sidebar, because the sidebar now says where you are and links to Follow-ups.
- Top-level pages (Cases, Inward mail, RTI, Register, Follow-ups, Archive) drop the crumb bar entirely.
- Deeper pages keep crumbs, starting at their section: "Cases / KSDC/2026/14 / Draft a letter", and New RTI keeps "RTI / New" (its only in-page link back to the RTI list). Every link they had except the leading Today crumb is kept; Follow-ups is one click away in the sidebar.
- A **closed** case's page (state `closed`, not cancelled) starts its crumbs with "Archive" → `/archive` instead of "Cases", because the Cases list no longer shows it. A cancelled case keeps "Cases", as today. The case page already has the state, so this is a one-line choice in `cases/[id]/page.tsx`.
- The two **print pages are not touched** and keep "Today / …" (it still works, and those files are protected).

Page by page:

- **Follow-ups (`/today`).**
  - Title "Follow-ups" (it was "Today", renamed to match the sidebar), with the long date beside it (as built, step 7: the Dashboard's "Thursday, 3 December 2026"; the council line goes too, since the sidebar carries it).
  - The masthead's own links (Inward mail / Cases / RTI / Register) and its Sign out go; both now live in the sidebar.
  - The ticker and demo banners stay.
  - The five summary cells become a row of five compact tiles with the same labels and numbers, and the same red, amber and accent meaning (as built, step 7: coloured only when the count is above zero). As built (review fixes): each tile puts its label first and its number under it, as the Dashboard's tiles do (the number stays the compact 28 px); the mail assistant's four tiles too.
  - Groups become cards. Every row keeps its Done, Snooze, Drop and Decide controls, now 44 px targets laid out as a small button row.
  - Fixes to Today bugs 1, 2, 3, 4, 7 and 8 (see 3.9).
- **Cases (`/cases`).**
  - Large title "Cases".
  - The summary reads "{open} open." followed by the existing register, RTI and cancelled sentences, plus "Closed cases are in the Archive ({closed})." with the link.
  - Only the **Open** table is shown. The Closed table moves to the Archive (brief decision 3).
  - As built (review fixes): on a phone (under 600 px of `app`) the table, the Archive's and RTI's become stacked rows rather than scrolling sideways; see 4.1 rule 11.
  - Table columns, links and chips are unchanged.
  - **New empty state** when there are cases but none is open (today the Closed table would fill the page; after the move nothing would): "No open cases. Closed cases are in the Archive." with the link. The existing "No cases yet." state stays for an empty register.
- **A case (`/cases/<id>`).**
  - Same two-column grid (main and 320 px side column) when the content area is at least 900 px wide (a container query, 4.1 rule 11), one column below that.
  - The status block (Status / Waiting on / Days waiting / Sl. No.) becomes a row of four small labelled values under the title. As built (review fixes): a grid of four columns, two by two under 600 px of `app`, so the second row lines up with the first.
  - The "Case history" button becomes a secondary button at the top right.
  - Banners become tinted cards. "On hold" and "From the book" are neutral (grey), not amber, because nothing is late. Cancelled is grey; Closed is green. As built (step 8): the two banners' class changes from `banner-demo` to the existing neutral `banner-void` (no new class), and a neutral banner is a white card with `--shadow-1` (a `--surface-sunk` tint is almost invisible on the grey page).
  - Panels are inset cards.
  - The timeline becomes a clean two-column list with hairlines, and gap markers in tertiary grey.
  - The case actions (Close, Reopen and the rest) are bordered buttons; the consequential ones use ink text (see Q5).
  - Every panel, table, form and link stays where it is.
- **Draft a letter (`/cases/<id>/compose`).**
  - Crumbs "Cases / case no. / Draft a letter", then the large title. As built (step 8): on a closed, non-cancelled case the first crumb is "Archive", as on the case page, since Cases no longer lists it.
  - The copy blocks become cards with a "Copy" button in the card header. The text uses the body font, `pre-wrap`.
  - The wet-signature notice is an amber banner. Fields are white with a 1 px `--field-border` and 10 px radius (4.1 rule 10).
- **Inward mail (`/intake`).**
  - Large title. "Sync" and "The mail assistant" sit at the header's right.
  - The Waiting / Filed / Set aside crumb row becomes an Apple **segmented control**: the same three links and the same `?status=` URLs. Markup only adds the class `tabs` to that `<nav>`. As built (review fixes): the `<nav>` is named ("Which mail") and the segment on screen carries `aria-current="page"` beside `here`, so the selection is said, not only drawn.
  - Message cards become list rows in one inset card. Chips and suggestion boxes become soft tinted cards with a 3 px accent dot instead of a 2 px bar.
  - As built (step 8, second half): the suggestion box is a grey (`--surface-sunk`) card led by a 6 px accent dot; 3 px read as a speck, and an accent tint would have swallowed the accent-tinted "Sure" chip inside it. A tray card's title (the email's subject) wraps on a phone, and its "File the copy" link has the look of the Done-style buttons beside it. The segmented control has no raised segment on the mail assistant's months, where both segments are links away.
- **A message (`/intake/<id>`).** Two-column grid as on the case page. The filed, voided and set-aside banners become tinted cards. The attachment table and the actions panel become cards.
  - As built (step 8, second half): the "Unconfirmed sender" warning loses `grave` (`rti-warn grave` → `rti-warn`), so it is amber like its chip in the tray: a caution, not lateness. The Set aside banner stays amber (`banner-demo`), as 2.5 does not remap it. The side column's forms (Open a case, Or add it to a case) put each label above a full-width field, with no rule under the card's title. The attachment table's file name cell carries `wrap`, so a long name breaks instead of pushing the other columns off a phone.
- **The mail assistant (`/intake/assistant`).** The month crumb row becomes a segmented "‹ previous / next ›" control (class `tabs`). The summary strip uses the tile style. Tables follow the general rules.
- **Register (`/register`).**
  - Large title and count. "Export to CSV" is a secondary button.
  - "The book" banner: neutral. The **"Provenance" banner moves from red to amber** (class `banner-bad` → `banner-demo` on `register/page.tsx:88`), because reconstructed dates are a caution, not lateness.
  - As built (step 8, second half): "The book" was amber (`banner-demo`); it becomes neutral by the same class change the case page's From the book banner had (`banner-demo` → `banner-void`). Export to CSV drops `button-strong` (a bordered secondary button). The table is one card that scrolls both ways, its header row held at the top on the card's own white, sentence case.
  - The cancelled banner stays grey. The wide table keeps its sticky header and scroll box.
  - As built (review fixes): the Case No. cell (`td.case-no`) is exempt from the 34ch ellipsis, which had hidden a cancelled row's "cancelled" chip (and the reason on it) at every width; the bug predates the restyle.
- **RTI (`/rti`).**
  - Large title. "Log an application" is a primary button.
  - The officers panel is a card.
  - The Deadlines banner stays red only when an application is late, amber otherwise (as today).
  - The "48 hours" chip changes from red to amber (`chip-hold` → new `chip-urgent` on `rti/page.tsx:122`): it is urgent, not late. Days-left numbers keep red for late and amber for soon.
- **New RTI (`/rti/new`).** Crumbs "RTI / New" (only the leading "Today /" goes), large title, the form as a grouped card. Textareas keep their minimum heights.
- **An RTI (`/rti/<id>`).**
  - The statutory clock becomes a large tile: "Due …" and "N days left", red only when late, amber when soon, accent otherwise.
  - "Grave" warnings stay red only for lateness (deemed refusal or penalty). The defects list moves to amber (see 2.5).
  - Steps and forms become cards.
  - As built (step 8, second half): the clock is a card with the due date at 28 px led by a 10 px dot in the clock's colour; "N days" is in that colour; soon tints the whole tile amber and late tints it red, as banners are tinted. The life-or-liberty note in Particulars loses `grave` (amber, like the list's "48 hours" chip: urgent, not late). The clock's own warnings keep the page's existing rule: grave when a warning says the reply is going AFTER the statutory period, or when a refusal is deemed (then every clock warning is red, the file being late). Warnings, the defects list and the clean-letter note are tinted cards with an icon (exclamation, or a tick for the clean letter) drawn as a CSS mask. The RTI forms' fields are 44 px; their two-field rows are `repeat(auto-fit, minmax(12rem, 1fr))`, so in the 320 px side column they stack without a query. "Log an application" on the RTI list becomes primary (`action` → `button-link button-strong`).
- **Sign in (`/signin`).**
  - No sidebar. A centred 400 px card on the grey page: the "Complaints Register" large title with the council name above it.
  - Fields 44 px with 10 px radius and the accent focus ring. A full-width primary button.
  - Same password or code flows and the same words. After success it goes to **`/`** (was `/today`).
- **Not-for-this-website notice.** No sidebar. The same centred card style with the same words. Its button reads **"Log out"**, the same name as in the sidebar (was "Sign out").
- **Loading (every route).** The spinner and "Loading…" are centred in the content area. The sidebar stays visible, because the frame lives in the root layout (3.2).
- **Case history and issued copy (`/cases/<id>/history…`).**
  - **On paper: unchanged, byte-for-byte**, checked by the PDF comparison in 5.4.
  - On screen: no sidebar. The colours follow the new tokens. A small `@media screen` block in `screens.css` gives the controls (copy radios, print button, issue form) the new button and field look. `history.css` and the history page files are not edited.
  - As built (step 9): the block is the last thing in `screens.css`, and every selector in it starts with `main.history`, which outranks history.css's `.history` rules whichever file loads last. The controls are inset cards (the copy choices with Print; Issue a numbered copy), with sentence-case 13 px labels, 15 px choices with 18 px radios and tick boxes in the accent, 44 px fields with the `--field-border`, and "Print or save as PDF" as the one filled button. The amber caution (sending the office copy outside) and the green "Copy issued" box are tinted cards instead of 3 px side bars. The controls and the crumbs use the system face through a new `--f-ui` token (2.1), because history.css redeclares `--f-body` as Public Sans on `.history`; the copy below keeps the paper's faces. A refusal ("Not printed", "Not shown") is the banner card in ink with the alert icon, not red: nothing in it is late (2.5). On paper it still prints with the frozen `.banner` rules. history.css's own reds (`history-not-intact`, the CONFIDENTIAL tag, the cancelled band) are left alone, as 2.5 says.

---

## 2. Design tokens

### 2.1 Font

**System font stack, no web font for the site.**

```
--f-body: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI",
          system-ui, Roboto, "Helvetica Neue", Arial, "Noto Sans Kannada", "Nirmala UI",
          "Kannada Sangam MN", sans-serif;
--f-mono: ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace;
```

As built (step 9): the stack is declared once as `--f-ui`, and `--f-body: var(--f-ui)`. The value of `--f-body` is unchanged. history.css redeclares `--f-body` on `.history`, so the Case history's on-screen controls need the system face under a name it does not touch (1.4).

Why:

- Apple's guidelines say to use the platform's own typeface. That gives SF Pro on the Mac and iPhone (with optical sizing) and Segoe UI Variable on the officer's Windows 11 machine.
- The stack costs no download, has no flash of a fallback font, and keeps working offline.
- Kannada falls through to the OS's Kannada face exactly as today. Naming three Kannada faces makes that explicit.
- Inter was rejected: it is a second network font, has no Kannada, and is not Apple's face either.

The Google Fonts link for Public Sans and IBM Plex Mono **stays in `app/layout.tsx`**. The history pages name those fonts in `history.css`, so removing the link would change the paper. Moving the link onto the two history pages is a possible later clean-up, not part of this plan.

### 2.2 Light `:root` (globals.css, replacing lines 6-26)

The 16 colour names stay: they are the contract with 343 references, and `history.css`'s print block re-declares them, so paper is immune. Contrast figures were measured with the dataviz script's `contrast()`.

```css
:root {
  color-scheme: light dark;

  /* Colour: the 16 existing names, new values */
  --paper: #f2f2f7;        /* grouped background (page) */
  --surface: #ffffff;      /* cards */
  --surface-sunk: #f5f5f7; /* fills inside cards: quote blocks, neutral chips, hover */
  --ink: #1d1d1f;          /* 16.83 on surface, 15.08 on paper */
  --ink-2: #424245;        /* 10.01 / 8.97 */
  --ink-3: #6e6e73;        /* 5.07 on surface, 4.54 on paper: AA for small text */
  --rule: #d2d2d7;         /* separators, field borders */
  --rule-soft: #e5e5ea;    /* hairlines inside cards, gridlines */
  --stamp: #0066cc;        /* accent (system blue, text-safe step): 5.57 on surface */
  --stamp-soft: #e5f0fb;   /* accent tint: stamp on it 4.82 */
  --seal: #d70015;         /* red: overdue only, 5.38 on surface */
  --seal-soft: #fdeceb;    /* seal on it 4.71 */
  --amber: #a35200;        /* due today / soon / caution, 5.58 on surface */
  --amber-soft: #fdf1e1;   /* amber on it 5.01 */
  --moss: #1f7a35;         /* done / healthy, 5.39 on surface */
  --moss-soft: #e6f4ea;    /* moss on it 4.75 */

  --f-body: (as 2.1);
  --f-mono: (as 2.1);

  /* New: roles that alias or extend the colours (never used in history.css) */
  --accent: var(--stamp);
  --accent-fill: #0066cc;            /* filled buttons; white on it 5.57 */
  --on-accent: #ffffff;
  --field: #ffffff;                  /* text fields and secondary buttons (was --paper) */
  --field-border: #86868b;           /* text fields, selects, textareas: 3.62 on #fff, 3.25 on --paper (WCAG 1.4.11) */
  --fill-hover: rgba(0, 0, 0, 0.04);
  --fill-pressed: rgba(0, 0, 0, 0.08);
  --nav-active-bg: rgba(0, 102, 204, 0.08); /* over --sidebar-bg-solid = #e2eaf4; --stamp on it 4.59 (0.10 gave 4.49, under AA) */
  --sidebar-bg: rgba(246, 246, 248, 0.82);  /* translucent: narrow top bar and menu sheet only */
  --sidebar-bg-solid: #f6f6f8;       /* the wide sidebar; ink-3 on it 4.70 */
  --sidebar-blur: saturate(180%) blur(20px);
  --focus-ring: #0066cc;
  --neutral-chip-bg: #ececf0;
  --neutral-chip-ink: #424245;

  /* Charts (2.4) */
  --stage-1: #86b6ef; --stage-2: #3987e5; --stage-3: #256abf; --stage-4: #184f95; --stage-5: #0d366b;
  --stage-ink-1: #0b0b0b; --stage-ink-2: #ffffff; --stage-ink-3: #ffffff; --stage-ink-4: #ffffff; --stage-ink-5: #ffffff;
  --chart-bar: #2a78d6;
  --chart-grid: var(--rule-soft);
  --chart-axis: var(--rule);

  /* Type scale (px / line-height / weight) */
  --fs-large-title: 34px; --lh-large-title: 41px;   /* 700, letter-spacing -0.02em */
  --fs-title-1: 28px;     --lh-title-1: 34px;       /* 700 */
  --fs-title-2: 22px;     --lh-title-2: 28px;       /* 600 */
  --fs-title-3: 20px;     --lh-title-3: 25px;       /* 600 */
  --fs-headline: 17px;    --lh-headline: 22px;      /* 600 */
  --fs-body: 15px;        --lh-body: 22px;          /* 400; dense officer tables */
  --fs-callout: 14px;     --lh-callout: 20px;
  --fs-subhead: 13px;     --lh-subhead: 18px;       /* labels, meta, chips are 12 */
  --fs-footnote: 12px;    --lh-footnote: 16px;
  --fs-caption: 11px;     --lh-caption: 13px;       /* chart axis ticks only */

  /* Spacing: 8 pt grid (4 for hairline nudges) */
  --sp-1: 4px; --sp-2: 8px; --sp-3: 12px; --sp-4: 16px; --sp-5: 20px; --sp-6: 24px;
  --sp-8: 32px; --sp-10: 40px; --sp-12: 48px; --sp-16: 64px;

  /* Radii */
  --r-xs: 4px;   /* chart bar caps, tiny swatches */
  --r-sm: 6px;   /* chips */
  --r-md: 8px;   /* buttons, nav items */
  --r-field: 10px;
  --r-lg: 12px;  /* cards, banners, tooltips */
  --r-pill: 999px;

  /* Elevation: restrained */
  --shadow-1: 0 1px 2px rgba(0, 0, 0, 0.04), 0 0 0 0.5px rgba(0, 0, 0, 0.05);
  --shadow-2: 0 8px 24px rgba(0, 0, 0, 0.12), 0 2px 6px rgba(0, 0, 0, 0.08);
  --card-border: none;
  --hairline: 1px solid var(--rule-soft);

  /* Sizes */
  --hit: 44px;
  --sidebar-w: 248px;
  --topbar-h: 52px;
  --content-max: 1200px;

  /* Motion */
  --ease: cubic-bezier(0.25, 0.1, 0.25, 1);
  --ease-out: cubic-bezier(0.2, 0.8, 0.2, 1);
  --dur-1: 120ms;  /* hover, press */
  --dur-2: 200ms;  /* toggles, tooltips */
  --dur-3: 240ms;  /* the menu sheet */
}
```

### 2.3 Dark `:root` (inside the existing `@media (prefers-color-scheme: dark)`, replacing lines 28-47)

Dark mode has its own chosen values, not an inversion: Apple's dark grouped background with elevated `#1c1c1e` cards. The app has no theme toggle, so the existing media-query pattern stays.

```css
@media (prefers-color-scheme: dark) {
  :root {
    --paper: #000000;
    --surface: #1c1c1e;
    --surface-sunk: #2c2c2e;
    --ink: #f5f5f7;          /* 15.63 on surface */
    --ink-2: #c7c7cc;        /* 10.10 */
    --ink-3: #98989d;        /* 5.93 on surface, 4.85 on sunk */
    --rule: #38383a;
    --rule-soft: #2c2c2e;
    --stamp: #409cff;        /* text-safe system blue for dark: 6.01 */
    --stamp-soft: #0a2540;   /* stamp on it 5.49 */
    --seal: #ff6961;         /* 6.03 */
    --seal-soft: #3a1614;    /* 5.71 */
    --amber: #ff9f0a;        /* 8.28 */
    --amber-soft: #3a2a0c;   /* 6.74 */
    --moss: #30d158;         /* 8.42 */
    --moss-soft: #10301a;    /* 7.12 */

    --accent-fill: #0071e3;  /* white on it 4.70 (old dark pair was 2.45) */
    --field: #2c2c2e;
    --field-border: #7c7c80; /* 4.09 on the #1c1c1e card, 3.35 against the #2c2c2e field fill */
    --fill-hover: rgba(255, 255, 255, 0.06);
    --fill-pressed: rgba(255, 255, 255, 0.10);
    --nav-active-bg: rgba(64, 156, 255, 0.16); /* over #161618 = #1d2b3d; --stamp on it 5.06 */
    --sidebar-bg: rgba(28, 28, 30, 0.78);
    --sidebar-bg-solid: #161618;
    --focus-ring: #409cff;
    --neutral-chip-bg: #2c2c2e;
    --neutral-chip-ink: #c7c7cc;

    --stage-1: #184f95; --stage-2: #256abf; --stage-3: #3987e5; --stage-4: #86b6ef; --stage-5: #b7d3f6;
    --stage-ink-1: #ffffff; --stage-ink-2: #ffffff; --stage-ink-3: #ffffff; --stage-ink-4: #0b0b0b; --stage-ink-5: #0b0b0b;
    --chart-bar: #3987e5;

    --shadow-1: none;
    --shadow-2: 0 8px 24px rgba(0, 0, 0, 0.5);
    --card-border: 1px solid rgba(255, 255, 255, 0.08);
  }
}
```

Base rules added beside the tokens:

- `:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }` on everything. The browser default ring no longer has to stand in; nothing sets `outline: none`.
- `accent-color: var(--stamp)` on `.ui` (see 4.1).
- `@media (prefers-reduced-motion: reduce)` keeps the existing spinner and progress-bar slowdown and adds `transition-duration: 0ms` to every new transition (sidebar sheet, hover, tooltip, segmented control). As built (step 3), that is one rule in the existing reduced-motion block: `.ui *, .ui *::before, .ui *::after { transition-duration: 0ms !important; }`, so it covers every transition the restyle adds without listing them, and never reaches the history pages.
- As built (step 3): `.ui { font-size: var(--fs-body); line-height: var(--lh-body); accent-color: var(--stamp); }`, then the element defaults of 4.1 rule 4 under `:where(.ui)`: links in `--stamp`; `h1` / `h2` / `h3` at the large-title, title-2 and headline sizes (type only: margins are left to each page); `table` collapsed with `th` aligned to the start; `input`, `select`, `textarea` and `button` take `font: inherit; color: inherit`; `code` and `pre` in `--f-mono` at 0.92em, `pre` wrapping.

### 2.4 Chart palette and validator output

**Pie: an ordinal blue ramp.** Stages are a lifecycle, so swapping their order would change the meaning. The dataviz skill therefore calls for one hue with monotone lightness, not categorical hues. One hue also keeps red and amber out of the chart, where they would read as overdue or due today.

The light ramp starts no lighter than step 250, so the lightest slice still clears 2:1 on white. The dark ramp is the same hue with its anchor flipped: early stages sit nearest the surface. All values come from the skill's documented blue ramp (`references/palette.md`, "Sequential hue"), as the skill's rule 6 requires ("Documented palette only… no eyeballed values", `references/color-formula.md`). The steps were also chosen to keep every in-slice label at APCA Lc 62 or more (table below): the earlier draft's light step 350 and dark step 300 sat at Lc 61.6 and 54.8.

The validator is `scripts/validate_palette.js` in the dataviz skill. These are its runs against this app's real card surfaces:

```
node validate_palette.js "#86b6ef,#3987e5,#256abf,#184f95,#0d366b" --ordinal --mode light --surface "#ffffff"
  [PASS] Lightness monotone     steps read light→dark
  [PASS] Adjacent ΔL            all gaps >= 0.06
  [PASS] Light-end contrast     #86b6ef at 2.11:1 vs surface
  [PASS] Single hue             hue spread 4°
  → ALL CHECKS PASS   (exit 0)

node validate_palette.js "#184f95,#256abf,#3987e5,#86b6ef,#b7d3f6" --ordinal --mode dark --surface "#1c1c1e"
  [PASS] Lightness monotone     steps read light→dark
  [PASS] Adjacent ΔL            all gaps >= 0.06
  [PASS] Light-end contrast     #184f95 at 2.10:1 vs surface
  [PASS] Single hue             hue spread 3°
  → ALL CHECKS PASS   (exit 0)
```

**Why five slices, not six or seven.** The limit comes from the skill's documented-palette rule, not from what one hue can hold in principle:

- Light: all 210 six-step subsets of the documented steps usable on white (250 to 700) were run through the validator with `--ordinal --mode light --surface "#ffffff"`. **None passes**: each has at least one adjacent pair under the 0.06 lightness gap (for example `#104281/#0d366b` 0.047, `#2a78d6/#256abf` 0.048).
- Dark: of the 462 six-step subsets of steps 100 to 600, exactly one passes (`#184f95,#256abf,#3987e5,#6da7ec,#9ec5f4,#cde2fb`). Six slices in dark mode alone would give the two modes different slices, so it is not used.
- Custom shades **do** pass: re-stepped six-step ramps such as `#86b6ef,#5b9be8,#3080dc,#1d63b8,#134a90,#0a2f5e` (light) and `#184f95,#2263b5,#3480dc,#5c9be8,#86b6ef,#b4d2f6` (dark) clear every validator check. They are not used by default because they leave the skill's documented set (its rule 6). Q1 asks the officer whether the detail is worth that.
- Folding only two tail stages would not help: `awaiting_expert_report` is unreachable until phase 3 (`case-lifecycle.ts:283-287`), so the reachable open stages are already six, and five colours still force "Ready for the committee" into the fold.

So the tail stages (committee, expert, order) fold into one slice, "Committee and after". The legend lists the parts under it and the table view lists every stage. Slices are separated by the 2 px surface gap, and the legend always names them, so identity never rests on shade alone.

**Bar: one series**, the skill's categorical slot 1. A single series takes no legend; the title names it.

```
node validate_palette.js "#2a78d6" --mode light --surface "#ffffff"   → band, chroma, contrast ≥ 3:1: ALL PASS
node validate_palette.js "#3987e5" --mode dark  --surface "#1c1c1e"   → band, chroma, contrast ≥ 3:1: ALL PASS
```

**Ink inside slices (APCA, the skill's `apca()`):**

| Slice | Light step | white / black | Use | Dark step | white / black | Use |
|---|---|---|---|---|---|---|
| 1 | 250 `#86b6ef` | 45.9 / 62.4 | black | 600 `#184f95` | 92.3 / 16.2 | white |
| 2 | 400 `#3987e5` | 69.1 / 40.3 | white | 500 `#256abf` | 81.8 / 27.4 | white |
| 3 | 500 `#256abf` | 81.8 / 27.4 | white | 400 `#3987e5` | 69.1 / 40.3 | white |
| 4 | 600 `#184f95` | 92.3 / 16.2 | white | 250 `#86b6ef` | 45.9 / 62.4 | black |
| 5 | 700 `#0d366b` | 100.6 / 0.0 | white | 150 `#b7d3f6` | 28.1 / 78.7 | black |

The weakest label is Lc 62.4 (black on step 250, in both modes). In-slice counts are 15 px, weight 600 (1.2 F). Figures are `apca()` from the validator, as absolute values.

**Chart chrome:**
- Axis and tick text: `--ink-3`.
- Gridlines: `--chart-grid`, 1 px, solid.
- Baseline: `--chart-axis`.
- Tooltip: `--surface` background, `--shadow-2`, `--r-lg` radius. The value is `--ink` semibold; the label is `--ink-2`.
- Text never takes a series colour.

**Forced colours or print** (the dashboard only): slices get a 45°/135° hatch, using `@media (forced-colors: active)` and `@media print`. Never on by default. This is the **second** new `@media print` block in the plan (3.8 lists both). Like every rule in `dashboard.css`, its selectors start with `.dash` (for example `.dash .slice-3`), because a stylesheet a page imports stays in the document after a client-side navigation to another page, including a history page; scoped to `.dash`, nothing in it can match the printed history.

### 2.5 Status and semantic colours: red means a party is overdue, nothing else

| Meaning | Token | Where it is used (classes kept) |
|---|---|---|
| **Overdue / late** | `--seal`, `--seal-soft` | `v-overdue`, `g-overdue`, `age-overdue`, `rti-clock.is-late`, `rti-days.late`, `.penalty`, `rti-warn.grave` (deemed refusal), `banner-bad` for the stale ticker and late RTI deadlines, the dashboard's overdue tile and pills, "past the due date", **new: `late-count`** (Follow-ups' snoozed cell "· N late", which used `.statutory`; 3.9 item 7) |
| Due today / soon / caution | `--amber`, `--amber-soft` | `v-today`, `g-due_today`, `age-due_today`, `chip-awaiting_reply`, `chip-reconstructed`, `chip-draft`, `rti-clock.is-soon`, `rti-warn`, `rti-days.soon`, `date-mark`, `suggest-note`, `banner-demo`, **new: `chip-urgent` ("48 hours"), `chip-unconfirmed`, `rti-defects`, register Provenance** |
| Needs a decision / accent / structure | `--stamp`, `--stamp-soft` | `v-decision`, `g-needs_decision`, `age-needs_decision`, `chip-verbatim`, `panel-consequential`, `rti-clock` default, `suggest`, `row-decide`, links, primary buttons, focus, `nav-progress`, the active nav item |
| Done / healthy | `--moss`, `--moss-soft` | `banner-ok`, `chip-replied`, `chip-in`, `done-message`, `rti-clean` |
| Neutral | `--neutral-chip-bg` / `--neutral-chip-ink`, `--surface-sunk`, `--ink-2`, `--ink-3` | `.chip` default, `g-this_week`, `g-later`, `g-snoozed` and their ages, **new: `.statutory` (was red; after its snoozed-late use moves to `late-count`, it marks only the " · statutory" tag), `chip-hold` / "on hold" (was red), `chip-ex_parte` (was red; neutral with a 1 px `--ink-2` inset outline so it reads as weighty), `banner-void`, `panel-quiet`, the `g-council_officer`, `g-respondent`, `g-complainant`, `g-expert_body`, `g-committee` and `g-nobody` group heads (they had no rule)** |
| Errors and failed actions | `--ink` text, weight 600, with the Alert icon in `--ink-2`, on `--surface-sunk` | `.error`, `.form-error`, `.rti-error`, `.meta.warn`, `.form-note.warn`, the log-out alert (all were red). **Q5.** |
| Consequential buttons | `--ink` text, bordered, with a confirm step as today | `action-grave` (Close, Reopen), the cancel-case submit (were red). **Q5.** |

Status colours never carry meaning alone. Every red, amber or accent pill, tile or banner also has words ("3 days overdue", "Due today", "Needs a decision", "Reminders") and, on the dashboard, the Alert icon next to anything overdue.

`history.css`'s own red (`history-tag` CONFIDENTIAL, `history-not-intact`, `history-band-cancelled`) is **not touched**: it prints black, and the file is protected.

---

## 3. Architecture

### 3.1 Where the frame lives: the root layout, chosen by address

Considered and rejected:
- **A route group.** It would move about 40 files. The case pages and their history pages would sit in two trees under different groups. Three tests that read file paths would break. The layout would still need a session.
- **A component rendered by each page.** The sidebar would vanish during every navigation, because `app/loading.tsx` has no session. It would also vanish on the pages' early returns.

Chosen:

- **`apps/web/app/layout.tsx`** (server) fetches who is signed in for the frame, then renders the existing `<NavigationProgress/>` and `<AppFrame identity={…} apiUrl={…}>{children}</AppFrame>`.
  - `identity` comes from a new **`apps/web/lib/frame-identity.ts`**:
    ```ts
    import { unstable_rethrow } from 'next/navigation';

    export async function frameIdentity(): Promise<{ name: string } | null> {
      try {
        const session = await fetchSession();
        const access = accessFor(session);
        return access.officer ? { name: session.user.name || session.user.email } : null;
      } catch (err) {
        // Next's own signals (dynamic rendering bail-out, redirect) must pass through:
        // get() reads cookies(), and swallowing that during a prerender (the built-in
        // not-found page renders this layout too) breaks the build. Today's page does the same.
        unstable_rethrow(err);
        return null;   // not signed in, or the API failed: the page itself decides what to show
      }
    }
    ```
  - Apart from Next's internal signals, it **never throws or redirects**. Pages still gate themselves first, with `officerOnly()`; ADR-0003 is unchanged. The comment at `website-access.ts:15-18` stays true: the layout decides only whether to *draw* the sidebar, never whether the page may fetch. A non-officer gets `null`, so no sidebar. Not signed in, or a 401, also gets `null`; the page redirects to `/signin` as before.
  - `apiUrl` is `process.env.NEXT_PUBLIC_API_URL ?? API_URL`, exactly what SignOutButton is given today.
  - Cost: one extra `GET /v1/auth/me` on a full page load or a `router.refresh()`. Client navigations do not re-render the root layout.
- **`apps/web/app/components/app-frame.tsx`** (client) uses `usePathname()`:
  ```tsx
  const framed = identity !== null && !isBarePath(pathname);
  return (
    <div className={framed ? 'app app-framed ui' : 'app'}>
      {framed && <Sidebar identity={identity} apiUrl={apiUrl} pathname={pathname} />}
      <div className="app-main">{children}</div>
    </div>
  );
  ```
  - The tree shape is the same whether framed or bare, so `{children}` never remounts when the sidebar appears or disappears.
  - In bare mode, `.app` and `.app-main` have **no CSS at all**. Every frame rule is under `.app-framed`, so the print pages get two inert block `div`s around their `<main>`.
  - Bare `.app` / `.app-main` (that is, any selector not under `.app-framed`) must never get `transform`, `filter`, `backdrop-filter`, `contain`, `container-type` or `will-change`. Those properties re-anchor `position: fixed`, and the printed history's running footer depends on fixed positioning. The sidebar may blur itself, since it is a sibling, not an ancestor.
  - **One deliberate exception, framed pages only:** `.app-framed .app-main { container: app / inline-size; }`, so the existing breakpoints can respond to the content width rather than the viewport (4.1 rule 11). `container-type` implies layout containment, which makes `.app-main` the containing block for fixed-position descendants. That is safe here: the history pages are never framed, and on framed pages nothing inside `.app-main` is `position: fixed` (the only fixed element in the site CSS is `.nav-progress`, `globals.css:458`, which the layout renders outside `AppFrame`).
- **`apps/web/lib/nav.ts`** (pure, unit-tested):
  - `NAV_ITEMS` (label, href, icon key), in the order of 1.1.
  - `activeHref(pathname)`
  - `isBarePath(pathname)`: true for `/signin` and for `/^\/cases\/[^/]+\/history(\/|$)/`
  - `sectionTitle(pathname)` for the narrow top bar
  - As built (step 4): each item's icon is a `NavIcon` key (`dashboard`, `cases`, `inward`, `rti`, `register`, `archive`, `followups`), mapped to its component by `NAV_ICONS` in `icons.tsx`, so `nav.ts` stays free of React. All three functions ignore a query, a fragment and a trailing slash. `activeHref` returns `null` where no item is current (for example `/signin`), and matches a section only at a `/` boundary (`/casesx` is not Cases). `sectionTitle` falls back to "Complaints Register".
  - The hrefs are typed `Route` literals (`'/'`, `'/cases'`, `'/intake'`, `'/rti'`, `'/register'`, `'/archive'`, `'/today'`). `/archive` type-checks once its page exists, so the Archive page is built in step 4, together with `nav.ts` (section 6). No cast is needed, and the sidebar (step 5) never links to a page that does not exist yet.
- **`apps/web/app/components/sidebar.tsx`** (client):
  - The "Skip to content" link (first in the DOM, before the aside).
  - The `<aside class="app-sidebar">` for wide screens, holding `<nav aria-label="Main">`.
  - The `<header class="app-topbar">` with the menu button for narrow screens.
  - The `<dialog class="app-drawer" aria-label="Menu">` holding the same `<SidebarContent/>`, closed by an effect on `pathname` and by its close button.
  - Links use `PendingLink`, so each item shows the existing pending spinner.
- **`app/loading.tsx`** is unchanged. It renders inside `.app-main`, so the sidebar stays while a page loads.
- As built (step 5):
  - `frame-identity.ts` is as above, with a named `FrameIdentity` type. `layout.tsx` is now `async`; `<NavigationProgress/>` stays outside `AppFrame`, so the fixed progress bar is never inside the `app` size container.
  - `AppFrame` gives `.app-main` `id="content"` and `tabIndex={-1}` only when framed. Its focus ring is drawn inset (`outline-offset: -2px`), so it shows when the skip link moves focus there; nothing sets `outline: none`.
  - `sidebar.tsx` exports `Sidebar` and `SidebarContent`, which renders the brand, the navigation and the footer.
  - The frame CSS is a new "App frame" section at the end of `globals.css`. Every rule is under `.app-framed`, except `.logout-button` and `.logout-error`. Those two are single-class rules, because the Dashboard's error card (step 6) shows `LogOutButton` when there is no frame. Neither class appears on a history page.
  - Signing in and logging out both call `router.refresh()`, which re-renders the root layout. The sidebar therefore appears straight after sign-in and goes straight after log-out, without a full reload.

Pages render their own `<main className="shell …">` inside `.app-main`, as now. The `.shell` max-width rules keep working within the content area.

### 3.2 Files that change or are new

**New:**
- `apps/web/lib/nav.ts`, `apps/web/lib/nav.test.ts`
- `apps/web/lib/frame-identity.ts`
- `apps/web/app/components/app-frame.tsx`, `sidebar.tsx`, `icons.tsx`
- `apps/web/app/components/dashboard/stat-tile.tsx`, `needs-attention.tsx`, `stage-donut.tsx` (server SVG), `month-bars.tsx` (server SVG), `chart-figure.tsx` (client: Chart | Table control and the tooltip host)
- `apps/web/lib/dashboard-chart.ts` (pure: `stageSlices`, `shares` (largest remainder), `arcPath`, `niceTicks`, `monthLabel`, `barPath`), `apps/web/lib/dashboard-chart.test.ts`
- `apps/web/lib/chart-tips.ts`, `apps/web/lib/chart-tips.test.ts` (the pure parts: index stepping, text assembly)
- `apps/web/lib/ticker-words.ts`, `apps/web/lib/ticker-words.test.ts` (`lastRanWords`, 1.2 B)
- `apps/web/lib/case-split.ts` (`openCases`, `archivedCases`), `apps/web/lib/case-split.test.ts`
- `apps/web/app/archive/page.tsx` (with `export const dynamic = 'force-dynamic'`, like every page)
- `apps/web/app/cases/case-table.tsx`: the CaseTable moved out of `cases/page.tsx`, so Cases and Archive share it. Its existing output is unchanged; it gains one prop, `archive?: boolean`, which adds the "Why closed" column after "Closed". As built (step 4): `archive` replaces the old `closed` prop rather than sitting beside it, because the Cases page no longer draws a closed table; in archive mode "Why closed" takes the place of the old closed table's blank sixth column, so the Archive has exactly the six columns of 1.3. The open table's markup was checked byte-for-byte against the old component before the old one was deleted. `apps/web/lib/case-table.test.ts` renders it both ways (`renderToStaticMarkup`, as in 5.1's app-frame test): without the prop the header row is exactly today's; with it, "Why closed" shows `CLOSURE_REASON_LABEL[closure_reason]`.
- `apps/web/app/v1/dashboard/route.ts`, `apps/web/lib/dashboard-route.test.ts`
- `apps/web/lib/app-frame.test.ts`
- `packages/core/src/modules/dashboard/dashboard.ts`, `packages/core/src/modules/dashboard/dashboard.db.test.ts`
- `apps/web/app/dashboard.css` (dashboard and chart rules, imported by `app/page.tsx`). **Every selector starts with `.dash`**, the class on the Dashboard's `<main>`: a stylesheet a page imports stays loaded after a client-side navigation, so an unscoped rule here could reach any later page, the history pages included.

**Changed:**
- `apps/web/app/layout.tsx`: the frame (the fonts link stays).
- `apps/web/app/page.tsx`: the redirect becomes the Dashboard page (gate, fetch, render), adding `export const dynamic = 'force-dynamic'` like every other page (the redirect-only file has none today).
- `apps/web/app/signin/sign-in-form.tsx`: `router.replace('/')` at lines 66 and 84, and the comment at 28.
- `apps/web/app/signin/page.tsx`: add `ui` to the `<main>` class.
- `apps/web/app/components/officer-only.tsx`: add `ui` to the `<main>` class; the button text follows sign-out.tsx.
- `apps/web/app/components/sign-out.tsx`: extract `useSignOut(apiUrl)`; SignOutButton keeps its markup with the new words; add `LogOutButton` for the sidebar.
- `apps/web/app/today/page.tsx`: title, masthead links and sign-out removed, bug fixes (3.9).
- `apps/web/app/cases/page.tsx`: Open only, the Archive sentence, the new "No open cases" empty state (1.4), imports CaseTable.
- `apps/web/app/cases/[id]/page.tsx`: besides dropping the "Today /" crumb, the first crumb is "Archive" for a closed, non-cancelled case (1.4).
- The nine verbatim `mono` spans listed in 1.4 gain the class `verbatim`.
- Crumbs on these pages, deleting the "Today /" link or the whole crumb nav on top-level pages:
  - `cases/[id]/page.tsx`, `cases/[id]/compose/page.tsx`
  - `intake/page.tsx`, `intake/[id]/page.tsx`, `intake/assistant/page.tsx`
  - `register/page.tsx`
  - `rti/page.tsx`, `rti/[id]/page.tsx`, `rti/new/page.tsx`
  - `archive/page.tsx` (added in step 4 with "Today / Archive"; it drops the crumb bar like the other top-level pages)
- Class changes:
  - `register/page.tsx:88`: `banner-bad` → `banner-demo`
  - As built (step 8, second half), also: `register/page.tsx` "The book" `banner-demo` → `banner-void` and Export `button-link button-strong` → `button-link`; `rti/page.tsx` "Log an application" `action` → `button-link button-strong`; `intake/[id]/page.tsx` the unconfirmed-sender warning and `rti/[id]/page.tsx` the life-or-liberty note drop `grave`; `intake/[id]/page.tsx` the attachment file name `<td>` gains `wrap`. Each class already existed.
  - `rti/page.tsx:122`: `chip-hold` → `chip-urgent`
  - `intake/page.tsx:73` and `intake/assistant/page.tsx:102`: add `tabs` to the second crumb nav
- `apps/web/app/globals.css`, `apps/web/app/screens.css`: tokens and the restyle (section 4).
- `apps/web/lib/api.ts`: `Dashboard` type and `fetchDashboard()`.
- `apps/web/lib/website-access.test.ts`: remove the `'page.tsx'` entry from NOT_CHECKED, because `/` is now a real, gated page.
- `apps/web/lib/officer-only.test.ts`: add `'dashboard:GET'` to MUST_BE_OFFICER_ONLY.
- `packages/core/src/index.ts`: export `dashboard` and its types, and `type TodayQueue`.

**Not touched:**
- `apps/web/app/cases/[id]/history/**` (pages, controls, `history.css`, `__golden__`)
- All `@media print` blocks
- `packages/db` (no migration)
- `packages/core/src/modules/notifications/digest.service.ts`: the email still says "Open the queue: …/today", and that page still exists.

### 3.3 Redirects

- `/` → the Dashboard, a real page gated by `officerOnly()`. Not signed in → `/signin`, as every page.
- After sign-in → `/`.
- `/today` keeps working, and digest-email links keep working.
- A signed-in officer who opens `/signin` is still not redirected. That is not asked for, so it is out of scope.

### 3.4 Log out

`sign-out.tsx` becomes:

- `useSignOut(apiUrl)`: today's logic, unchanged. It is `useAction`; it POSTs `${apiUrl}/v1/auth/signout` with credentials, then `router.replace('/signin')` and `router.refresh()`.
- `SignOutButton`: the existing component for the notice page.
- `LogOutButton`: the sidebar's full-width button.

As built (step 4): `useSignOut(apiUrl)` returns `{ pending, error, signOut }`. `LogOutButton` renders `<div class="logout"><button class="logout-button">` with the `LogOutIcon` before the words, and on failure a `<p class="logout-error" role="alert">` with the `AlertIcon`; its CSS (full width, 44 px, hairline border) comes with the frame CSS in step 5, the first step that shows it. `lib/sign-out.test.ts` holds both buttons to the new words. Until step 7 removes it, Follow-ups' masthead SignOutButton also reads "Log out".

Both read "Log out", "Logging out…" and "Log-out did not go through.". This is a deliberate wording change to the officer's own word, so one action has one name. The existing behaviour that a non-2xx response still navigates is kept unchanged (Q8).

### 3.5 GET /v1/dashboard

`apps/web/app/v1/dashboard/route.ts`:

```ts
import { dashboard } from '@ksdc/core';
import { withAuth } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The landing page's numbers. Officer-only: withAuth without `roles`. */
export const GET = withAuth(async ({ tx, ctx, services }) => {
  const today = services.followups.today(ctx.config);
  const [queue, ticker] = await Promise.all([
    services.queue.today(tx, ctx, today),
    services.queue.tickerHealth(tx),
  ]);
  // The follow-up numbers come from the very queue Follow-ups shows, so the two never disagree.
  return { ...(await dashboard(tx, ctx, today, queue)), ticker };
});
```

### 3.6 The core function

`packages/core/src/modules/dashboard/dashboard.ts`:

```ts
import { sql } from 'drizzle-orm';
import { OPEN_STATES, STATE_WORDS, type CaseState } from '@ksdc/contracts';
// Tx and EngineContext: import them exactly as queue.service.ts does (same module paths).
import type { IsoDate } from '../../common/working-days.js';
import type { QueueItem, TodayQueue } from '../followups/queue.service.js';
import { fiscalYearOfDay } from '../cases/case-history-copy.service.js';

export interface DashboardTiles {
  openCases: number; onHold: number;
  casesAwaitingReply: number; respondentsAwaitingReply: number;
  rtiPending: number; rtiDueWithin7: number; rtiPastDue: number;
  closedThisYear: number;
  mailWaiting: number; mailUnconfirmed: number;
  overdue: number; dueToday: number; needsDecision: number; snoozedOverdue: number; // from queue.summary
}
export interface Dashboard {
  today: IsoDate;
  yearStart: IsoDate;                                           // 1 April of today's financial year
  tiles: DashboardTiles;
  byStage: { state: CaseState; label: string; count: number }[];  // every OPEN_STATE, lifecycle order, zeros kept
  byMonth: { month: string; count: number }[];                  // exactly 12, 'YYYY-MM', oldest first
  needsAttention: { total: number; items: QueueItem[] };
}
export async function dashboard(
  tx: Tx, ctx: EngineContext, today: IsoDate, queue: TodayQueue,
  opts: { attentionLimit?: number } = {},
): Promise<Dashboard>
```

Parameters: `cid = ctx.councilId`, `tz = ctx.config.calendar.timezone`, `yearStart = \`${fiscalYearOfDay(today).slice(0, 4)}-04-01\``. Every table in every `FROM` and `JOIN` carries an explicit `council_id = ${cid}::uuid` on top of RLS (the case-list.ts convention). Nothing uses `now()` or the session time zone.

**(a) Tiles: one row.**

```sql
SELECT
 (SELECT count(*)::int FROM case_file c
   WHERE c.council_id=${cid}::uuid AND c.deleted_at IS NULL AND c.state<>'closed') AS open_cases,
 (SELECT count(*)::int FROM case_file c
   WHERE c.council_id=${cid}::uuid AND c.deleted_at IS NULL AND c.state<>'closed' AND c.on_hold) AS on_hold,
 (SELECT count(*)::int FROM case_respondent cr
    JOIN case_file c ON c.id=cr.case_file_id AND c.council_id=${cid}::uuid
   WHERE cr.council_id=${cid}::uuid AND cr.notice_state='awaiting_reply'
     AND c.deleted_at IS NULL AND c.state<>'closed') AS respondents_awaiting_reply,
 (SELECT count(DISTINCT cr.case_file_id)::int FROM case_respondent cr
    JOIN case_file c ON c.id=cr.case_file_id AND c.council_id=${cid}::uuid
   WHERE cr.council_id=${cid}::uuid AND cr.notice_state='awaiting_reply'
     AND c.deleted_at IS NULL AND c.state<>'closed') AS cases_awaiting_reply,
 (SELECT count(*)::int FROM rti_request r
   WHERE r.council_id=${cid}::uuid AND r.closed_at IS NULL AND r.reply_despatched_on IS NULL) AS rti_pending,
 (SELECT count(*)::int FROM rti_request r
   WHERE r.council_id=${cid}::uuid AND r.closed_at IS NULL AND r.reply_despatched_on IS NULL
     AND r.due_on BETWEEN ${today}::date AND ${today}::date + 7) AS rti_due_within_7,
 (SELECT count(*)::int FROM rti_request r
   WHERE r.council_id=${cid}::uuid AND r.closed_at IS NULL AND r.reply_despatched_on IS NULL
     AND r.due_on < ${today}::date) AS rti_past_due,
 (SELECT count(*)::int FROM case_file c
   WHERE c.council_id=${cid}::uuid AND c.deleted_at IS NULL AND c.state='closed'
     AND (c.closed_at AT TIME ZONE ${tz})::date BETWEEN ${yearStart}::date AND ${today}::date) AS closed_this_year,
 (SELECT count(*)::int FROM mail_message m
   WHERE m.council_id=${cid}::uuid AND m.status='unfiled') AS mail_waiting,
 (SELECT count(*)::int FROM mail_message m
   WHERE m.council_id=${cid}::uuid AND m.status='unfiled' AND m.sender_check='unverified') AS mail_unconfirmed
```

Notes:
- The RTI predicates are the RTI page's (`rti/page.tsx:41-44`), so the two pages agree.
- `case_respondent.reply_due_at` is never written; do not use it.
- `overdue`, `dueToday`, `needsDecision` and `snoozedOverdue` are copied from `queue.summary`.

**(b) By stage.**

```sql
SELECT c.state::text AS state, count(*)::int AS n FROM case_file c
WHERE c.council_id=${cid}::uuid AND c.deleted_at IS NULL AND c.state<>'closed'
GROUP BY c.state
```

Then: `OPEN_STATES.map(s => ({ state: s, label: STATE_WORDS[s], count: byState.get(s) ?? 0 }))`. Folding into five slices is presentation and happens in the web (`stageSlices`), so the API keeps every stage.

**(c) By month: 12 IST months, zero-filled.**

```sql
WITH months AS (
  SELECT generate_series(date_trunc('month', ${today}::date::timestamp) - interval '11 months',
                         date_trunc('month', ${today}::date::timestamp), interval '1 month')::date AS month_start),
rcv AS (
  SELECT date_trunc('month', coalesce(m.occurred_at, c.created_at) AT TIME ZONE ${tz})::date AS month_start
  FROM case_file c
  LEFT JOIN LATERAL (SELECT occurred_at FROM case_milestone
                      WHERE council_id=${cid}::uuid AND case_file_id=c.id AND milestone='received'
                      ORDER BY occurred_at LIMIT 1) m ON true
  WHERE c.council_id=${cid}::uuid AND c.deleted_at IS NULL)
SELECT to_char(mo.month_start,'YYYY-MM') AS month, count(rcv.month_start)::int AS n
FROM months mo LEFT JOIN rcv ON rcv.month_start = mo.month_start
GROUP BY mo.month_start ORDER BY mo.month_start
```

The `::timestamp` casts stop `date_trunc` from resolving in the session time zone. If Q2 says complaints only, add `AND c.case_kind='patient_complaint'` to `rcv`, and add a test.

**(d) Needs attention.** No SQL.

```ts
const items = queue.byUrgency
  .filter((g) => g.key === 'needs_decision' || g.key === 'overdue' || g.key === 'due_today')
  .flatMap((g) => g.items);
return { total: items.length, items: items.slice(0, opts.attentionLimit ?? 8) };
```

Export from `packages/core/src/index.ts`: `dashboard`, `type Dashboard`, `type DashboardTiles`, `type TodayQueue`, and (as built) the row types `type DashboardStage` and `type DashboardMonth`, named so `byStage` and `byMonth` are not anonymous. Then rebuild core (`pnpm --filter @ksdc/core build`), because web consumes `dist`.

**Web side.** In `apps/web/lib/api.ts`:
- A hand-written `Dashboard` interface mirroring the above, plus `ticker: TodayResponse['ticker']` and reusing `QueueItem`.
- `export function fetchDashboard() { return get<Dashboard>('/dashboard'); }`

### 3.7 Archive route

- `apps/web/app/archive/page.tsx`: `officerOnly()` first; then `fetchCases()` in try/catch, sending 401 to `/signin` and rethrowing anything else (the cases page's pattern); then `archivedCases(rows)`.
- `apps/web/lib/case-split.ts`:
  - `openCases(rows)` = `rows.filter(r => r.state !== 'closed')`, in the API's order.
  - `archivedCases(rows)` = `rows.filter(r => r.state === 'closed')`, sorted by `closed_at` descending, then `register_sl_no` descending.
- No new endpoint; GET /v1/cases is already officer-only and excludes cancelled cases.

### 3.8 How the print pages and sign-in stay untouched

- **No sidebar:** `isBarePath` matches both history routes, and `/signin`, so the frame renders only two inert `div`s.
- **No CSS reaches paper.** The only rules that reach paper from globals.css and screens.css are `* {box-sizing}`, `html, body {margin, padding}`, the `body` rule, `.shell` and `.shell-wide`, `.mono`, and, on refusal pages only, `.banner`, `.banner-bad` and `.tag`. Section 4.1 freezes exactly those. No element-level selector is added outside `.ui`.
- **No new print rules** apply to the history pages. (Step 9's history block is `@media screen`, so it is not a print rule.) There are exactly two new `@media print` blocks:
  1. In globals.css: `.app-framed .app-sidebar, .app-framed .app-topbar, .app-framed .skip-link { display: none } .app-framed .app-main { margin-left: 0 }`. `.app-framed` never exists on a history page. As built (step 5), the list also hides `.app-framed .app-drawer`, in case the sheet is open when someone prints.
  2. In dashboard.css: the slice hatch (2.4), every selector under `.dash`. `.dash` never exists on a history page, even when dashboard.css is still loaded after a client-side navigation.
- **Fonts:** the Public Sans and Plex link stays in the root layout.
- **Proof:** the PDF comparison (5.4) at build steps 3, 7, 8 and 9.
- **Sign-in:** same files, flows and words. It is restyled only through the `.ui`-scoped and `.signin-*` rules. The one behaviour change is the redirect to `/`.

### 3.9 Follow-ups (`/today`) fixes made while restyling

The bug numbers are from the code survey.

1. Healthy-ticker line says "today", "yesterday" or the date correctly, from the whole-day IST difference between `lastSuccessAt` and `summary.today` (`lastRanWords`, 1.2 B).
2. Empty-state sentence becomes "Nothing is scheduled: no open case or RTI has a follow-up waiting." (`total === 0` means nothing is scheduled at all).
3. "By who you are chasing" is shown only when `byWaitingOn.length > 0`.
4. `const chipKey = showUrgencyChip ? item.urgency : item.urgency;` becomes `item.urgency`, and the dead `showUrgencyChip` prop is removed. Behaviour is identical.
5. ErrorState copy becomes the dashboard's (1.2 G), with the same two cases: inside the frame when only the queue fetch failed; bare, with its own Log out button, when the gate's session read failed. It drops the separate-API wording and the API_URL. As built (step 7): titled "Follow-ups could not be loaded", with "Try again" (`/today`) and "Dashboard" (`/`).
6. Not changed: the Demo data banner (Q4).
7. The snoozed cell's " · N late" (`today/page.tsx:107`) is an overdue count, so it gets its own class, `late-count`, kept in `--seal`; its inline `fontSize` style moves to that CSS rule. Only then does `.statutory` become neutral, so it marks just the " · statutory" tag on rows (`today/page.tsx:186`).
8. The waiting-on group heads get the neutral head style.
9. Sign-out moves to the sidebar.

---

## 4. CSS migration

### 4.1 Rules

1. **Keep every class name.** Pages, helpers (`confidenceChipClass`), runtime-built names (`g-${key}`, `age-${key}`, `chip-${state}`, `is-late`, `history-band-*`) and tests depend on them. New classes are only added, and only where listed (`app*`, `skip-link`, `ui`, `tabs`, `chip-urgent`, `late-count`, `verbatim`, `dash` and the dashboard classes under it; as built, also `nowrap` (step 9) and, from the review fixes, `list-title`, `list-end`, `list-who`, `list-aside` and `case-no`).
2. **Change token values, not references.** The 16 colour names keep their 343 references. New tokens feed only new or non-history rules.
3. **The frozen set**, which can reach paper on the history pages. Leave these exactly as they are:
   - `* {box-sizing}` and `html, body {margin; padding}`
   - `body { background; color; font-family; font-size: 15px; line-height: 1.55; -webkit-font-smoothing }`. The values come from tokens; do not edit the declarations.
   - `.shell` and `.shell-wide`: change only `max-width`, `margin` and `padding`. Keep single-class specificity. Never add `display`, `grid`, `position`, `transform` or similar.
   - `.mono`: unchanged.
   - `.banner`, `.banner-ok`, `.banner-bad`, `.banner-demo`, `.tag`: base rules unchanged. Their new look is written as `.ui .banner`, `.ui .banner-ok`, … overrides. The refusal banners on the history pages get a matching look on screen only, through `@media screen { .history .banner … }` in screens.css.
4. **The `.ui` scope.** `.ui` is on the framed wrapper and on the `<main>` of `/signin` and of the notice page. Any element-level rule (`a`, `h1`-`h3`, `p`, `table`, `th`, `td`, `input`, `select`, `textarea`, `button`, `code`, `pre`) and the new body typography (`font-size: var(--fs-body); line-height: var(--lh-body)`) are written under `.ui`. The history pages never carry `.ui`, so these rules can never reach paper. As built (step 3), the element rules are written `:where(.ui) a`, `:where(.ui) h1` and so on: `:where()` adds no specificity, so an element default (0,0,1) never outranks a component's own class rule such as `.button-link` or `.masthead h1`, whichever file or position either is in. `.ui` itself (the body typography and `accent-color`) is a plain class.
5. **Everything else is rewritten in place** in globals.css and screens.css, keeping each rule's selector: panels, chips, tables, timeline, forms, actions, RTI, assistant, crumbs, spinner, link-button, form-error and so on. Some of those classes appear on history pages (`.crumbs`, `.action`, `.action-buttons`, `.form-error`, `.link-button`, `.spinner`), but they sit in the screen-only `.history-controls` and crumbs, and history.css hides them in print (lines 506-510). Changing them alters only the history page's screen controls, which is intended.
6. **Never edit `history.css`** or any existing `@media print` block. The two new print blocks are listed in 3.8.
7. **Fix the hard-coded width** at `screens.css:1087-1093`, `max-width: calc(100vw - 96px)`. The sidebar is not the reason (that rule only applies below 940 px, where there is no sidebar); the reason is that its 96 px hard-codes today's shell, panel and cell paddings, all of which the restyle changes. And `max-width: 100%` would not do: in a horizontally scrolling table a percentage resolves against the cell, which is as wide as the table, so the letter would overflow again. Instead:
   - `.table-scroll:has(> .letters-table) { container-type: inline-size; }`, which makes the letters table's own scroll box the reference width. (Not every `.panel-body`: there are about 40, and inline-size containment would collapse any that sit in a shrink-to-fit context.)
   - `.letters-table .letter-text-row .rti-letter { position: sticky; left: 0; max-width: calc(100cqi - 2 × <the new cell padding>); }`, inside `@container app (max-width: 899px)`, the same condition that makes the case grid one column (rule 11). Keep `left: 0`. As built (step 8): the cell padding is 12 px, so `calc(100cqi - 24px)`; checked at 375 px with a letter opened.
   - Neither class appears on the history pages.
8. **Dark mode:** shadows are off and cards get a hairline border (`--card-border`); every soft/strong pair was measured above. Replace the hard-coded `#fff` on filled buttons (globals.css:408; screens.css:455, 565, 835, 1301) with `var(--on-accent)` on `var(--accent-fill)`. As built, the sign-in submit (globals.css, `.signin-form button[type='submit']`) was switched in step 3, because step 3's sign-in check runs in dark mode and white on the dark `--stamp` (#409cff) is only 2.6:1; its other sign-in restyling stays in step 7. The screens.css four are step 8, except `screens.css:835` (the Follow-ups confirm step's submit), done in step 7. As built (step 8, first half): the other three are done (the form submits and `.button-strong`), and screens.css has no `#fff` left.
9. **Hit targets:**
   - `.action`, `.button-link`, `.button-strong`, the sign-in submit and the Log out button get `min-height: var(--hit)`.
   - Compact inline controls (`.row-actions button`, `.row-decide`, `.link-button`, `.letter-toggle`) stay visually 32 px but get `position: relative` and a transparent `::after { inset: -6px }`, so the hit area is 44 px.
10. **Fields:** the nine `--paper` field and secondary-button fills (globals.css:382; screens.css:419, 445, 513, 556, 614, 824, 1488; history.css:78 and 130 excluded) become `var(--field)` with `var(--r-field)` radius. **Text fields, selects and textareas** get a 1 px `var(--field-border)` border (3.62:1 light, 4.09:1 dark against the card), because a white field on a white card is told apart only by its border, and WCAG 1.4.11 asks 3:1 for that boundary; the `--rule` hairline (1.51:1) would fail. **Secondary buttons** keep the `var(--rule)` hairline: their words identify them. (As built, `screens.css:824`, the Follow-ups confirm step's field, was done in step 7.) As built (step 8, first half): every field rule in screens.css now has the `--field-border`, `--field` and `--r-field`, including `.rti-form`'s fields (with `input:not([type])` and `[type='tel']` added to its list) and `.month-picker input`, whose sizes are left to the second half; `.action-form`'s field rule no longer reaches checkboxes and radios. `lib/case-pages.test.ts` holds every bordered field rule to `--field-border`. No `--paper` fill is left in screens.css.
11. **Breakpoints follow the content, not the viewport.** With a 248 px sidebar from 1024 px, the viewport no longer says how wide the content is (at 1024-1300 px the content area is about 712-1000 px, which would squeeze the case page's main column to about 390 px beside the 320 px side column). So the existing viewport queries in screens.css become container queries on the `app` container (3.1):
    - `screens.css:104` case grid `(min-width: 940px)` → `@container app (min-width: 900px)`.
    - `screens.css:363` timeline `(max-width: 620px)` → `@container app (max-width: 620px)`.
    - `screens.css:843` `.row` and `screens.css:1464` `.intake-head-actions` `(max-width: 760px)` → `@container app (max-width: 760px)`. (As built, the `.row` one was done in step 7 with the rest of Follow-ups' screens.css section.)
    - `screens.css:1087` letters rule → `@container app (max-width: 899px)` (rule 7).
    - As built (step 8, first half): the case grid, timeline and letters queries are converted; only `.intake-head-actions` (the second half's) is still a viewport query. One new query: below 600 px of `app` the case page's "Case history" button moves under the summary.
    - As built (step 8, second half): `.intake-head-actions` is `@container app (max-width: 760px)`. screens.css has no viewport query left; its only `@media` blocks are `(forced-colors: active)`, which `lib/mail-rti-pages.test.ts` holds it to. One more new query: below 600 px of `app`, a table that is a whole card (Cases, the Archive, RTI) keeps each cell on one line and scrolls sideways, the grievance wrapping at 16em or more.
    - As built (review fixes), replacing both:
      - `.intake-head-actions` is `@container app (max-width: 899px)`. The header wraps between about 776 and 852 px of `app` (the description is 68ch), so at 760 a 768 px tablet had the link ragged under the button; from 899 px down the two line up at their left.
      - The whole-card tables no longer scroll sideways on a phone: below 600 px of `app` each row is a wrapping flex row, as Follow-ups' rows are. The number (`td.list-title`) is the title with its chips under it; the column that decides (`td.list-end`: Days, Closed, Due) sits at its right under its heading; a `tr::before` ends that line; then the Sl. or the date received (`td.list-aside`) and who it is (`td.list-who`), "Sl. 41 · Test Complainant A"; then every other cell as a 13 px line wrapping at the card's width, the waiting-on and stage words with their `.meta` on one line. The `thead` stays in the markup, visually hidden; a heading that the cell's words do not make plain is in `data-label` (Sl., Received, Days, Closed, Why closed, Due, Days taken) and drawn by `::before`. The card-wide 20 px outer padding rule is written `:where(.panel > .table-scroll) .inner-table …` so the phone rule outranks it. The cell classes and `data-label` are new markup in `cases/case-table.tsx` and `rti/page.tsx` (4.1 rule 1 lists them now).
    - `history.css:439` and every rule in history.css stay viewport queries; the history pages are never framed, and the file is not edited.
    - A page rendered unframed (only when the layout's session read failed, 1.2 G) has no `app` container, so these queries do not match: the case grid stays one column and the narrow variants do not switch on. That page still works and reads; the case is rare (the page's own session read succeeded but the layout's did not), so this is accepted.

### 4.2 Order of work

These map to build steps 3, 7, 8 and 9:

1. Tokens and base (`globals.css` 1-72): the `.ui` typography, focus ring and `color-scheme`. The site immediately turns grey, white and blue.
2. The frame (`globals.css` new section "App frame").
3. globals.css components:
   - masthead (kept for the notice page)
   - banners (via `.ui`)
   - summary tiles
   - groups and rows
   - age and chip
   - empty and error
   - sign-in
   - spinner and nav-progress
   - link-button and form-note
4. screens.css by section, top to bottom: crumbs, case-head, panels, utilities, lists, chips, tables, timeline, actions and forms, composer, register, RTI, cancelled, assistant. Then the `@media screen` history-controls block. As built (step 9), that block is screens.css's only `@media` apart from `(forced-colors: active)`; `lib/mail-rti-pages.test.ts` allows it by name.

Delete the dotted and dashed separators, the 2-4 px coloured left bars (replace them with the tinted card plus a 6 px dot or an icon), the uppercase and letter-spacing, and the mono on labels.

### 4.3 Checks for each CSS step

- `pnpm --filter web test`: read the counts. `respondent-contact-request.test.ts:143-146` needs the `.contact-form .rti-hint { … overflow-wrap: anywhere … }` rule kept in screens.css.
- `node scripts/check-vocabulary.mjs`
- The PDF comparison (5.4)
- Static previews of the pages touched (5.3), in light, dark and 375 px wide

---

## 5. Tests and previews

### 5.1 New and changed tests

**Core: `packages/core/src/modules/dashboard/dashboard.db.test.ts`.** Uses the pattern of `queue.service.test.ts` and `respondent-contact.db.test.ts`.
- **Setup:**
  - A fresh council UUID **per `it`**, because `withCouncil` commits and counts are council-wide. Use `seedCouncilAndOfficer` in each test's own `withCouncil`, plus one `otherCouncil` seeded with a case of every kind, to prove isolation.
  - `ctx = { councilId, userId, config: KSDC_CONFIG }`, and `today = '2026-12-03'` passed explicitly.
  - Build rows through the real services (`intake.create`, `lifecycle.apply`, `lifecycle.cancel`, `rti.receive`, `rti.close`, `mail.ingest`, `mail.fileOnCase`, `mail.dismiss`) and through `makeCaseFile` / `makeRespondent`.
  - As built, three things are set on the row with SQL, each because the service path is another test's business: an RTI's `reply_despatched_on` (recording a reply as sent needs a decision and a composed letter first), a message's `sender_check = 'unverified'` (the test council has no sender list, so ingest leaves it NULL), and the 205 bulk unfiled messages that prove the count is not capped at the tray's 200. `makeCaseFile` cannot insert a `closed` row (the `case_file_closed_needs_reason` check), so closed cases are always closed through `lifecycle.apply`.
  - The test council's config sets `intakeSenders: []`, as `mail-intake.service.test.ts` does, so test messages are not set aside on arrival.
- **Cases:**
  1. **Cancelled excluded everywhere.** An open case, a closed case and a cancelled case give open 1, closedThisYear 1, a byStage total of 1, and the cancelled case appears in no month.
  2. **On hold.** A held case counts in openCases and onHold, and in its stage.
  3. **Awaiting reply.** Two respondents awaiting on one case and one on another give respondents 3 and cases 2. A case closed with a respondent still awaiting is not counted. Neither is a cancelled one.
  4. **RTI boundaries.** RTIs due on today−1 (past due, pending), today (within 7), today+7 (within 7) and today+8 (pending only); one with a reply despatched; one closed. Expect pending 4, due within 7 → 2, past due 1.
  5. **Financial-year boundary.** A case closed with `occurredAt 2026-03-31T18:00:00Z` (23:30 IST, 31 March) is not counted. One closed at `2026-03-31T19:00:00Z` (00:30 IST, 1 April) is. `yearStart` is `'2026-04-01'`.
  6. **Months.** Exactly 12 rows from `'2026-01'` to `'2026-12'`, zero-filled.
     - `receivedAt 2026-10-31T19:00:00Z` counts in **2026-11**.
     - A case received 2025-12-15 is outside the window.
     - A `makeCaseFile` row with no milestone falls back to `created_at`. `makeCaseFile` leaves `created_at` at its `now()` default, which would tie the test to the real clock (as in the known assistant-test failure), so the test pins it first: `UPDATE case_file SET created_at = '2026-06-10T06:00:00Z' WHERE id = …`, and asserts the case counts in **2026-06**.
  7. **byStage** lists every OPEN_STATE in order, zeros kept, with STATE_WORDS labels.
  8. **Mail.** Unfiled, filed and dismissed messages, plus an unverified unfiled one, give waiting 2 and unconfirmed 1. The count comes from `count(*)`, not from the 200-capped `tray()`.
  9. **Needs attention** is built from a hand-made `TodayQueue`: it keeps only the three groups, in order; `total` counts all; `items` is sliced to `attentionLimit`.
  10. **Council isolation.** The other council's rows change none of the numbers.
- **Run:** `pnpm --filter @ksdc/core test`, and read the pass/fail counts. The known date-dependent failure in `assistant.service.test.ts` is not ours.

**Web: route and officer-only.**
- `apps/web/lib/dashboard-route.test.ts`, in the shape of `case-history-route.test.ts`:
  - Mock `@/lib/route` (`withAuth: h => h`) and `@ksdc/core`'s `dashboard`.
  - Assert that the same `today` from `services.followups.today` reaches `queue.today` and `dashboard`; that `dashboard` receives the queue; and that the response merges `ticker`.
- `apps/web/lib/officer-only.test.ts`: add `'dashboard:GET'` to MUST_BE_OFFICER_ONLY. The existing walk then proves committee members and auditors get 403 and the officer gets one scope.
- `routes.test.ts`: no edit. The new route is guarded and officer-only by default.

**Web: pages and pure logic.**
- `lib/website-access.test.ts`: remove `'page.tsx'` from NOT_CHECKED. The walk then checks that `app/page.tsx` and `app/archive/page.tsx` call `officerOnly()` before any fetch.
- `lib/case-split.test.ts`:
  - Open and closed are split. `archivedCases` sorts by `closed_at` descending, then Sl. descending.
  - A row is never on both lists.
  - The union is the input.
- `lib/dashboard-chart.test.ts`:
  - `stageSlices`: fold order and colour index fixed; zero slices dropped from drawing but kept for colour; the folded slice carries its parts.
  - `shares`: largest remainder sums to 100.
  - `arcPath`: full ring when there is one slice; label threshold at 28°.
  - `niceTicks(0..57)`: whole steps, at most 5 ticks, top at least 4.
  - `monthLabel`: year on the first bar and on every January; "so far" on the current month.
- `lib/chart-tips.test.ts`: arrow-key index wraps or clamps; the text is built from the `data-` attributes (no HTML); the live-region text is the tooltip text, set on keyboard moves only and cleared on Escape and blur.
- `lib/ticker-words.test.ts`: `lastRanWords` gives "today" for the same IST day, "yesterday" for one day back, and the date for two or more; a run at 22:30 IST two days ago, read at 00:30 IST (26 hours, still healthy), gives the date, not "yesterday".
- `lib/case-table.test.ts`: CaseTable without `archive` renders today's columns exactly; with `archive`, the "Why closed" column and the closure-reason words.
- `lib/nav.test.ts`:
  - Item order and hrefs.
  - `activeHref` for `/`, `/cases`, `/cases/abc`, `/cases/abc/compose`, `/intake?status=filed`, `/rti/new`, `/archive` and `/today`.
  - `isBarePath` true for `/signin`, `/cases/x/history` and `/cases/x/history/copies/y`; false for `/cases/x` and `/cases/history-something`.
  - `sectionTitle`.
- `lib/app-frame.test.ts`: a `.ts` file with `React.createElement`, because web vitest includes only `*.test.ts`. Mock `next/navigation` (`usePathname`, `useRouter`) and use `renderToStaticMarkup`.
  - Framed for `/` with identity: the skip link first, `<nav aria-label="Main">`, the seven links in order, `aria-current="page"` only on the right one, no `h1` in the frame, the name shown, the email fallback when the name is empty, and "Log out" present.
  - Bare for `/signin`, a history path, and `identity === null`: the output is exactly `<div class="app"><div class="app-main">…children…</div></div>` with no `aside` and no `ui`.
- **Existing:** `history-view.test.ts` (golden markup, history.css shape), `respondent-contact-request.test.ts` and `labels.test.ts` must pass unchanged.

### 5.2 Repository checks after every step

`pnpm -w typecheck`, `pnpm -w test` (read the counts), `node scripts/check-vocabulary.mjs`, `node packages/db/scripts/check-migrations.mjs` (no migration is expected).

### 5.3 Seeing pages without signing in

Nobody signs in as the officer.

1. Write a **temporary** `apps/web/lib/zz-preview.test.ts` that:
   - mocks `next/navigation` (`usePathname` returns the page's path) and `next/link`, if needed, to a plain `<a>`;
   - renders the page's *components* with invented data, using `renderToStaticMarkup`: the AppFrame wrapping the Dashboard body built from a fixture `Dashboard` object, the Archive table, a Cases table, a Follow-ups body and so on;
   - writes `apps/web/public/zz-preview/<page>.html` with `globals.css`, `screens.css` and `dashboard.css` inlined in `<style>`, plus `<script>${nextIndex}${tipLines}${liveText}(${attachChartTips})(document.body)</script>` so hover works.
2. Start the dev server with `preview_start` (add a `.claude/launch.json` entry for `pnpm --filter web dev` if none exists) and open `http://localhost:<port>/zz-preview/<page>.html`.
3. Screenshot at desktop, at 768 px and at 375 px (`resize_window`). Check dark mode with `colorScheme: 'dark'`. Hover a bar, and Tab plus the arrow keys on the donut.
4. Use invented data only: names like "Test Complainant A" and case numbers like "KSDC/2026/0001". Include an empty dashboard and a crowded one (all five slices, a 12-month run with a tall month, eight attention rows and "and 5 more").
5. **Delete** `zz-preview.test.ts` and `public/zz-preview/` before committing. `git status` must show neither.

As built (step 3), in the build sessions that may not start servers or drive the browser pane: the officer's own dev server on port 3000 serves `public/zz-preview/`, and headless Chrome takes the screenshots (`--headless=new --hide-scrollbars --window-size=W,H --screenshot=…`, through PowerShell `Start-Process -Wait`). Headless flags do not switch `prefers-color-scheme`, so the dark preview is a second file with the contents of every `@media (prefers-color-scheme: dark)` block appended, unwrapped, after all styles. Headless Chrome also lays a page out at least 500 px wide whatever `--window-size` says, so a 375 px preview is taken through a wrapper page that holds the page in a 375×812 `<iframe>` (screenshot at 500×812); viewport and container queries then see 375 px.

### 5.4 Print regression

The printed copies must be identical. This builds on the method in the project memory: headless Chrome PDF plus a pdf.js page, and never open a `.pdf` URL in the pane.

1. **Baseline**, before any CSS change, from `git stash` or a worktree at the starting commit. A temporary vitest file renders `HistoryView` for four fixtures (office copy with complaint and letters printed in full, committee copy, an issued copy with the copies page's markup, and a refusal banner page), each wrapped as `<main class="shell shell-wide history">`. It inlines `globals.css`, `screens.css` and `history.css`, adds the Google Fonts and Noto Sans Kannada links, and writes HTML into the scratchpad.
2. Print each with `chrome.exe --headless=new --no-pdf-header-footer --virtual-time-budget=8000 --user-data-dir=<scratch>\chrome-profile --print-to-pdf=<scratch>\base-<n>.pdf` (PowerShell `Start-Process -Wait`).
3. **After each CSS step**, render the same fixtures from the working tree, **wrapped exactly as the new root layout wraps them** (`<div class="app"><div class="app-main">…`), and print to `after-<n>.pdf`.
4. A throwaway `apps/web/public/zz-preview/pdf-compare.html` loads pdf.js 3.11.174 from cdnjs, renders both PDFs page by page to canvases at 2×, and compares the pixel data. The PDFs are copied into `public/zz-preview/` for the dev server to serve. The page writes "identical: N pages" or the first differing page and pixel count. Read it with `get_page_text`. Delete it afterwards.
5. Accept only "identical", except for the refusal fixture: its banner is frozen too (4.1 rule 3), so it should also be identical.

As built (step 3):
- The baseline CSS came from `git show 7029638:<path>` into a scratch folder (not `git stash` or a worktree, which would disturb other sessions' work in the tree). The fixtures are rendered once to body markup, because the history files are protected; a small script inlines whichever CSS is being tested. The kit (baseline PDFs, fixtures, scripts and a README saying how to run it) is kept outside the repository, in the build session's scratchpad `print-baseline/` folder.
- The fixtures carry the screen furniture the real pages have (crumbs, the copy controls, the issue form, the issued copy's facts and Print button), since print must hide all of it: (1) office copy with complaint and letters in full, 7 pages, with Kannada; (2) committee copy with a question, 3 pages; (3) issued copy from the golden `frozen-committee.json`, 2 pages; (4) the "Not printed" refusal, 1 page.
- Each after-run is printed twice: as is, and with every dark block forced on. Both must be identical to the light baseline (history.css's print block forces light).
- The verdict is read with headless Chrome `--dump-dom --virtual-time-budget`. pdf.js must then render with `intent: 'print'` (display intent continues by `requestAnimationFrame`, which headless virtual time never runs, so the page stalls part-way), with the worker loaded on the page and `disableFontFace: true`.
- The check was shown to be sensitive: adding `letter-spacing: 0.01em` to the printed section titles made fixtures 1-3 differ by 11,000-15,000 pixels on page 1.
- Base and after PDF bytes (dates aside) differ only in tagged-PDF structure IDs, because the wrapper adds two elements; the drawing is identical.

---

## 6. Build steps

Each step is for one builder, ends green on its own, and is committed separately. Step 2 depends on step 1: its route imports `dashboard` from `@ksdc/core`, and web consumes core's built `dist`, so typecheck cannot pass until step 1 has added the export and rebuilt core. Step 4 can run in parallel with steps 1-2. The rest follow in order.

1. **Core: dashboard numbers.**
   - Add `packages/core/src/modules/dashboard/dashboard.ts` (3.6) and its exports. Build core.
   - Add `dashboard.db.test.ts` (5.1, all ten cases).
   - *Done when* core tests pass with the new file's count shown.
2. **API: GET /v1/dashboard.**
   - Add `app/v1/dashboard/route.ts`, the `Dashboard` type and `fetchDashboard()` in `lib/api.ts`, and `dashboard-route.test.ts`.
   - Add `'dashboard:GET'` to MUST_BE_OFFICER_ONLY.
   - *Done when* the web tests pass, including officer-only (403 for committee and auditor).
3. **Tokens, base and the print baseline.**
   - Take the baseline PDFs (5.4 step 1) *first*.
   - Then replace the token values (2.2, 2.3), add the new tokens, the font stack, the focus ring, `color-scheme`, the `.ui` typography and element rules, and add `ui` to the sign-in and notice `<main>`.
   - *Done when* the PDF comparison is identical and the sign-in preview (5.3) looks right in light and dark.
   - As built: also the sign-in submit's fill (4.1 rule 8), and the element rules under `:where(.ui)` (4.1 rule 4).
4. **Navigation logic, Log out and the Archive.**
   - Add `app/archive/page.tsx`, `case-split.ts` with its test, and `cases/case-table.tsx` (with the `archive` prop) and its test. The Cases page shows Open only, with the Archive sentence and the "No open cases" empty state. A closed case's crumbs lead to the Archive. The Archive comes first in this step so that `/archive` is a real typed route before anything links to it.
   - Add `lib/nav.ts` with its test (including `/archive`, no cast).
   - Add `icons.tsx`, and refactor `sign-out.tsx` into `useSignOut`, `SignOutButton` and `LogOutButton` with the new words.
   - *Done when* the tests pass (`website-access.test.ts` walks the new archive page), the Archive and Cases previews look right, and the notice page preview shows "Log out".
   - As built: also `lib/sign-out.test.ts` (the words on both buttons). The running dev server regenerated `.next/types` when `app/archive/page.tsx` appeared, so `/archive` type-checked with no cast. Previews rendered the real `ArchivePage` and `CasesPage` with `officerOnly`, `fetchCases` and `PendingLink` mocked; the closed, cancelled and open case-page crumbs were rendered from the real `CasePage` and read as markup. Links inside `.empty` show the browser's default link colour until step 5 puts `.ui` on the framed wrapper.
5. **The frame.**
   - Add `frame-identity.ts` (with `unstable_rethrow`), `app-frame.tsx`, `sidebar.tsx` (skip link, the wide aside with `<nav aria-label="Main">`, the narrow top bar and the `<dialog>` sheet), the frame CSS (including the `app` container on `.app-framed .app-main`) and the frame print block; wire them into `app/layout.tsx`.
   - Add `app-frame.test.ts`.
   - Leave the sign-in redirect at `/today` for now (it moves to `/` in step 6, once the Dashboard exists).
   - *Done when* the tests pass, the preview shows the sidebar on a framed page and none on a history-path render, the 375 px preview opens and closes the sheet, and the PDF comparison (wrapped as in 5.4 step 3) is identical.
   - As built:
     - `lib/app-frame.test.ts` also tests `frameIdentity`: the officer's name; the email when the name is empty; `null` for a committee member, an auditor, a 401 and an API failure; and a real `redirect()` thrown underneath passing through. `nav.test.ts` gains the `initials` cases.
     - The previews come from the real `AppFrame` around the real Cases page, with mocked data. They were taken at 1440, 768 and 375 px, in light and dark, with a long name (cut off with "…"), the email fallback, and the skip link focused.
     - The open sheet cannot be reached by a static render, because it opens on a click. Its open content (the close button and `SidebarContent`, as `Sidebar` renders it) went into the dialog, and the preview page called `showModal()` itself. A probe page then hit-tested it: the modal is open and focus is on "Close menu"; a point beside the sheet hits the dialog, so it closes; a point in the sheet's empty area hits `.app-drawer-body`, so it stays open; the page behind is unreachable.
     - Headless Chrome's virtual time does not advance CSS animations, so the probe ran with the slide-in turned off. With the slide-in left on, the sheet is still off screen at the start of its animation when the probe runs.
     - A history path (`/cases/x/history` and `/cases/x/history/copies/y`) rendered with an identity gave exactly the bare two divs. The issued-copy fixture inside them looks as before.
     - The PDF comparison was ALL IDENTICAL in light and with dark forced on.
     - `next build` was not run: 5.2 does not ask for it, and it would rewrite the `.next` folder the officer's running dev server is using. `pnpm --filter @ksdc/web typecheck` covers the types.
6. **Dashboard page and redirect.**
   - `app/page.tsx` becomes the Dashboard (1.2). Add the dashboard components, `dashboard.css` (every selector under `.dash`), `dashboard-chart.ts`, `chart-tips.ts` and `ticker-words.ts` with their tests.
   - Remove `'page.tsx'` from NOT_CHECKED.
   - Change the sign-in redirect to `/`.
   - *Done when* all tests pass, and empty and crowded dashboard previews look right in light, dark, 768 px and 375 px (tiles two by two, every other month label, labels at full size), with hover, keyboard and the live region checked.
   - As built:
     - Files: `app/page.tsx` (gate, fetch, render; two separate try/catch blocks, each calling `unstable_rethrow` first), `app/dashboard.css` (195 selectors, every one starting with `.dash`, checked by script), `app/components/dashboard/` (`stat-tile.tsx`, `needs-attention.tsx`, `stage-donut.tsx` with `StageTable`, `month-bars.tsx` with `MonthTable`, `chart-figure.tsx`), `lib/dashboard-chart.ts`, `lib/chart-tips.ts`, `lib/ticker-words.ts`, each with its test, plus `lib/dashboard-page.test.ts`, which renders the real page with `officerOnly` and `fetchDashboard` mocked: busy, empty, stale ticker, never-run ticker, numbers failed (framed, no Log out), session failed (`dash ui`, with Log out) and a 401 (redirect to `/signin`).
     - **Chart columns are equal halves, not 5fr / 7fr.** At 1440 px the content is about 1130 px; 5fr gave the donut's card about 425 px inside, under the 480 px legend threshold, so the legend dropped under the ring and that card stood about a third taller than the bars' card. With two equal columns the legend sits beside the ring and the two cards are level. The legend is capped at 400 px so a count stays near its name on a wide card.
     - **Slice tooltips point at the middle of the slice's outer edge**, and open below that point for a slice whose middle is in the lower half (`donutArcs` returns `tip: { x, y, below }`; the mark carries `data-tip-below`). Anchored to a slice's bounding box, as first built, the keyboard tooltip for a bottom slice sat over the centre total and a neighbour's count. So each slice is a `<g class="slice-mark">` (the mark, with the `data-tip-*` attributes) holding the painted path and a zero-size anchor `rect`.
     - **Hover is flagged by the script, not by CSS `:hover`:** `chart-tips.ts` sets `data-hover` on the mark under the pointer (and `data-active` on the keyboard's), and the 85% lightening keys off that. Touch gets the same, and the fake-DOM test can check it.
     - **Arrow keys stop at the ends** (no wrap); Home and End jump to the first and last mark. The first Right/Down goes to the first mark, the first Left/Up to the last.
     - **Narrow month labels:** every other label is hidden counting back from the current month; the first month, every January and the current month always show, and a label next to one of those is hidden so two never touch. One refinement: when the second bar is a January, the first bar's label is not forced, because two year lines side by side do not fit a phone's band.
     - `lastRanWords` returns the phrase after "last ran": "at 07:02 today", "at 22:30 yesterday", "at 22:30 on 1 December" (24-hour IST, by hand: India has no daylight saving), adding the year when the run was in another year. The Dashboard prints "Reminders last ran {words}."; Follow-ups switches to it in step 7.
     - `stageSlices` folds any stage it does not know (one added later) into the last slice, so the donut's total is always every open case.
     - A chart with nothing to plot shows its empty words and **no Chart | Table switch** (a table of zeros says no more).
     - "Try again" on the error card is a plain `<a href="/">`, a full load, so the layout reads the session again too. When the gate failed (no frame), the card's `<main>` is `dash ui`, so the element defaults still apply.
     - Headings: "Needs you", "Needs attention" and "At a glance" are `h2` (the section labels styled at 13 px); the chart titles are `h3`, under "At a glance".
     - The overdue tile shows the alert icon beside its label when it is above zero; "N past the due date" and the overdue pills carry it too.
     - The narrow padding (16 px) is set by `@container app (max-width: 599px)`, the page being unable to query its own container, with an `@media` twin for the unframed error page.
     - The stale and demo banners reuse the existing `banner` classes, so they keep today's look until step 7 restyles banners.
     - Checked: the dataviz validator again passes both ramps (`--ordinal`, light on `#ffffff`, dark on `#1c1c1e`) and both bar colours; the result was read against `references/anti-patterns.md` (one axis, colour follows the stage, solid hairline grid, selective bar labels, the 28 degree in-slice rule, proportional tile figures, table views, texture opt-in). Previews (crowded, empty, table view, both error cards) at 1440, 768 and 375 px in light and dark, a hovered bar, a hovered folded slice (its parts listed), and keyboard focus on each chart; the live regions read by `--dump-dom` ("6 cases, 26%, Under scrutiny"; "3 cases, January 2026"; empty after hover only). The print hatch was seen by forcing the print block on screen. PDF comparison, with `dashboard.css` added to the CSS: ALL IDENTICAL, light and dark forced.
7. **Restyle A: globals.css components and Follow-ups.**
   - Restyle banners (via `.ui`), summary tiles, groups and rows, chips, empty and error states, sign-in, spinner and link-button (4.2 item 3).
   - Make the Follow-ups page changes and fixes (1.4, 3.9), including the `late-count` class and `lastRanWords`.
   - *Done when* the tests pass, Follow-ups and sign-in previews look right, and the PDF comparison is identical.
   - As built:
     - **globals.css components**, each rewritten in place keeping its selector: the masthead (34 px title, the council line 13 px grey, `.date` 15 px), the summary tiles, groups and rows, the `.age` chip, `.statutory`, `.empty`, `.error`, `.section-label`, sign-in, the spinner (a faint track with the turning arc), `.page-loading` (centred), `.link-button`, `.form-error` (shape only), `.form-note` and `.whoami`. `.nav-progress` is unchanged.
     - **Banners:** the frozen base rules are untouched; the new look is `.ui .banner…`. The icon needs no markup: `.ui .banner .tag::before` is a 16 px mask in the lead word's colour, chosen per banner through a `--banner-icon` property (a tick for `banner-ok`, an exclamation for `banner-bad` and `banner-demo`, an "i" otherwise, which `banner-void` gets until step 8). The sentence (`.tag + span`) sits beside the lead word and drops under it on a narrow card. Under forced colours the card gets a `CanvasText` outline and the icon is drawn in `CanvasText`.
     - **Summary tiles:** one row of as many tiles as there are (`grid-auto-flow: column`), so Follow-ups' five and the mail assistant's four both fill the row; under 640 px of `app` container, two to a row, and an odd last tile takes the whole row. Values are 28 px semibold with proportional figures, as on the Dashboard. As built (review fixes): the label comes first and the value under it, as on the Dashboard's tiles (the markup puts `.k` before `.v`).
     - **Follow-ups colours its counts only above zero** (`v v-overdue` only when `overdue > 0`, and the same for due today and needs a decision): a red 0 would say a party is overdue when none is. The snoozed tile's " · N late" is `.late-count` (red, 14 px, 600) and has no inline style.
     - **Group heads** are the card's 17 px title in the group's own colour (blue, red, amber) or ink for every neutral group, the waiting-on groups now named in the neutral rule (3.9 item 8). Rows have inset hairlines, a 13 px meta line with the case or RTI number as an accent link, and the chip in the soft tint (neutral groups use `--neutral-chip-*`).
     - **The Follow-ups section of screens.css was restyled in this step, not step 8**, because the plan's 1.4 asks for the row's controls as 44 px targets and this step's previews show them: `.row-actions` buttons and `.row-decide` look 32 px with a clear `::after` to 44 px (rule 9); the confirm step's field and submit are 44 px, the field with `--field` and `--field-border` (rule 10, was `screens.css:824`) and the submit with `--accent-fill` / `--on-accent` (rule 8, was `screens.css:835`); and the `.row` breakpoint became `@container app (max-width: 760px)` (rule 11, was `screens.css:843`). Under that width the age chip aligns with the title's first line. Step 8 leaves these as they are.
     - **`.statutory` became neutral here** (3.9 item 7 finishes in this step); 2.5's other neutral, amber and ink remaps stay in step 8. `.form-error` changed only its radius and padding: it stays red until step 8 (Q5). `screens.css` repeats `.form-note` and wins over globals.css; sign-in sets its own (`.signin-form .form-note`), and step 8 rewrites the screens.css copy. The notice page's "Log-out did not go through." is ink, weight 600 (2.5, the log-out alert).
     - **Follow-ups page:** the title is "Follow-ups" and the date beside it is the Dashboard's `longDate` ("Thursday, 3 December 2026"; it was "Thu, 3 Dec 2026"), as a `<p class="date">`. The council line went with the masthead links and the Sign out: the sidebar carries the council's name. The healthy ticker banner reads "Last ran {lastRanWords}." ("Last ran at 22:30 on 1 December."). A ticker that is not stale but has never run (not expected) now shows the never-run warning instead of a time made from `null`. Both catches call `unstable_rethrow` first. The error card reads "Follow-ups could not be loaded", with the Dashboard's text, "Try again" (`<a href="/today">`) and "Dashboard"; its bare form is `shell ui` with Log out.
     - **Sign-in:** the masthead is centred over a 440 px shell (a 400 px card), `padding-top: max(48px, 10vh)`; fields are 44 px with 17 px text (under 16 px a phone zooms in on focus); "Use a different address" is centred at 15 px. The notice page uses the same card.
     - **`.link-button`** is an accent text button with no underline until hover, `inline-flex`, 32 px tall with the 44 px `::after`; `.link-button.inline` keeps the line's height.
     - Tests: `lib/today-page.test.ts` (10), rendering the real page with `officerOnly` and `fetchToday` mocked: title, date and no masthead links or Log out; the reminder words for today, yesterday and the date; the stale and never-run banners; counts coloured only above zero, `late-count` without inline style and one `statutory`; chips, controls and the waiting-on groups; no "By who you are chasing" when empty; the empty sentence; both error cards; a 401 to sign-in.
     - Previews (from the real `AppFrame` and Follow-ups page with invented data; deleted): crowded, empty (never-run ticker), the snooze step open (its markup inserted, since state cannot be reached statically), both error cards, sign-in with password, with a code (both steps, with an error) and the notice page, at 1440, 768 and 375 px, light and dark. PDF comparison with `dashboard.css` in the CSS: ALL IDENTICAL, light and dark forced.
8. **Restyle B: screens.css, crumbs and the red-only-overdue remaps.**
   - Restyle every screens.css section (4.2 item 4), turn its viewport breakpoints into `app` container queries (4.1 rule 11), fix the width calc (4.1 rule 7), give fields the `--field-border` (rule 10), and add `verbatim` to the nine verbatim spans with the `.ui .mono:not(.verbatim)` rule (1.4).
   - Remove the "Today /" crumbs (1.4).
   - Make the class remaps: register Provenance → `banner-demo`, "48 hours" → `chip-urgent`, `tabs` on the two second crumb rows.
   - Make the neutral, amber and ink remaps of 2.5.
   - *Done when* the tests pass (especially `respondent-contact-request`), previews of the case, compose, intake, message, assistant, register, RTI list, new RTI and RTI pages look right in light, dark and 375 px, and the PDF comparison is identical.
   - As built, **first half** (the case page, the composer, Cases, the Archive):
     - **screens.css sections done**, each rewritten in place keeping its selectors: the file's header comment; Breadcrumbs; Case header (now "Page header", shared by every list and detail page); Two-column case layout; Panels (with `.muted`, the frozen `.mono`, the new `.ui .mono:not(.verbatim)` and `.wrap`); Lists and pairs; Chips (all of it, including `chip-unconfirmed` to amber and a `.chip-urgent` rule ready for the second half's markup change); Inner tables; Timeline; Actions and forms; Composer; the block after Register (form button alignment, `.respondent-form`, `.contact-form`); inside the RTI section, the case page's parts only: `.rti-asked`, the letters and papers tables, `.letter-toggle`, `.rti-letter`, `.rti-hint` and `.rti-error` (shared with the RTI pages), plus the field fill, border and radius of `.rti-form`'s fields; inside The mail assistant, only `.month-picker input`'s fill, border and radius; and the Cancelled section apart from the register's cancelled rows and `.chip-cancelled`. Because the header, panels, chips, tables, buttons and forms are shared, the intake, message, assistant, register and RTI pages already wear them.
     - **Left for the second half:** the Register section; the RTI section's own rules (`rti-clock`, `rti-warn`, `rti-ground`, `rti-defects` to amber, `rti-clean`, `rti-days`, `rti-step`, `rti-form`'s sizes and labels); the register's cancelled rows and `.chip-cancelled`; The mail assistant section (the suggestion boxes, `.assistant-*`, the dotted `.assistant-ask` rule, `.month-picker`'s sizes, and `.intake-head-actions`' viewport query); the "Today /" crumbs on intake, message, assistant, register, RTI, RTI and new RTI pages; the class remaps (register Provenance, "48 hours" markup, `tabs`); and `.button-strong` on the register's Export button, which 1.4 calls secondary but which is still the filled primary.
     - **Header.** The title is 34 px; under crumbs (`.crumbs + .case-head h1`, a deeper page) it is 28 px, so no class was added. The case page's header is a grid only when it holds `.case-status` (`:has()`): its title `div` is `display: contents`, so the number and "Case history" share the first row, the summary the second and the four facts the third; below 600 px of `app` the button moves under the summary.
     - **Cards.** `.panel` is the inset card; `.panel-head` is the 17 px title on the card, not a grey bar. A table that is a whole card (Cases, the Archive) lines its outer columns up with the title (20 px). `.panel-consequential` has an accent ring and an 8 px accent dot before its title (6 px read as a speck beside 17 px type). `.panel-quiet` is a hairline `--rule` outline on the grey page, no dashes. In a card header `.button-link` is 32 px with a clear `::after` to 44 px (rule 9); elsewhere it is 44 px.
     - **2.5 remaps done here:** `chip-hold` and `chip-ex_parte` neutral (ex parte outlined in `--ink-2`), `chip-unconfirmed` amber; `.action-grave` and the cancel-case submit are ink words with an `--ink-2` border on the field fill; `.form-error` (globals.css), `.rti-error`, `.form-note.warn` and `.meta.warn` are ink, weight 600, led by the alert icon, drawn as a CSS mask under `.ui` only (a history page's screen-only `.form-error` gets no icon); `.form-error` and `.rti-error` sit on `--surface-sunk`, the two warn lines on nothing, being lines in a list.
     - `.meta` is 13 px `--ink-2` (it was 11.5 px `--ink-3`), so the register mark beside a respondent's phone (`.muted`, `--ink-3`) stays distinct; "Copy on file" (`a.meta`) is an accent link. The papers table's size column does not wrap. `label.checkbox` is a flex row on its own (it relied on its parent form's rule, so the composer's attachment list ran the box into its words).
     - Tests: `lib/case-pages.test.ts` (13), rendering the real case, composer, Cases and Archive pages with the fetches mocked: the crumbs (Cases, Archive for closed, Cases for cancelled, the composer's, none on Cases and the Archive, no `/today` anywhere), the two neutral banners and the green Closed one, the verbatim and body-font spans, the twelve verbatim spans by file, the `.mono` rules, the container queries and no `100vw`, the letters' scroll-box container, every bordered field rule on `--field-border`, and no `--seal` on the remapped classes.
     - Previews (from the real `AppFrame` and pages with invented data; deleted): the case open (on hold, from the book, register marks, a letter opened), the same with Edit contact details and Close the case open with errors, closed, cancelled, the composer with its draft, Cases, the Archive and the empty Archive, at 1440, 768 and 375 px, light and dark; the history fixtures on screen (their crumbs and controls take the new look). PDF comparison with `dashboard.css` in the CSS: ALL IDENTICAL, light and dark forced.
   - As built, **second half** (Inward mail, a message, the mail assistant, the register, RTI, a new RTI, an RTI file):
     - **screens.css sections done**, each rewritten in place keeping its selectors: the Register section (the scroll box as one card; the header row sentence case, 13 px, on the card's white, held at the top; 44 px rows with hairlines; hover in `--fill-hover`); the RTI section's own rules (`rti-clock`, `penalty`, `rti-warn` and `.grave`, `rti-ground`, `rti-defects` to amber, `rti-clean`, `rti-days`, `rti-step`, `rti-form`'s sizes, labels, `.two` and `.check`); `.chip-cancelled` (neutral chip tokens, outlined); the whole mail assistant section (the suggestion box, `.suggest-why`, `.suggest-actions`, `.suggest-note` in amber, `.assistant-*` with a solid hairline for `.assistant-ask`, `.month-picker` with a 44 px field, `.intake-head-actions`' container query). After this, screens.css has no `text-transform`, no dotted or dashed rule, no coloured side bar, no `rem` or odd pixel sizes, and `--f-mono` only on `.mono`; globals.css keeps only the frozen print set (`body`, the base banners) and deliberate sign-in values (the 17 px fields, the code box).
     - **The segmented control** (`.crumbs.tabs`, after the crumbs): a grey track (`--fill-pressed`), segments 32 px to look at with a clear `::after` to 44 px, the one on screen (`.here`) raised on `--field`, the slashes between them hidden. The same links and addresses as before.
     - **Crumbs:** "Today /" is gone from every page that had it. Inward mail, the register and RTI have no crumb bar (Inward mail keeps its segmented control); a message and the mail assistant start at "Inward mail"; a new RTI and an RTI file start at "RTI".
     - **Class remaps** (markup): as listed in 3.2, plus the four in its as-built line.
     - **2.5 remaps done here:** `rti-defects` amber; `chip-urgent` on "48 hours"; the register's Provenance amber and The book neutral; `.chip-cancelled` neutral; `.suggest-note` amber; `rti-warn.grave` only where a period has run out (two non-lateness uses lose `grave`, 1.4). Red is now on exactly four rules in screens.css: `.rti-clock.is-late`, `.rti-clock .penalty`, `.rti-warn.grave`, `.rti-days.late`.
     - **Buttons that had none:** the RTI forms, "Put it back in the tray" and the council copy's choices use plain `<button>`s with no class, which still drew as the browser's own. `.action-row > button:not([class])` and `.action-buttons > button[type='button']:not([class])` now get the bordered 44 px look, and a submit in an `.action-row` is the filled one. `button.link-like` ("Change the decision", "Add a ground", "Cancel") is a text button, 32 px with the 44 px `::after`; `a.link-like` has no underline until hover.
     - **Small shared fixes** in sections the first half restyled, found on these pages: a form that is the whole of its card's body has no rule above it (`.panel-body > .action-form:first-child`); `.action-form > div > label` sits above a full-width field; hints and warnings in an `.action-form` add no margin of their own; `.action-row` centres its items with an 8/16 px gap; a number cell (`.inner-table td.num`) never wraps; the whole-card table rule above (it also changes Cases and the Archive on a phone, where each column had been crushed to a word a line).
     - Tests: `lib/mail-rti-pages.test.ts` (11), rendering the real pages with the fetches mocked (the RTI officers panel, an async server component, stood in for): the crumbs and segmented controls on all seven pages and no `/today` anywhere; Provenance amber, The book neutral, Export secondary; "48 hours" `chip-urgent`, "3d over" still `late`, the late Deadlines banner still red, "Log an application" primary; `grave` on a deemed refusal's warning but not on life-or-liberty or an unconfirmed sender; the attachment cell's `wrap`; and in screens.css no viewport query, the segmented control's rules, red on exactly the four rules above, and no uppercase, dotted rules, side bars or monospace beyond `.mono`.
     - Previews (from the real `AppFrame` and pages with invented data; deleted): Inward mail (three cards: a pending suggestion, a failed reading with an unconfirmed sender, a council copy with a low-confidence note) and its empty Filed tab; a message with the unconfirmed warning and the Open a case panel, and one set aside; the mail assistant on and off; the register with a reconstructed and a cancelled row; RTI with the officers missing (form open) and recorded; a new RTI; an RTI file late (deemed refusal, penalty, a ground, the draft's defects inserted), soon (fee awaited, the decision form, the clean-letter note inserted) and replied; at 1440, 768 and 375 px, light and dark; and Cases and the Archive again at 375 px for the table rule. PDF comparison with `dashboard.css` in the CSS: ALL IDENTICAL, light and dark forced, run again after prettier.
9. **History screen polish and final check.**
   - Add the `@media screen` block for `.history` controls and refusal banners in screens.css.
   - Run the full `pnpm -w test` and typecheck, the vocabulary and migrations checks, and the final PDF comparison of all four fixtures.
   - Delete every `zz-preview` file. Confirm `git status` is clean apart from the intended files.
   - As built:
     - **The history block** is as 1.4 says (its as-built line). It sits at the end of `screens.css`, inside `@media screen`, with a nested `(forced-colors: active)` outline for its cards and banner. `lib/mail-rti-pages.test.ts`'s "no viewport breakpoint" check now accepts `screen` as well as `(forced-colors: active)`, because this block is not a breakpoint.
     - `lib/history-screen.test.ts` (7 tests) checks:
       - screens.css has one `@media screen` block and no `@media print`;
       - every selector in the block starts with `main.history`, and `.history` appears nowhere else in the file;
       - the card, the sentence-case labels, the 44 px bordered fields and the filled Print;
       - `--f-ui` on the controls and in `:root`;
       - the refusal is in ink, and the block has no `--seal`;
       - the caution and the issued box have no side bars;
       - the framed `.shell` rule (below), and the frozen `.shell` rule unchanged.
     - **The consistency sweep** looked at all sixteen pages at 1440 px light and 375 px dark, side by side. It found three things, fixed here:
       1. **Every framed page now starts at the Dashboard's left edge.** The `.shell` pages (Cases, the Archive, Inward mail, RTI, Follow-ups, the composer, the mail assistant, a new RTI) centred their 940 px column. At 1440 px their title sat about 114 px to the right of the Dashboard's and the case page's, so it jumped sideways from page to page. A frame rule in globals.css fixes this: `.app-framed .shell { margin-left: max(0px, (100cqi - var(--content-max)) / 2); margin-right: auto; padding: 32px 32px 80px; }`, with 24/16/64 px padding under 600 px of `app`. Each page's left edge is now where the Dashboard's 1200 px column starts, with the Dashboard's padding, and the narrow pages keep their reading width. The frozen `.shell` rule itself is unchanged. The history pages and the unframed error pages are never `.app-framed`.
       2. **A number's chips now sit under it in a list.** In the Cases, Archive and RTI tables, a case or RTI number followed by "on hold", "from the book" or "48 hours" made its column as wide as both side by side. The Archive's dates and reasons then broke onto two lines ("30 Nov / 2026"). `.inner-table td > .case-link:has(+ .chip)` is now a block, and the chip under it lines up with the number. The Archive's Closed date also gets a new utility class, `nowrap` (`cases/case-table.tsx`; `lib/case-table.test.ts` is updated).
       3. **On a phone, the first column of a table inside a card's body keeps 9em** (`.panel-body > .table-scroll > .inner-table td:first-child`, under 600 px of `app`). The mail assistant's counts had squeezed "Add to a case" to one word a line. The rule also helps the letters, papers and attachments tables.
       Nothing else looked dated: no framed page has uppercase labels, dotted rules, side bars, or mono outside verbatim text. The history copy itself keeps its paper look, by design.
     - The step's preview generator is a plain node script, kept in the build session's scratchpad (`print-baseline/zz-preview-history.mjs.txt`). It wraps the four print fixtures with the CSS inlined, in light and with dark forced on. It also writes one with the issue form open, showing a copy just issued, the caution, a replacement and an error. The other fifteen pages came from the earlier steps' generators, run again unchanged.
     - Checked:
       - typecheck: 12/12;
       - web: 31 files, 645 tests (638 before, plus 7);
       - core: 960 passed, 1 skipped, and the 1 known date-dependent failure in `assistant.service.test.ts`;
       - contracts, config and db pass; vocabulary and migrations pass;
       - PDF comparison with `dashboard.css` in the CSS: ALL IDENTICAL (7, 3, 2 and 1 pages), in light and with dark forced on.

10. **Review fixes** (after step 9; a review of every page at 1440, 768 and 375 px).
   - As built:
     - **Lists on a phone** (Cases, the Archive, RTI Open and Answered): stacked rows under 600 px of `app` instead of a table scrolling sideways, which had put Due, Days and Closed two or three screen-widths to the right (4.1 rule 11 has the layout). `lib/case-table.test.ts` now expects the cell classes and `data-label`; `lib/case-pages.test.ts` and `lib/mail-rti-pages.test.ts` hold the rule and the RTI cells.
     - **Inward mail:** the header actions line up at their left from 899 px of `app` down (4.1 rule 11); the segmented control's `<nav>` is named "Which mail" and the tray on screen has `aria-current="page"` (1.4); the email's snippet and the notes under it (`.row .t .action-why`) are weight 400, not the title's 500 (Follow-ups keeps `.row .t` at 500).
     - **44 px targets** (4.1 rule 9): the tray card's "Why it thinks so" and "It read 1 attachment" summaries are 32 px (`padding: 7px 0`) with the 6 px `::after`; the notice page's inline Log out keeps the line's 18 px and gets a `-13px -6px` `::after` (`.whoami .link-button.inline::after`).
     - **The register:** the Case No. cell is not cut (1.4), so the cancelled chip shows.
     - **The case page:** the four facts are a grid (1.4).
     - **Tiles:** Follow-ups' and the mail assistant's tiles put the label first (1.4; step 7's tile note).
     - **Charts:** 85% headroom in `niceTicks`, the bar value's surface pad, the legend's share column in px, and empty charts that fill their cards (1.2 F).
     - Previews (from the earlier steps' generators, run again unchanged; deleted): Cases, the Archive and RTI at 375 px in light and dark, and Cases at 768 px (still a table); Inward mail at 768, 1024, 1100 and 1440 px; the register, the case page, Follow-ups, the mail assistant and the empty Dashboard at 1440 px; the case page and Follow-ups at 375 px; the crowded Dashboard at 1440 px (light and dark) and 375 px (light, and dark for the legend).
     - Checked: typecheck 12/12; web 31 files, 661 tests (645 before, plus 16); core 960 passed, 1 skipped, and the 1 known date-dependent failure in `assistant.service.test.ts`; contracts 58, config 36, db 43; vocabulary and migrations pass; PDF comparison with `dashboard.css` in the CSS: ALL IDENTICAL, light and dark forced. (One dark run first reported 16 differing pixels on page 1 of the office copy; a second compare of the same PDFs, and a fresh print of both, were identical, so it was the compare page's rasterising, not the CSS.)

---

## 7. Questions for the officer

Defaults are built unless the officer says otherwise.

- **Q1. The pie's last slice.** The pie uses shades of one blue so the stages read in order. The chart guidelines we follow allow five tested shades, so "Ready for the committee", "Awaiting GDCRI" and "Order to dispatch" share one slice, "Committee and after". The legend and the table still list them separately. Is that acceptable? Two alternatives:
  - (a) **Six slices**, giving "Ready for the committee" its own slice, using six custom shades that pass the same automatic colour checks but are outside the guidelines' tested set. ("Awaiting GDCRI" cannot happen yet, so six slices covers every stage in use.)
  - (b) A pie of *who each case is waiting on* (On my desk, the complainant, a dentist, GDCRI): at most four slices, but less detail.
- **Q2. "Cases received each month".** Should ethics notices (which the Council opens itself) count, or complaints only? Should old cases entered from the paper book count in the months they were originally received? They would raise past months. Default: everything not cancelled, by its received date.
- **Q3. "Closed this year".** Financial year from 1 April (default, the register's own year) or calendar year from 1 January?
- **Q4. The "Demo data" banner.** It is hard-coded on Follow-ups and will also appear on the dashboard. Is the data still a demonstration, or should the banner go?
- **Q5. Red for errors and for Close/Cancel buttons.** Your rule is "red means a party is overdue, nothing else", so failed-action messages and the Close or Cancel case buttons become dark grey with an alert icon. Apple's own convention uses red for these. Which do you want?
- **Q6. Found in the code: closed cases can keep follow-ups.** Closing a case does not retire its live follow-ups (`CLOSE` has no `supersedes` list, and the queue does not filter closed cases: `queue.service.ts:144`, `followup.service.ts:158-177`). So a closed case's reminder can still show on Follow-ups and on the dashboard's Needs attention list. Fixing it (filter `c.state <> 'closed'` in the queue, or retire the follow-ups on close) changes Follow-ups too, so it is not part of this plan. Should it be fixed as a separate change? **Answered and fixed (2026-12-03):** the officer asked for it to be fixed. Closing a case now stops every reminder on it, the nightly job stops any that older closures left, and Follow-ups, the Dashboard and the morning email leave closed cases out.
- **Q7. An RTI transferred out** stays "pending", and can turn "past the due date", until a reply is despatched or it is closed. That is how the RTI page counts it today, and the dashboard copies it. Should a transfer stop the clock on both pages?
  - **Answered in code (2026-12-19, with the sidebar badges):** yes for lateness. The RTI clock (`rtiClock`) and the application's own page already counted a transfer as answered, so the RTI list, the Dashboard's RTI tiles and the sidebar's RTI badge now never call a transferred application past its due date or due soon. It still counts as open until it is closed, and its `rti_reply_due` reminder stays on Follow-ups until the letter telling the applicant of the transfer is recorded as sent.
- **Q8. Log out.** The button says "Log out" everywhere (it said "Sign out"). If the server refuses the log-out request, the page still goes to the sign-in screen without saying so, as today. Should that case show "Log-out did not go through." instead?
