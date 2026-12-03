# Case history and summary of events - plan

Status: agreed with the officer on 2026-11-17. Steps 1-4 are to be built now; steps 5 and 6 come later. Step 1 built 2026-11-17 (`f6a5a1f`). Step 2 built 2026-11-17 (uncommitted; print preview still to check): migration `0023_document_page_count.sql`, `case-history-print.ts` (the logged generation), the page under `apps/web/app/cases/[id]/history/`, and the one-off page count `pnpm --filter @ksdc/core documents:count-pages` (dry run unless `--confirm`; not yet run against any real database). Step 3 built 2026-11-17 (uncommitted; migration not yet applied to Supabase): migration `0024_case_state_history_date_source.sql` (`case_state_history.date_source`, no default, and `recorded_at`), "When did this happen?" / "How do you know?" on every step and on "I have sent this" (`apps/web/lib/letter-sent.ts`), the optional note on the decision, a resume and a reply, and a step dated before the case was received refused by the lifecycle engine (and by `markSent` for every letter on a case, since most letters move no step). Migration `0024` also adds `correspondence.sent_date_source`, so a letter that moves no step (an acknowledgement, a summons) prints its own † or ‡. The case page's form builds its request in `apps/web/lib/case-event-request.ts` and refuses a note over 1,000 characters out loud, with a count under the box, rather than cutting it with `maxlength`. Step 4 built 2026-11-17 (uncommitted; migration not yet applied to Supabase): migration `0025_case_history_copy.sql` (`packages/db/src/schema/reports.ts`), `CaseHistoryCopyService` (`packages/core/src/modules/cases/case-history-copy.service.ts`; issuing writes `EXPORT_ISSUED`, reopening `EXPORT_REOPENED`), the routes `GET`/`POST /v1/cases/[id]/history/copies` and `GET /v1/history-copies/[id]` (body read by `apps/web/lib/history-copy-request.ts`), "Issue a numbered copy" on the Case history page (`issue-copy.tsx`), the copy's page `apps/web/app/cases/[id]/history/copies/[copyId]/page.tsx`, and "Issued copies" on the case page; review fixes the same day (the intact check against the chain, the frozen issuer, the audit lock, the tick for an office copy outside, replacement rules, a not-intact copy not drawn); a second review's fixes the same day (replacements keep the purpose, the recipient and the appendices of the copy they replace, and a former member's copy can be replaced; every field the copy prints is checked against the chain; an issue from the page is refused if the case has changed since the page was drawn; "Confidential to the Council" on every issued copy's footer; a golden reprint test). Written 2026-10-12, revised 2026-11-17 against the code at `07d9cc0`.

This is an early slice of the Phase 3 "printable case file" (`docs/v1-scope.md:30`, `docs/00-build-plan.md:680`), which Phase 3 will extend (cover, index, audit head hash, letterhead PDF) rather than rebuild.

---

## PART 1 – For the officer

**What you will get.** Every case gets a **Case history** button. One page tells the story of the case, from the complaint's arrival to today, to read, print or save as PDF. Every date comes from the register; nothing is typed again. Dates from the paper register are marked †, dates you estimated ‡.

Two versions:
- **Office copy:** everything, including phone numbers, reminders and your notes.
- **Committee copy:** names only; no phone numbers, emails, addresses, reminders, letters or your remarks; papers by kind and date; an optional first line you type ("The committee is asked: …"); "Confidential to the Council – for members of the committee" on every page. A confidential informant is never named.

```
KARNATAKA STATE DENTAL COUNCIL · Case history · Office copy
KSDC/COMP/2026-27/0042 · Sl. No. 42 · Patient complaint
[Cancelled / On hold / From the book – when they apply]
SUMMARY OF EVENTS   5-8 plain sentences, by fixed rules
WHO IS INVOLVED     each party; where each dentist stands
NOTICES             date, how sent, proof of service, reply
WHAT THE DENTIST SAYS · EXPERT OPINION   papers, with page counts
WHAT HAPPENED       date by date; "· 4 months ·" where nothing happened
LETTERS · EMAILS · REMINDERS · RTI       (office copy only)
PAPERS ON FILE
NOTES               what † and ‡ mean; the physical register remains the legal record
```

**How you will use it.** Inside the Council only.
- Before a sitting, issue one numbered committee copy for each member, with their name on it. The dentist's explanation and the expert report are listed, not reproduced, so you still photocopy or attach those.
- When a case closes, save a PDF for the file.
- Anything that leaves the office goes out as a **numbered copy**: the register records who it went to and why, and keeps it frozen so it can be reprinted exactly (as long as the layout of the copy is unchanged; a new layout keeps the old one for copies already issued). RTI and court copies wait for a later tool that can leave items out with reasons.

**What you decided (17 November 2026).** You accepted every recommendation:
1. The first version has both the **office copy and the committee copy**.
2. You **print from the browser** (Print, or "Save as PDF"). No separate PDF service for now.
3. Committee members signed in to the website see **no case pages**; they keep the phone app. This is already done: since 16 October the website turns away everyone but you.
4. **Numbered, frozen copies** are built before anything leaves the office.
5. Committee copies are **one numbered copy per member, with their name** on it.
6. When you record a step, the form asks **"When did this happen?"** (today unless you change it) and how you know the date.
7. The complaint and the letters can be printed in full **on the office copy only**, by ticking a box that starts unticked. Never on the committee copy.
8. **No AI.** The summary is written by fixed rules in the software.

**What is built now** (steps 1-4):
- **Step 1.** One complete history of each case, and the case page's Chronology made from it, so the screen and the printout always agree.
- **Step 2.** The Case history page itself: office and committee copies, page counts for the papers, the Print button.
- **Step 3.** Honest dates: "When did this happen?" and "How do you know?" on every step you record, and a box for the committee's decision wording.
- **Step 4.** Numbered copies: issued to a named person for a stated purpose, frozen, one per committee member.

**What comes later:**
- **Step 5.** Correcting a paper's kind (for example, marking an emailed paper as the dentist's explanation), and attaching proof of service to a notice.
- **Step 6.** Logging a phone call and adding a note to a case.
- **Phase 3.** The full printable case file: letterhead PDF, cover and index, and a bundle with the scanned papers themselves.

**What it will not show yet.** It shows only what has been entered:
- Phone calls appear only where you noted one on a reminder (until step 6).
- Proof of service is never attached to a notice (until step 5).
- Papers that came by email are all shown as "type not confirmed" (until step 5).
- Steps recorded before step 3 carry the day you pressed the button, and the "Record the decision" step kept none of the committee's wording. The notes on every copy say so.

**Cost.** None. No AI is used.

**Time.** About 7-10 working days for steps 1-4. The first printable history comes after steps 1 and 2, in about 4½-6½ days.

---

## PART 2 – Build plan

All paths are relative to `C:/Users/counc/Projects/complaints-management`. Every citation was re-checked against the code at `07d9cc0` on 2026-11-17 (read only).

**Already done, not part of this work** (commit `07d9cc0`, ADR `docs/adr/0003-the-website-is-the-officers.md`). This was step 0 of the first draft:
- A paper's **Open** link opens the file: `documentOpenHref` adds `?open=1` (`apps/web/lib/document-link.ts:9-11`), and the download route answers with a 302 (`apps/web/app/v1/documents/[id]/download/route.ts:27-38`).
- **Issue a notice** asks for the date and how it was sent, with no default mode (`apps/web/app/cases/[id]/case-actions.tsx:54-60,200-243`).
- The events route checks its body with Zod (`caseEventBody`, `apps/web/lib/case-event.ts:37-87`). It refuses future dates (`:48-58`, `:68-77`), unknown events, `LOG_INTAKE` and system events (`:99-113`), and extra keys (strict objects at `:83,86`), `serviceProofDocumentId` among them (the comment at `:79-81`). It reads a typed notice date (`:121`) as the "I have sent this" route does (`timestampOfTypedDate`, `apps/web/lib/typed-date.ts:36-38`; `apps/web/app/v1/letters/[id]/sent/route.ts:21`).
- `EVENT_LABEL` has `LOG_INTAKE` and `ALL_RESPONDENTS_RESOLVED` (`apps/web/lib/labels.ts:131-132`), and a test checks that every event has words (`apps/web/lib/labels.test.ts:30-37`).
- **The website is the officer's.** `withAuth` and `withAuthNoTransaction` refuse every role but `officer` unless a route opts in with `{ roles }` (`apps/web/lib/route.ts:104,114-116,132-152,180-199`). `apps/web/lib/routes.test.ts:58-71,152-178` lists the only two routes that opt in, and `apps/web/lib/officer-only.test.ts` calls every route as each role. Every page calls `officerOnly()` (`apps/web/app/components/officer-only.tsx`, `apps/web/lib/website-access.ts:29-53`) before it fetches anything, which `apps/web/lib/website-access.test.ts:108-121` enforces with a walk over every page. **New history routes are officer-only by default; each new page must still call `officerOnly()` first.**

### 2.0 Conflicts between drafts, resolved

| Question | What the drafts said | Decision | Why |
|---|---|---|---|
| Name | "Case report" (officer-first, committee-and-ai) or "Case history" (record-integrity) | Page: **Case history**. Its first section: **Summary of events** | "Report" can read as a finding. The section name is the officer's own phrase. |
| Committee output | A copy of the same page (officer-first, record-integrity), or a separate `case_sheet` table plus a sitting pack (committee-and-ai) | A committee copy of the same page. The question is typed on the page and stored only inside an issued copy. **No `case_sheet` table.** The sitting pack waits for Phase 4 sittings | The design puts the required question on `agenda_item` (`docs/mobile-views-design.md:8`). A second store would have to be migrated later. |
| Who may open it | Officer only (officer-first, record-integrity), or officer and auditor (committee-and-ai) | Officer only. The website-wide gate already does this (ADR-0003); the history routes must not be added to `routes.test.ts`'s opt-in list | The office copy carries contact details. Auditor access to a list of issued copies (no contents) would be a new ADR-0003 decision, later. |
| What is logged | Every generation (officer-first, committee-and-ai), or only issuing and reopening (record-integrity) | Every generation writes `EXPORT_GENERATED`, and its sequence number is printed as the reference. Issuing and reopening are logged as well. Details go in `p_after` | Gives every printout a link to the chain. Details in `p_metadata` would not be hashed (`0001_rls_and_audit.sql:167-176` vs `:190`). |
| Frozen copies | Yes (record-integrity), finalised sheets (committee-and-ai), none (officer-first) | Yes, step 4. Nothing leaves the office before it | Anything that leaves must record its recipient and purpose and be reproducible. RTI and court copies also need the Export Builder's include/exclude with reasons (`docs/00-build-plan.md:466`), so they wait for it. |
| When to fix event dates | Step 1 (committee-and-ai), step 3 (record-integrity), step 5 (officer-first) | Step 3. Until then, and for entries made before it, a standing note prints on every copy | The report is useful at once, and the fix is a day's work. |
| Merge in SQL or TypeScript | `UNION ALL` (data investigation), or TypeScript (all drafts) | TypeScript, as a pure function | Testable without a database; a case has dozens of rows. |
| Duplicate history rows | Fold them into the milestone (record-integrity) or drop them (committee-and-ai) | Fold. The merged line keeps the milestone's `date_source` and takes the history row's actor and reason | No information is lost, and the date mark is inherited. |
| Times of day | Date only (officer-first), times on office copy (record-integrity), none on committee copy (committee-and-ai) | **Date only, everywhere.** The office copy adds "(entered <date>)" when an entry was made a day or more late | Many stored times are artificial: 06:00Z for a typed date (`apps/web/lib/typed-date.ts:30-38`, used by `apps/web/app/v1/letters/[id]/sent/route.ts:21` and `apps/web/lib/case-event.ts:121`). |
| Letters on the committee copy | Listed without text (officer-first), or none (record-integrity, committee-and-ai) | None | Correspondence is withheld from members (`packages/db/migrations/0010_mobile_read_grants.sql:31-33`). |
| Reasons on the committee copy | Optional tick box (record-integrity), or shown (committee-and-ai) | The committee copy carries only text from tables 0010 already grants members: the current hold reason from `case_file.hold_reason`, the ex parte and drop reasons from `case_respondent`, and milestone notes from `case_milestone`. Nothing is taken from `case_state_history`, which 0010 withholds as "an audit trail, not a brief" (`0010_mobile_read_grants.sql:36,99`): a hold that has been lifted prints its dates only ("On hold from … to …"), and cancel and restore lines are office-only. Reminder notes are never shown | The design shows the hold band and the ex parte and drop reasons (`docs/mobile-views-design.md:132,140`); taking them from the granted tables keeps the copy inside what 0010 decided members may read. |
| Complaint text | Appendix on both copies (officer-first), committee tick box (record-integrity), none (committee-and-ai) | Office copy only, behind a tick box that is off by default (decision 7). The committee copy uses the officer's summary | `withoutContacts` strips only email addresses and runs of 10 or more digits (`packages/core/src/modules/assistant/text-rules.ts:123-127`), not postal addresses. |
| Paper titles | Kind and date when the title is the filename (committee-and-ai), or "type not confirmed" (record-integrity) | Both rules | Mail-filed papers take the filename as their title and are all classed `complaint_material` (`packages/core/src/modules/mail/mail-intake.service.ts:2343-2345`). |
| Withdrawn (misfiled) papers | Shown as a count on the committee copy (officer-first, record-integrity) | Office copy: count and reason. Committee copy: nothing | "No case sheet, bundle or export reads" them (`packages/core/src/modules/documents/documents.service.ts:218-221`). |
| Committee copy of a cancelled case | Allowed (officer-first), or refused (record-integrity, committee-and-ai) | Refused | It "was never before the committee" (`apps/mobile/src/lib/cases.ts:104-107`). |
| Page numbers | `@page` margin boxes (officer-first), or a fixed footer plus an end line (record-integrity) | Try `@page` margin boxes, but do not rely on them: print the case number in the body, and end with "End of copy – N sections" | Checked in print preview. |
| A consistent snapshot while issuing | Compare audit sequence before and after (record-integrity) | Lock the case row, as `apply()` does (`packages/core/src/modules/cases/case-lifecycle.service.ts:136-141`) | There is one operator. |
| AI | Not now (all three) | Not now (decision 8). Two later options are recorded (§2.5) | See §2.5. |

### 2.1 Report contents and data sources

| # | Section | Source | Office copy | Committee copy |
|---|---|---|---|---|
| 0 | Header and bands | `case_file` (`packages/db/src/schema/cases.ts:100-205`), read as at `apps/web/app/v1/cases/[id]/route.ts:15-19`. Council `name` and `address_lines` from `council` (`packages/db/src/schema/platform.ts:31-32`). `packages/core/src/modules/register/register.service.ts:68-71` is the pattern for name and `physical_register_retired_at` (`platform.ts:58`) only; it reads no address, so the new query adds `address_lines`. Bands follow `apps/web/app/cases/[id]/page.tsx:128-178` | Kind in words, financial year, intake source, referring authority, its reference and due date. `closure_note` only while `closed_at` is set, because reopening leaves it stale (`case-lifecycle.service.ts:276-284`). The officer's `remarks` (`cases.ts:155`) as "Office remarks" | Same, without the authority's due date. **Never `remarks`**: the officer's private reading is kept from members as prejudicial (`docs/mobile-views-design.md:166`) |
| 1 | Summary of events | Built in code from sections 3-4 (templates in §2.1.3). Each sentence carries references to the entries it came from | yes, plus a sentence on the current position and the next reminder | yes |
| 2 | Who is involved | The parties query at `route.ts:28-31`, plus `party.address_lines` (`cases.ts:83`), `party.is_confidential` (`:91`) and `case_party.note` (`:223`). Roles from `PARTY_ROLES` (`packages/contracts/src/enums.ts:98-106`). Nothing in `packages/core` writes `is_confidential`, informants, witnesses or legal representatives yet; they are handled now so they print correctly when something does | Name, role, mobile, email, address. A confidential informant is named under "CONFIDENTIAL" | Name and role for every party, including witnesses and legal representatives. Patient age and sex only when the patient is not the complainant (`docs/mobile-views-design.md:138`). Contacts absent, not masked (`:166`). A confidential informant prints as **"Informant (confidential)"** (`docs/00-build-plan.md:350`), never by name |
| 3 | Respondents and notices | The respondents query at `route.ts:32-44`, plus `created_at`, `first_reply_at`, `ex_parte_reason` and `dropped_reason` (`cases.ts:258-268`). A respondent is a dentist or an establishment (`packages/core/src/modules/cases/respondent.service.ts:213-215`); an establishment prints as "{name} (establishment)" with no registration number. Clinic from `case_party.note` when the dentist is not in the register (`respondent.service.ts:339-346`). The notice ladder from `respondent_notice` (`cases.ts:281-306`). A position sentence adapted from `respondentPosition` (`apps/mobile/src/lib/cases.ts:211-228`). The threshold from `noticesBeforeExParte` (`packages/config/src/ksdc.seed.ts:256`) | yes | yes (`docs/mobile-views-design.md:142-148`) |
| 3a | What the dentist says · Expert opinion | `document` rows of class `respondent_explanation` or `expert_report`, status `stored` (`packages/db/src/schema/correspondence.ts:162-192`), with the new `document_version.page_count` (step 2; table at `correspondence.ts:194-222`). A paper is not linked to a respondent, so the list is per case | One line per paper: kind, title unless it is the filename, date added, "N pages". "No dentist's explanation on file." in grey when there is none (`docs/mobile-views-design.md:150-152`). Last line: "Also N papers received by email whose type is not confirmed" (§2.1.2), not counting papers that came with a copy of a Council letter | same |
| 4 | What happened, date by date | The event list in §2.1.1 | all branches | branches marked C |
| 5 | Letters | `correspondence` with `sent_at` set, plus inbound rows (`correspondence.ts:78-159`). **Drafts are never shown**: they are rewritten in place (`packages/core/src/modules/correspondence/correspondence.service.ts:223-254`). A copy of a sent letter that reached the intake mailbox is part of that letter's line, found by the case page's join (the LATERAL at `route.ts:58-64`) **plus `m.status = 'filed'`** (B5); a copy returned to Inward mail prints on the same line as B7 says. It is never an email received | Kind, to/from, date, dispatch number and date, and "copy on file, emailed <date>" when there is one. Letter texts behind a tick box (appendix B) | no |
| 6 | Papers on file | `DocumentsService.listForCase` (`documents.service.ts:267-307`), changed to return `created_at` (selected at `:283`, dropped at `:291-306`), `misfiled_reason` and `page_count`, and to filter on `council_id` (it has none today, `:287`). A paper's provenance comes from **the attachment that created it only**: the earliest `mail_attachment` row (by `created_at`) whose `document_id` is the paper and whose `skipped_reason` does not start with `DUPLICATE_REASON_PREFIX`. `pointAtCaseDuplicates` (`mail-intake.service.ts:2378-2405`) points a copy's attachment at a paper already on the case (the complainant's bill, an upload, an explanation), and one paper can have several attachment rows, so a plain join would relabel existing papers as "with the copy" and hide them from members. A paper on a cancelled case whose attachment was moved on by `restageFromCancelledCase` (`:2431-2478`, it sets `document_id` to NULL and re-files on the new case) has no attachment row left. It prints as "added to the file", without "by email", and the cancelled-case note says that mail later filed on another case took its link with it (the audit trail keeps the old link; the history does not read audit values) | Title, kind, date added, pages, "kept as received – not summarised" for `NEVER_SUMMARISE` classes (`enums.ts:298-302`), original held or returned. A paper from a copy prints "With the copy of {letter kind}" instead of "type not confirmed". Withdrawn papers: count and reason only | Kind, date, pages. The title only when it is not the filename, with or without its extension, ignoring case (`isFilenameTitle`): the upload form suggests the filename without its extension as the title (`apps/web/app/cases/[id]/document-upload.tsx:42`). Never the filename. Titles, kinds and provenance words are scrubbed of a confidential party's name, as the timeline is: whatever its capitals or spacing, and with or without a leading Sri/Smt/Shri/Dr/Mr/Mrs/Ms when two words or more remain (`confidentialScrub`). A surname, a first name or initials on their own are not caught. Withdrawn papers not shown. Papers that came with a copy of a Council letter not shown (letters are withheld from members) |
| 7 | Reminders | All `follow_up` rows (`packages/db/src/schema/followups.ts:26-113`) through a new `allForCase`. Today only live rows are read (`packages/core/src/modules/followups/followup.service.ts:594-606`). Rules in §2.1.2 "Reminders and long cases" | yes. Notes such as "Done – phoned him" print word for word | no |
| 8 | RTI applications | `RtiService.forCase` (`packages/core/src/modules/rti/rti.service.ts:1164-1180`) selects only number, received, due, state and note (`:1173-1174`). Extended with `decided_on` (`packages/db/src/schema/rti.ts:124`), `reply_despatched_on` (`:131`) and the s.11 third-party notice dates (`:113-118`), and given the `council_id` filter it lacks (`:1176`) | Number and dates only, never the applicant or the third party. The state in the website's words (`RTI_STATE_WORDS` in `case-words.ts`, which `labels.ts` re-exports as `RTI_STATE_LABEL`) | no |
| 9 | Notes on this copy | Wording reused from `register.service.ts:90-126` | † and ‡ legend. "Unmarked dates are as recorded in this system: for a notice or letter, the day the officer gave as the day it went out; for an email, the date it bears; for anything else, the day it was entered" (true of every entry until step 3, and afterwards of entries made before it), and, office copy only, "Where an entry was made on a later day, that day is shown beside it" (the committee copy prints no "(entered …)"). "Telephone calls appear only where noted on a reminder" (until step 6). "Dates of papers and of naming a respondent are the day they were entered". Cancellation note. Physical-register status. What this copy leaves out | same, plus "The dentist's explanation and the expert report are not reproduced here" |
| F | Footer, every page | A `position: fixed` footer, which Chromium repeats on every printed page | "Office working copy – for use inside the Council, not an issued copy · printed on … by … · R-<seq>" | "Confidential to the Council – for members of the committee · case number · R-<seq>". On a per-member issued copy (step 4), the member's name and copy number. Every other issued copy, committee or office, starts "Confidential to the Council · " and then says why it was issued ("Issued copy - for the Council's own file", "Issued by the Council to the person named - not to be passed on") |
| A | Appendix A: complaint as received | The complaint as the case page picks it: the first row of `MailIntakeService.mailForCase` (`packages/core/src/modules/mail/mail-intake.service.ts:1928-1946`, called at `route.ts:72`) that is not a copy of a Council letter (`page.tsx:75-78`), shown in full the way `Complaint` shows it (`page.tsx:494-521`) | tick box, off by default. Ticked on a case with no complaint email (it came by post or by hand, or is the Council's own notice), the appendix still prints, with "No complaint email is filed on this case, so there is no text to print here." | never |
| B | Appendix B: letter texts | `correspondence.body` of sent and received letters | tick box, off by default. Ticked on a case with no letter, it prints "No letter text is stored for this case." | never |

#### 2.1.1 The event list

| Branch | Source | Date | Copy |
|---|---|---|---|
| B1 Milestones | `case_milestone` (`cases.ts:312-341`), joined to the respondent's name through `case_respondent_id`. That column is written (`case-lifecycle.service.ts:205`) but not selected today (`route.ts:45-47`). `recorded_at`/`recorded_by` (`cases.ts:337-338`) give the office-only "(entered …)". Wording for all 16 milestones, `decision_recorded` included | `occurred_at`, with its `date_source` mark | both |
| B2 State changes | `case_state_history` (`cases.ts:343-363`), **every row**. Today the page drops rows without a reason (`page.tsx:545`). A row is folded into B1 when its transition writes milestones (`packages/contracts/src/case-lifecycle.ts:68-69`) at the same `occurred_at`. Lines that stand alone: `PUT_ON_HOLD`; `RESUME` ("Hold lifted after N days"); `ALL_RESPONDENTS_RESOLVED` ("Every respondent replied or was dealt with – ready for the committee"; "respondent", never "dentist", so an establishment reads correctly; the case page's `EVENT_LABEL` takes the same words), written at `case-lifecycle.service.ts:454-464`; `CANCEL_OPENED_IN_ERROR` and `RESTORE_CANCELLED_CASE` (`:80-81`). `DROP_RESPONDENT` prints through B3. `LOG_INTAKE` folds into "received" | Folded lines carry the milestone's mark. **Standalone lines carry no mark until step 3**: `DROP_RESPONDENT`, `ALL_RESPONDENTS_RESOLVED`, `PUT_ON_HOLD` and `RESUME` write no milestone (`case-lifecycle.ts:166-186,236-254`), so there is nothing to borrow. Step 3's `case_state_history.date_source` gives them their own; rows written before it stay unmarked | holds: C |
| B3 Respondent named or dropped | `case_respondent.created_at` (`cases.ts:268`) is the day the row was **entered**, printed as "Named on the system on …". Left out when an earlier entry already names that respondent, and left out of this section entirely on an `is_backfilled` case (`cases.ts:165`), where it would print today's date after the † notices; the respondent stays in sections 2-3. `dropped_at` and `dropped_reason` (`:265-266`) replace the `DROP_RESPONDENT` history line, because only they name the respondent | named: entry date; dropped: `dropped_at` | C |
| B4 Notice detail | `respondent_notice`, merged into the "notice sent" line it is paired with by respondent and instant (§2.1.2): number, how sent, dispatch number, "proof of service: none recorded in this system". A notice whose letter is `ethics_explanation` prints "Explanation sought from {name}" | `sent_at` | C |
| B5 Letters sent | `correspondence` where `direction = 'out'` and `sent_at` is set, with `despatch_no` and `despatch_date` (`correspondence.ts:136-137`) on the line when entered. The acknowledgement letter and ethics cease-and-desist letters appear **only** here, because they move nothing (`correspondence.service.ts:49-56`). **A copy of the letter is part of this line**: "copy on file, emailed <date>", from the `mail_message` whose `correspondence_id` is this letter and whose `status = 'filed'`, the first by `ingested_at`, dated `coalesce(original_date, envelope_date)` (the rule at `route.ts:58-64`). A letter recorded from a copy (`fileCouncilCopy`, `mail-intake.service.ts:1790-1881`) prints the same way, by each of its three paths: `link` (an existing letter, `:1790-1791`); `record_sent`, which reuses the draft when there is one (`:1811-1826`) or writes a new row through `insertCopiedLetter` (`:1828`, defined at `:1994-2026`) and then calls `markSent` (`:1840-1845`), so a notice line and milestone follow; and plain `record` (`:1848-1871`), which sets `sent_at` without `markSent` — no milestone, only the letter line. The copy is never a separate entry | day of `sent_at`, with the `correspondence.sent_date_source` mark (step 3: "How do you know?" on "I have sent this", written by `markSent` for every letter; NULL before `0024` and on the plain `record` path, which print unmarked). A letter folded onto its step's line takes the step's mark | office |
| B6 Email received | `mail_message` (`mail.ts:62,86-87,90,92,94,116`) with `status = 'filed'` whose letter, if any, is **inbound**: joined to its inbound letter through `correspondence_id` so it is listed once. A message whose `correspondence_id` points at a `direction = 'out'` letter is a copy and belongs to B5 (the same test as `mail-intake.service.ts:1937`). A message the officer said is not a copy (`not_council_copy_at`, `mail.ts:107`) files with an inbound letter and so prints here. It shows **both dates**: the email's own date (`original_date`, else `original_date_text` word for word, else `envelope_date`) and the date it was filed (`filed_at`) | day | office |
| B7 Email taken off the case | `mail_message` still pointing at this case but with `status <> 'filed'`. `case_file_id` and `correspondence_id` are kept when mail returns to the tray (`packages/core/src/modules/mail/cancelled-case.ts:22-28,40-46`). A copy of a Council letter returned this way prints on its letter's line as "copy went back to Inward mail", not here. A footnote says that mail later filed on another case no longer appears here | `filed_at` | office |
| B8 Papers added | `document` with its current version. `created_at` is the day it was **added to the file**, printed as such. Left out of this section on an `is_backfilled` case (still listed in section 6). "Came with a copy" is decided by the paper's creating attachment only (row 6) | entry day | C (kind and date), except papers that came with a copy of a Council letter |
| B8a Original returned | `document.physical_returned_at` (`correspondence.ts:184`), set by `recordOriginalReturned` (`documents.service.ts:256-264`) | that day | office |
| B9 Paper withdrawn | `status = 'misfiled_withdrawn'` plus reason. No date is printed, because none is stored (`documents.service.ts:247-251`) | — | office |
| B10 Reminders | `follow_up`, under the rules in §2.1.2 | `opened_on`; `satisfied_at` for done, dismissed or stopped (by a cancellation or a closure); none for escalated, or for superseded rows other than those a closure stopped | office |
| B11 Calls and notes | `contact_event` (`cases.ts:372-393`) and `case_note` (`:396-414`). Nothing writes to them yet (only references: `followup.service.ts:224-232`, the follow-up "done" route). Wired now so that entries appear once step 6 exists | `occurred_at` | office |
| B12 RTI | Received; s.11 third-party notice sent, received by the third party, representation (`rti.ts:113-118`); decided; reply despatched (`:131`) | the stored dates | office |
| Never shown | `mail_suggestion` (the assistant's suggestions and reasoning), `document_access_log`, audit `before`/`after` values, `merge_context`, unsent drafts, storage keys, RTI applicant and third-party details, `mail_message.sender_check` and `not_council_copy_at` (they decide where mail goes, not what happened on the case) | | |

#### 2.1.2 Ordering and the hard cases

**Order.** Entries sort by:
1. council-local day (Asia/Kolkata);
2. within a day, entries with a time before date-only entries (reminders, RTI dates), so a reminder prints after the step that opened it;
3. **when the entry was made**, not when it says it happened. A typed date is stored at 06:00Z (11:30 IST, `typed-date.ts:36-38`), so every "I have sent this", every "Issue a notice" (both default to today) and every backfilled date would otherwise print before a button pressed that afternoon, against the lifecycle's own order (an acknowledgement before the complaint it acknowledges; a notice before "documents complete", which it requires). The entry time is the milestone's `recorded_at`, the transaction's `now()`, shared by everything one `apply()` writes; the cascade row takes the `recorded_at` of the step at its instant; an email its `filed_at`; a paper and a respondent their `created_at`; a standalone sent letter the later of its `created_at` and `sent_at` (no column records when "I have sent this" was pressed). History rows with no milestone hold no entry time and use `occurred_at`, which until step 3 is the moment the button was pressed. The **day** is still the day it happened (review A3). Between entries made at one moment (a script, one transaction), `occurred_at` decides;
4. **rank inside one transaction.** Every row one `apply()` writes carries the same `occurred_at` (`case-lifecycle.service.ts:175,203,266`), and so does the cascade it triggers (`:295` passes it to the insert at `:463`). Milestone `recorded_at` is the transaction's `now()` and does not separate them, and `case_state_history` has no `recorded_at`. So rows sharing a case and an instant are one group, ranked: (a) the human event — its milestones in `MILESTONES` order (`enums.ts:185-204`), folded with its history row and notice detail; (b) system rows (`is_system`, `cases.ts:359`, i.e. `ALL_RESPONDENTS_RESOLVED`); (c) what it did to reminders. Cancel and restore rank as (a); the reminders a cancel stops share its instant (`followup.service.ts:317-318`), as do those a closing step stops (`stopForClosedCase`, stamped with the step's `occurredAt`), and rank as (c). **Only a cancel and a closure share their instant with the reminders they stop.** `closeForRespondent`, `satisfy` and `dismiss` stamp `satisfied_at = new Date()` (`followup.service.ts:201,230,287`), not the event's `occurredAt`, so a reminder closed by a backdated reply (step 3) is dated the day it was entered and prints there, after later steps. Step 3 passes the event's time through to `closeForRespondent` so the two agree; rows written before it keep the entry day. A notice recorded from a copy of a Council letter goes through the same `markSent()` (`mail-intake.service.ts:1840-1845`), so it groups the same way;
5. a natural key within a rank (notice `seq_no`, paper title);
6. the row id, only between rows of the same kind. Ids are random uuids (`defaultRandom()`, `cases.ts:315,346`), so they never decide the order of different kinds.

Every list the database returns unordered is sorted before use (papers and withdrawn papers by `created_at` then id; the complaint appendix's message by its own date, then `envelope_date`, then id; RTI applications by `received_on`, number, id), so the same record gives the same bytes (review A5).

**A history row claims at most one milestone of each kind its rule lists**, because `apply()` writes each once per event (`case-lifecycle.service.ts:203-215`). Typed dates make shared instants common: two notices to two dentists with one "Date it went out" are both at 06:00Z, and a row that took every match would print one line naming both and leave the other row a "Notice sent" that names nobody and carries no mark. Of the same-instant candidates the earliest `recorded_at` goes first, then notice number, respondent and id; a row's other kinds come from the same respondent and transaction where they can. This holds for case-scoped rules too: `ISSUE_RESPONDENT_NOTICE` is scoped to the case (`case-lifecycle.ts:133`) (review A1).

**A notice-sent milestone is paired with its `respondent_notice` by respondent and instant**, since `apply()` writes `occurred_at` and `sent_at` from one `occurredAt`; same-instant notices of one respondent pair in entry order, which is `seq_no` order. Counting (the nth milestone is notice n) is only the fallback: `seq_no` is the order notices were entered in, so a notice typed with an earlier date than one already on file would take the other's number, mode and letter. The printed number stays `seq_no`, the register's own; "the last on" in the summary and the position sentence is the latest day, then `seq_no` (review A2).

The same record therefore always gives the same output, and "ready for the committee" never prints before the reply that caused it.

**Milestones that are written together print as one line:**
- `acknowledged` + `documents_requested` → "Acknowledged; documents asked for from the complainant" (`case-lifecycle.ts:96`)
- `acknowledged` + `documents_complete` → "Acknowledged; documents complete on arrival" (`:109`); on an ethics notice, "Taken up for scrutiny"
- `order_despatched` + `case_closed` → "Order dispatched; case closed" (`:206`)

**Gap markers:** "· N months with nothing recorded ·" wherever the gap is 60 days or more, the rule in `gapMonths` (`apps/mobile/src/lib/cases.ts:246-249`). Gaps are computed from all entries except reminders and system rows, so both copies make the same claim. A gap that overlaps a hold (from `PUT_ON_HOLD`/`RESUME` rows and `case_file.held_since`, `cases.ts:146`) is split, and the held part prints "· on hold N months ·", not as silence. Time while the case was closed is not silence either.

**Date marks:**
- † means "from the physical register"; ‡ means "estimated by the officer" (`enums.ts:213-217`).
- The mobile footnote calls every such date "reconstructed from the paper register" (`apps/mobile/src/app/case/[id]/index.tsx:250`). The web case page does the same: its chip treats every non-`recorded` date as "reconstructed" (`page.tsx:541,564-568`) and the backfill band says so (`:174-175`). The report does not repeat this; step 1 gives the web chip and band the same † / ‡ split, and the phone follows when it imports `case-words.ts`.

**Cancelled cases:**
- Page 1 carries a banner: "CANCELLED – OPENED IN ERROR on … by …: reason" (the case page's banner is `page.tsx:128-151`).
- Every footer says CANCELLED.
- Letters and papers stay listed.
- The note reuses the register's wording (`register.service.ts:105-118`).

**Ethics notices.** They share the complaint lifecycle; only the number prefix differs (`packages/core/src/modules/cases/case-intake.service.ts:52-55`). They leave `intake_received` through `MARK_COMPLETE_ON_ARRIVAL` (`case-lifecycle.ts:103-112`), so without variants they would print the complaint wording.
- The header uses the KSDC/ETH number.
- With no complainant, it prints "Suo motu – no complainant" (`page.tsx:368`).
- A party marked `is_confidential` prints as "Informant (confidential)" on the committee copy, and is named under "CONFIDENTIAL" on the office copy.
- "Taken up for scrutiny" (above); no Papers sentence; "Explanation sought" for `ethics_explanation` notices; closure reason `notice_complied_with` (`enums.ts:72`) prints "Notice complied with; closed".

**Paper kinds:** until step 5, every paper filed from email (found through `mail_attachment.document_id`, written at `mail-intake.service.ts:2347-2350`) is classed `complaint_material` (`:2345`). Its provenance is the attachment that **created** it (§2.1 row 6): duplicates pointed at it by `pointAtCaseDuplicates` (`skipped_reason` starting with `DUPLICATE_REASON_PREFIX`) never change its kind or who sees it. One that came with a complaint or a reply prints as "Received by email – type not confirmed"; one that came with a copy of a Council letter (filed by the copy path, `:1883-1885`) prints as "With the copy of {letter kind}". Tested: a copy whose attachment duplicates a paper already on the case leaves that paper's kind and committee visibility unchanged. A dentist's explanation sent by email therefore does not appear in section 3a until its kind is corrected; section 3a's last line counts these papers so the gap is visible.

**Reminders and long cases.** Escalation chains, `no_next_step` sweeps (`followup.service.ts:545`) and superseded rows multiply `follow_up` rows.
- Each escalation chain (`escalated_from_id`, `followups.ts:72`) collapses into one line: "Reply from Dr X: chased 3 times, 2 Jan – 4 Mar; proposal raised".
- Superseded `no_next_step` rows are hidden.
- Superseded and escalated rows print no end date: those writes set status only (`followup.service.ts:166,201,493,504`). The exception is a reminder stopped because the case was closed: it is `superseded` with `satisfied_at` and `resolution_note` = `CLOSURE_NOTE`, and prints "stopped on {day} because the case was closed". Its `satisfied_at` is the closure's own time when the closing step stopped it, or the time it really stopped when the nightly job (`stopOnClosedCases`) or a `REOPEN` stopped one that an older closure left live.
- A dismissal and a stop caused by cancelling the case are both `cancelled` with `satisfied_at` (`:286-287`, `:317-318`). They are told apart by `resolution_note`, which on a cancellation is the fixed text from `cancellationNote` (`case-lifecycle.service.ts:88-90`).
- Tested with a seeded case of 200+ entries (§2.6 step 1).

#### 2.1.3 Summary of events: fixed templates

Each sentence comes from code and carries `refs` to the entries it was built from. Templates say "respondent" or the name, never "dentist", so an establishment reads correctly.

- **Receipt:** "The complaint was received by {email|post|hand} on {date}{, referred by {authority} (their ref. {ref})}." For an ethics notice: "The Council opened this notice on {date}."
- **Papers** (not for ethics notices):
  - "Documents were asked for on {date} and were complete on {date}."
  - Or "The complaint was complete when it arrived."
  - Or "…; they are not recorded as complete."
- **Each respondent:** "{n} notice(s) were sent to {name}, the last on {date}; proof of service is recorded for {k}." For an ethics notice: "An explanation was sought from {name} on {date}{; {n-1} further notice(s) followed}." Then one of:
  - "{name} replied on {date}."
  - "No reply is logged."
  - "{name} was declared ex parte on {date}: {reason}."
  - "{name} was dropped on {date}: {reason}."
- **Hold:** office copy "On hold from {date} to {date}: {reason}." or "On hold since {date}: {reason}." The committee copy gives the reason only for the current hold (from `case_file.hold_reason`); a lifted hold prints "On hold from {date} to {date}." (§2.0, reasons on the committee copy).
- **Silence:** "Nothing was recorded between {date} and {date} ({n} months)." Only for the longest gap outside holds and closed periods, and only if it is 60 days or more.
- **Closure:** "Closed on {date}: {closure reason in words}." For `notice_complied_with`: "The notice was complied with; closed on {date}."
- **Office copy only:** the current position and the next reminder with its due date.

**Wording rules:**
- Write "no reply logged", never "did not respond" (`docs/00-build-plan.md:268`).
- Write "proof of service: none recorded in this system", never "not served".
- No verdict words.
- Never say what a reply, explanation or report contained.

### 2.2 Data assembly and new files

**New files (steps 1-2):**
```
packages/contracts/src/case-words.ts      past-tense wording for all 16 MILESTONES, every history
                                          event (incl. LOG_INTAKE, ALL_RESPONDENTS_RESOLVED, cancel,
                                          restore), letter kinds, follow-up outcomes, ethics variants;
                                          respondent position sentences; gapMonths; † ‡ marks and
                                          footnotes. Starts as a copy of apps/mobile/src/lib/cases.ts:
                                          183-252, whose map has 15 milestones: decision_recorded is
                                          missing and falls back to a title-cased key (:202).
                                          The web's EVENT_LABEL (apps/web/lib/labels.ts:109-141) is
                                          mostly button wording, present tense; the history's
                                          past-tense words live here instead. Its four past-tense
                                          entries (LOG_INTAKE, ALL_RESPONDENTS_RESOLVED,
                                          CANCEL_OPENED_IN_ERROR, RESTORE_CANCELLED_CASE,
                                          labels.ts:127-140) are matched word for word, and
                                          labels.test.ts's guard (:30-37) stays. Switching the
                                          phone app to import it is a later change.
packages/contracts/src/case-history.ts    Zod: CaseHistory, HistoryEntry, Sentence,
                                          HistoryCopy = 'office'|'committee', HISTORY_FORMAT = 1
packages/core/src/modules/cases/case-history-sources.ts   (built in step 1 as its own file, so
                                                  the pure builder's tests load no queries)
    loadCaseHistorySources(tx, ctx, caseFileId,   ~15 queries in one Promise.all (case, council,
      { bodies?: {complaint, letters} })
                                                  parties, respondents, notices + letter kind,
                                                  milestones, history, letters + their filed copy,
                                                  mail, mail_attachment, documents, follow-ups,
                                                  calls, notes, RTI), explicit council_id filter
                                                  on each (case-list.ts:49). Its own mail query:
                                                  mailForCase (mail-intake.service.ts:1928-1946)
                                                  returns no status, filed_at or
                                                  correspondence_id, and B6/B7 need all three.
                                                  Reads NO email or letter text by default: the
                                                  case page loads the history on every open and
                                                  shows none. `bodies.letters` reads co.body;
                                                  `bodies.complaint` reads one body only, the
                                                  complaint's, in a one-row query. Step 2's print
                                                  route passes the officer's tick boxes through
                                                  (review B4). The paper and copy LATERALs use
                                                  migration 0022's indexes (review B3)
    caseHistoryFor(tx, ctx, caseFileId, opts)     load + build, office history
packages/core/src/modules/cases/case-history.ts
    buildCaseHistory(sources, {timezone,          PURE: fold, rank, order, gaps, marks, summary.
      noticesBeforeExParte})                      No clock: gaps run between entries only, so the
                                                  same record gives the same history (step 4's
                                                  sha256 depends on it)
    forCopy(history, copy, options)               ALLOW-LIST projection: fields named in, not out
packages/core/src/modules/cases/case-history.test.ts      pure tests
packages/core/src/modules/cases/case-history.db.test.ts   seedCouncilAndOfficer (as case-cancel.test.ts:20,60)
apps/web/app/v1/cases/[id]/history/route.ts   GET ?copy=office|committee&complaint=1&letters=1
                                              (withAuth, no roles: officer only by default)
apps/web/app/cases/[id]/history/page.tsx      server page, pattern of compose/page.tsx (officerOnly()
                                              at :18 before any fetch)
apps/web/app/cases/[id]/history/history-view.tsx   shared server component (reused by step 4)
apps/web/app/cases/[id]/history/controls.tsx       client: copy switch, ticks, question box, Print
apps/web/app/cases/[id]/history/history.css        every selector under .history
```

Wording lives in contracts because `labels.ts` must not import `@ksdc/core` (`apps/web/lib/labels.ts:133-138`), and both apps already depend on contracts (`apps/mobile/package.json:7`, `apps/web/package.json:14`).

The history view renders its own letters list. It does not reuse the case page's `LettersTable` (`apps/web/app/cases/[id]/letters-table.tsx`): that is a client component whose letter texts sit in rows `hidden` until clicked (`:113-121`), so they would not print, and its "Copy on file" is a link into Inward mail (`:102-109`).

**Changes to existing files:**

| File | Change | Step |
|---|---|---|
| `documents.service.ts:267-307`, `commit` (`:72`) | Return `createdAt`, `misfiledReason` (1) and `pageCount`; set `page_count` on commit (2). Add the `council_id` filter it lacks (`:287`) | 1, 2 |
| `followup.service.ts` | Add `allForCase` beside `liveForCase` (`:594-606`) | 1 |
| `rti.service.ts:1164-1180` | `forCase` adds `decided_on`, `reply_despatched_on` and the s.11 dates, and the `council_id` filter it lacks (`:1176`) | 1 |
| `packages/core/src/index.ts` | Export the new functions beside `workingCaseList` (`:86`) | 1 |
| `GET /v1/cases/[id]` (`route.ts:8-107`) | Gains `chronology` (office entries). Already officer-only (ADR-0003), so office data is not added to an open route | 1 |
| Case page Chronology (`page.tsx:336-338`, `Chronology` at `:523-575`) | Renders `chronology`; its local merge (`:536-553`) is deleted, so the screen and the printout cannot disagree. Lists every email received, not only the complaint the page shows today (`page.tsx:78,209`), and never a copy of a Council letter (that stays on its line in the Letters table). † / ‡ in place of the "reconstructed" chip (`:541,564-568`) and band wording (`:174-175`) | 1 |
| `apps/web/lib/api.ts` | Add `fetchCaseHistory` beside `fetchCase` (`:430-432`). The name `CaseHistoryEntry` is already taken there for state-history rows (imported at `page.tsx:9`); name the new types after the contracts' `HistoryEntry` | 2 |
| `apps/web/app/cases/[id]/case-actions.tsx` | Event date and "How do you know?" on every event, including the notice (the notice date is already asked, `:54-57,200-214`). Optional text on `RECORD_DECISION`, `RESUME` and reply | 3 |
| `apps/web/lib/case-event.ts` | `occurredAt` already checked (`:48-58`); read a bare date through `timestampOfTypedDate` as the notice date is (`:121`), not `new Date(body.occurredAt)` (`:128-129`), which makes it midnight UTC. For the notice, the form asks only "How do you know?" beside its existing "Date it went out", which stays the event's date; a body that sends both `occurredAt` and a different `notice.sentAt` is refused, because today `occurredAt` wins (`:128-133`) and the milestone and `respondent_notice.sent_at` would then disagree | 3 |
| `apps/web/app/v1/letters/[id]/sent/route.ts`, `markSent` (`correspondence.service.ts:368-382`) | "I have sent this" takes a typed, possibly backdated date (`sent/route.ts:21`) but passes no `dateSource`. Step 3 adds "How do you know?" there and passes it through `markSent` to `apply()` | 3 |
| `case-lifecycle.service.ts` | `dateSource` reaches every history row: `apply()` (`:257-267`), the cascade row from `maybeResolveAllRespondents` (call at `:295`, insert at `:454-464`, which today gets no `dateSource`), and the cancel and restore inserts (`:569-579`, `:637-649`, always `recorded`). `closeForRespondent` gets the event's `occurredAt` for `satisfied_at`. `sweepNoNextStep(tx, ctx, occurredAt)` (`:299`) is called with today, not the event's time: the sweep is council-wide, and a backdated event would otherwise write `no_next_step` rows with a past `opened_on` on other cases | 3 |
| `apps/web/app/cases/[id]/compose/composer.tsx` | No default service mode: today it starts at email (`:71`) and is reset to speed post or email when a draft loads (`:108`) | 3 |

**Step 4 additions (numbered copies):**
- `packages/db/src/schema/reports.ts` and migration `0025_case_history_copy.sql` (number per §2.6). Table `case_history_copy`:

| Column group | Columns |
|---|---|
| Identity | `id`, `council_id`, `case_file_id`, `copy_no` (unique per council) |
| What the copy is | `copy` (office/committee), `purpose` (required: office record, committee, outside), `recipient` (required), `recipient_user_id` (a committee member, for per-member copies: an `app_user` holding a `committee_member` `council_membership`, `packages/db/src/schema/platform.ts:98-118`), `question`, `options jsonb` |
| Content | `snapshot jsonb` (the projected model, with its wording frozen), `content_sha256`, `format_version` |
| Record position | `chain_seq_before` |
| Replacement | `replaces_copy_id`, `replacement_reason` (CHECK: both set or neither) |
| Issue | `issued_at`, `issued_by`, `issued_by_name` (frozen: the office copy's heading prints it, and a later change to the account's name must not change a reprint) |

  A copy for someone outside defaults to committee content; the officer still decides what may go out, and anything needing items withheld goes through the Export Builder. As built: an office copy for `outside` is refused unless the officer ticks "Send the office copy, with phone numbers, addresses and my remarks, to someone outside the Council" (`outsideOfficeCopyConfirmed`, recorded in the `EXPORT_ISSUED` details). A replacement never carries more than the copy it replaces, nor goes to someone else, nor for anything else: a committee copy is replaced only by a committee copy (an office copy by either); an office copy only by one that ticks no appendix the old one did not; a copy only by one for the same purpose; a member's own copy only by a copy to the same member; and a copy to a typed name only by a copy to the same name (compared ignoring case, spacing, full stops and commas, so a corrected "Dr Asha" / "Dr. Asha" goes). A copy for someone else or another purpose is issued as a new copy. A member's own copy can be replaced after their term has ended or their account was closed: the replacement goes to the same account, under the name the old copy was issued to, without the current-member check (which every fresh member copy still gets); the form lists such copies when no member is ticked. The committee copy's heading names no one of the Council's staff, issued or not (section 2.4).
- **Locking down the table:**
  - `GRANT SELECT, INSERT` and an explicit `REVOKE UPDATE, DELETE ON public.case_history_copy FROM app_rw`. The revoke is required: 0001's default privileges grant UPDATE on every new table (`packages/db/migrations/0001_rls_and_audit.sql:38-39`); 0017 revokes DELETE the same way (`0017_mail_suggestion.sql:226-227`).
  - A `BEFORE UPDATE OR DELETE` trigger that raises an error, for the owner too (the pattern of `0001_rls_and_audit.sql:203-215`).
  - Re-run 0017's RLS and audit-trigger loops (`0017_mail_suggestion.sql:166-221`) and `REVOKE ALL … FROM anon, authenticated` (`:232`). Without these, a new table has neither tenant isolation nor an audit trail. 0017 is still the latest migration that adds a table (0018-0021 add columns or an enum value).
  - ASCII only, and expand-only (no down migration exists in this repo): `packages/db/migrations/README.md`, `packages/db/scripts/check-migrations.mjs`.
- **`CaseHistoryCopyService`**, wired at `packages/core/src/services.ts:36-57` and `:143-162`. `issue()` runs in one transaction:
  1. Lock the case row `FOR UPDATE`, then the council's audit lock (`pg_advisory_xact_lock(hashtext('audit:' || council_id))`, as `audit.append` takes it) before the chain head is read. The case lock keeps out respondents, papers, letters and mail filing, which lock the case through `assertCaseLive`; the audit lock keeps out the writers that do not (chiefly the reminders' tick, snooze and dismiss, and anything else that writes case-tagged rows without `assertCaseLive`), which could otherwise land in the copy and be counted as a change since it. Case then audit is the order `keep()` already took them in (the audited `number_sequence` upsert). Mail intake takes them the other way round (its `mail_message` insert takes the audit lock before `assertCaseLive` at `mail-intake.service.ts:712`), so an issue and an intake on the same case can deadlock; Postgres aborts one whole (the copy's number rolls back with it, no gap, or the email waits for the next poll). Follow-up outside step 4: have intake call `assertCaseLive` on the auto-file case before its first audited write, so every writer takes the case lock first.
  1a. Given the page's reference (`drawnAt`, the `EXPORT_GENERATED` seq the page shows as R-<seq>; the form always sends it), refuse unless it is a generation of this case with the same copy and ticks, and unless no change counted as `open()` counts them lies after it: "The case has changed since this page was opened. Reload it and read the copy again before issuing." The form says it issues "the copy shown below", so an entry the officer never read must not go out under those words.
  2. Build the history and project it for the copy.
  3. Compute the canonical JSON and its sha256.
  4. Allocate the number: `allocateSerial(tx, council, 'CASE_HISTORY', fy)` (`packages/core/src/common/serials.ts:17-33`), plus a `number_allocation` row as `rti.service.ts:264-267` writes. Format `KSDC/CH/2026-27/0001`.
  5. Insert the copy row.
  6. Call `audit.append`.

  `issueForMembers()` does the same for each chosen committee member in one transaction: one number per member, the member's name in the footer. The members offered are **current** ones only: a `committee_member` `council_membership` whose `starts_on` is on or before today and whose `ends_on` is NULL or after today (`platform.ts:109-111`), on an `app_user` with `is_active` (`:91`).

  `open()` re-hashes the snapshot and reports `intact` only if it gives the stored `content_sha256` **and** that, and every other field of the row that prints on the copy or decides where it is listed, match what the hash-chained `EXPORT_ISSUED` event recorded: the copy (and the snapshot's own `copy`), purpose, recipient and member, question, issuer's name, `replaces_copy_id` and the reason, the ticked appendices (`options`), `chain_seq_before`, `format_version`, `issued_at` (recorded exactly in the event), and the event's own `case_file_id` (the row alone cannot vouch for itself: whoever can rewrite the snapshot can rewrite its fingerprint too). Opened under its case (`?case=` on the route), a copy of another case is refused before anything is logged. It counts later case-tagged audit events as "changes since", and logs `EXPORT_REOPENED`. The row trigger tags any table with `case_file_id` (`0001_rls_and_audit.sql:262-266`), so the count **excludes**:
  - `EXPORT_*` events and `case_history_copy` rows, or every later print would count as a change;
  - `number_allocation` rows of the `CASE_HISTORY` series (`correspondence.ts:273` has `case_file_id`), or issuing another copy would count. Simpler still: step 4 leaves `case_file_id` NULL on those rows, and the exclusion stays as a guard;
  - for a committee copy, `follow_up` rows (`followups.ts:33`): nightly escalations, snoozes and `no_next_step` sweeps change nothing the committee copy prints. The office copy, which prints reminders, counts them.
- **Routes and page** (all officer-only by default; none goes in `routes.test.ts`'s opt-in list, and `officer-only.test.ts` covers them as it covers every route):
  - `GET` and `POST /v1/cases/[id]/history/copies`
  - `GET /v1/history-copies/[id]` — the segment is named `[id]`, not `[copyId]`: `officer-only.test.ts` passes only `{ id, event }` as params and expects 400 or 418 for the officer (`:140-151`), so a handler reading `params.copyId` would see `undefined`. The handler must reach `tx` (and answer 400 for an id that is not a uuid) rather than answer 404 before it does
  - `'cases/[id]/history:GET'`, `'cases/[id]/history/copies:GET'` and `'history-copies/[id]:GET'` are added to `MUST_BE_OFFICER_ONLY` (`officer-only.test.ts:125-136`), each in the step that adds the route
  - Page `apps/web/app/cases/[id]/history/copies/[copyId]/page.tsx`, calling `officerOnly()` first. What is frozen is the projected data; the furniture around it (section titles, footer, notes, appendix wording, date formatting) is laid out by today's `HistoryView` on every reprint, so a reprint is exact only while the view and `HISTORY_FORMAT` are unchanged. A golden test (`history-view.test.ts`, "a reprint of an issued copy") renders two checked-in frozen copies (`__golden__/`) and compares the markup, so any change to a reprint fails until it is handled deliberately. Raising `HISTORY_FORMAT` must keep a reader and a layout for every format already issued (or freeze the rendered HTML with the copy): an earlier copy is never left unprintable. Until then the page says of a copy of an earlier format that it is kept unchanged and to ask the Registrar for a printed copy. A copy that is not intact is not drawn at all (disabling the Print button is not enough: Ctrl+P prints whatever is on the page, and the warning sits in the controls, which print hides)
  - Issuing does not refresh the Case history page (a refresh would log a generation nobody asked for); the form reads the copies list again instead
  - An "Issued copies" list on the case page
- **Page gate:** `website-access.test.ts` reads only `page.tsx` files. In each, every exported function (the default export and `generateMetadata` alike) that reaches the register must call `const gate = await officerOnly(); if (gate.notice) return …` first. Reaching the register is any `fetchX(` and any call to a module-level helper that makes one (the history page's `load`, shared by its title and its page through React `cache()`, so one open is one logged generation). So the shared `history-view.tsx` fetches nothing itself: each page fetches and passes the data in.

### 2.3 Output and PDF approach

**Now (decision 2):** an HTML page with print styling, printed or saved as PDF from the officer's Chrome or Edge.

**Why:**
- Nothing is deployed (`docs/adr/0002-nextjs-route-handlers-and-supabase.md:217`).
- Gotenberg (`docs/00-build-plan.md:97-101`) needs a second container on hosting that has not been chosen.
- `@react-pdf/renderer` was rejected (`:101`).
- `pdf-lib`'s built-in fonts cannot encode Kannada (`packages/config/src/assistant/eval-set.ts:52-53`).

**`history.css`** (no print rules exist anywhere in `apps/web` today):
- `@page { size: A4; margin: 18mm 16mm }`.
- Hide the progress bar, crumbs and the controls.
- Under `@media print`, `max-height: none; overflow: visible` on every descendant of `.history`. `screens.css` has several caps (`.copy-text` `:588-589`, `.register-scroll` `:634-635`, `.complaint-text` `:953-954`, `.rti-letter` `:1058-1059`), clipping rules (`.panel` `:116`, `.copy-block` `:560`, register cells `:663-664`) and the phone's sideways scroll (`.table-scroll`, `:280-282`), and the view may reuse any of them.
- Force light colours over the dark-mode tokens (`apps/web/app/globals.css:28-47`).
- `break-inside: avoid` on entries and respondent blocks; table header rows repeat.
- Print `tel:` links as plain text.
- The footer (§2.1 row F) is `position: fixed`, so it repeats on every page.

**Page numbers:** try `@page` margin boxes in print preview. Whatever happens, print the case number in the body and end with "End of copy – N sections", and set the page `<title>` to the case or copy number so the browser's own header carries it.

**Kannada:**
- Load Noto Sans Kannada on the history pages only. Today only Public Sans and IBM Plex Mono are loaded (`apps/web/app/layout.tsx:16-21`).
- Inside `.history`, add it as a fallback to both `--f-body` and `--f-mono` (`globals.css:24-25`), so a Kannada name in a mono column does not drop to a system font.
- The Print button awaits `document.fonts.ready` before `window.print()`.

**No letterhead:** a plain heading with the council's name and address. This is an extract of the register, not a letter.

**Linking:** the case header (`page.tsx:92-126`) links to the page with `PendingLink … prefetch={false}`, so a prefetch cannot generate a report or write an audit row. `PendingLink` passes props through (`apps/web/app/components/pending-link.tsx:25-34`).

**Question box:** the committee question box is client-side only on a working copy, so it never reaches a URL or a server log. It is sent only in the POST body when a copy is issued.

**Phone:** a single column at 620px and below is readable, but issuing and printing are desk tasks. The Expo app is unchanged.

**Later (Phase 3/4, once hosting is decided):** Gotenberg renders the same HTML to a stored PDF with letterhead. `pdf-lib`, already in core, appends the verbatim papers for a bundle. Headless Chromium inside the web process is not used, because it widens the process that holds the secrets (`docs/adr/0002-…md:180-183`).

### 2.4 Access, audit and privacy

**Access (already in place, ADR-0003):**
- Every API route is officer-only unless it opts in with `{ roles }`; only `auth/me` and `auth/council` do (`apps/web/lib/routes.test.ts:58-71`). The history routes are born officer-only and must stay off that list.
- Every page calls `officerOnly()` before it fetches (`apps/web/lib/website-access.test.ts:108-121` fails a page that does not). The history pages must do the same, before `fetchCaseHistory`.
- Committee members and auditors read cases in the phone app, under 0010's grants (decision 3). They never see a history page; the officer prints or issues their copies.
- A committee copy of a cancelled case is refused.

**Logging each generation:**
```sql
SELECT audit.append(council, 'EXPORT_GENERATED', 'case_file', case_id, case_id, NULL,
  '{"kind":"case_history","copy":"committee","complaint":false,"letters":false,
    "complaintTicked":false,"lettersTicked":false,"entries":41}'::jsonb, NULL);
```
- `complaint` and `letters` say what the copy actually carries (a complaint text, a letter text); `complaintTicked` and `lettersTicked` what the officer asked for. A ticked complaint on a case with no complaint email is `complaint: false, complaintTicked: true`, so the chain never says the complaint was in a copy that does not contain it.
- `audit.append` returns the sequence number (`0001_rls_and_audit.sql:194`), and the app role may execute it (`:199`).
- The actor is taken from the session, so the event is attributed (`:160-162`). Tests must check that it is not marked `unattributed` (`:190`).
- The page prints "Reference R-<seq>".
- Issuing and reopening a copy write their own events, with `copy_no`, purpose, recipient and sha256 in `p_after`.
- A print cannot be detected by the server, so the log records "generated" and claims nothing about printing.
- Optional, about 15 minutes: have the register CSV export (`apps/web/app/v1/register/export.csv/route.ts:16-27`) write `EXPORT_GENERATED` too.

**Step-up:** not built in this work. It exists only as a stored code purpose (`packages/core/src/modules/auth/auth.service.ts:89-94`), and under Supabase it is an open design question (`docs/adr/0002-…md:126-128`). Record it as a deliberate gap, and add it to both exports together later.

**Never on any copy:** the "never shown" row of §2.1.1, plus the titles of withdrawn papers.

**Office copy only:**
- contacts
- the officer's `remarks`
- a confidential informant's name
- reminders and their notes
- calls and notes
- letters, their texts, dispatch details and their copies on file
- emails
- papers that came with a copy of a Council letter
- RTI
- originals returned
- actor names and "entered on" dates
- the complaint text (behind its tick box, decision 7)

**Distribution:**
- Every copy is for use inside the Council; each footer says so (§2.1 row F). An issued copy that goes outside says "Confidential to the Council" first, then that it was issued to the person named and is not to be passed on.
- A printed committee copy has none of the design's controls: no watermark and no access log (`docs/mobile-views-design.md:162,175`). The "Confidential to the Council – for members of the committee" footer and the per-member numbered copy (step 4, decision 5) are the paper substitutes; watermarking waits for the Phase 3/4 bundle.
- The committee copy does not replace photocopying: members need the dentist's explanation and the expert report word for word (`docs/00-build-plan.md:336`; `0010_mobile_read_grants.sql:31-33`; `docs/mobile-views-design.md:150-152`). Section 3a lists them with page counts; the papers are photocopied or attached until the bundle exists.
- Anything for someone outside goes as an issued copy with recipient and purpose (step 4, decision 4). RTI and court copies wait for the Export Builder (`docs/00-build-plan.md:466`).

**Storage:**
- Issued copies live in Postgres, which is backed up, not in Supabase Storage, which has no backup (`docs/adr/0002-…md:209-213`).
- The audit trigger copies each issued copy in full into the append-only trail, so every issued copy is kept forever, twice.
- Retention is unset ("Null = permanent", `packages/config/src/ksdc.seed.ts:308-311`). This needs noting when retention rules are written.

### 2.5 AI summary

**Not in this build (decision 8).** The Summary of events is written by code.

**Reasons:**
- The only data safe to send is the event list itself, so AI would reword facts the code already states.
- The richer inputs must not be sent:
  - complaint text, which is health data;
  - letter bodies, which may be a dentist's defence;
  - paper contents.

  The mail guide promises that "anything already filed on a case" is not sent (`docs/mail-assistant.md:214`).
- The safeguards the plan relies on do not exist. `NEVER_SUMMARISE` only drives a screen chip (`documents.service.ts:303-305`). Paper class cannot be trusted (`mail-intake.service.ts:2345`).
- The council's AI switch was turned on only for the email "ask" trial (`docs/mail-assistant.md:36`).
- The assistant's suggestions (`mail_suggestion`) are never shown on any copy.

**Later options, in order of value. Each needs its own switch on top of `aiEnabled`, its own daily cap, its own line in the Registrar's sign-off, and an evaluation set of made-up cases.**

- **A. A draft "what it is about" paragraph, written during mail triage.** The triage proposal already carries a one-line summary (`packages/core/src/modules/assistant/types.ts:183-189`), and the officer would edit the draft. **Conditional:** today the assistant runs only in "ask" mode, reading only the emails the officer asks about, and is meant for made-up complaints until the Council signs off on real complainants' mail (`docs/mail-assistant.md:36,61`). Option A needs that sign-off and a mode beyond "ask". It would then add well under one US cent per complaint.
- **B. Smoother wording for the Summary of events.**
  - **Input:** the numbered entries `E01…` only, as fixed wording, codes and "Respondent 1" labels. No names, contacts or dates. The input builder throws if any other field is present.
  - **Output:** `{sentences:[{text, cites[]}]}` as structured output, with no tools.
  - **Checks in code:** every citation is valid; no digit, month name or relative time; no verdict word; citations in order; every key event is cited; 400 words at most (`docs/00-build-plan.md:545`). Dates are printed by code from the cited events, so † and ‡ survive.
  - **Approval:** the officer approves it, and it goes stale on any new event. The build plan requires per-field officer acceptance, an `app_ai` role without write grants on case tables, and a one-line provenance footnote on every AI-assisted document in the printed case file (`:547`). **Proposed** (new, not in the build plan) wording for that footnote: "Wording assisted by AI, checked by {officer} on {date}".
  - **Reuse:** the engine's client and fallback code (`packages/core/src/modules/assistant/engine.ts:84-110,124,198-199`) and pricing (`pricing.ts:68-97`).
  - **Cost on Sonnet 5.5:** about $0.03-0.05 per summary, about $0.10 with a retry. Under $1 a month at this workload.

### 2.6 Phased steps

Built now: steps 1-4. Later: steps 5, 6 and Phase 3. New migrations start at `0022` (0019-0021 are taken by the council-letter copy and sender-check work). Step 1 took `0022_case_history_indexes.sql`: partial indexes on `mail_attachment (council_id, document_id)` and `mail_message (council_id, correspondence_id)`, because the history's per-paper and per-letter LATERALs otherwise scan the council's whole mailbox on every case page open (review B3). The rest are numbered below in step order (`0023` page_count, `0024` date_source, `0025` case_history_copy), renumbered if the steps land in another order.

| Step | What | Effort | Tests |
|---|---|---|---|
| 0. (done) | Done in `07d9cc0`; see the top of Part 2 | — | — |
| **1. One complete history** (now) | `case-words.ts`, `case-history.ts` types, the core loader and pure builder (transaction rank, hold-aware gaps, ethics and establishment wording, reminder chains, entry-date rules, original returned, RTI s.11 and reply dates, despatch dates, copies of Council letters on their letter's line, the `mail_attachment` join), the `listForCase`, `allForCase` and `forCase` changes. `GET /v1/cases/[id]` gains `chronology`; the case page renders it, every email received, and † / ‡ | 2.5-3.5 days | **Pure:** CLOSE, REOPEN, ex parte and settlement print once; RESUME and ALL_RESPONDENTS_RESOLVED appear; **cascade order: the last reply prints before "ready for the committee" for shuffled inputs and with ids chosen so the system row's id sorts first**; folded history inherits † or ‡; standalone hold, resume, drop and cascade lines unmarked; combined acknowledged lines; date-only entries after timed entries on the same day; shuffled input gives identical output; day precision; 60-day gap; **a gap overlapping a hold prints "on hold", and Silence picks the longest gap outside holds and closures**; respondent named on notice, ex parte and drop lines; establishment wording; "named" line omitted on a backfilled case; drafts excluded; cancelled-then-restored sequence; dismissed vs cancel-stopped reminders; an escalation chain collapses to one line; **ethics: suo motu, "Taken up for scrutiny", no Papers sentence, "Explanation sought", "Notice complied with"**; **copies: a copy of a Council letter prints once, on its letter's line, never as an email received; a letter recorded from a copy prints as a sent letter with its copy; a message the officer marked "not a copy" prints as an email received; a copy returned to the tray by a cancellation prints as such on its letter line; papers from a copy print "With the copy of …" and are not counted as "type not confirmed"; a copy whose attachment duplicates a paper already on the case leaves that paper's kind and committee visibility unchanged; a letter recorded from a copy by each path (link, record_sent with a draft or a new row, plain record with no milestone)**; the backdated-reply caveat (a reminder closed today prints today); the committee projection takes reasons only from 0010's granted tables (no lifted-hold reason, no cancel or restore line); every summary template; every `MILESTONES` member has wording. **Database:** a seeded case through intake, documents, three notices (one recorded from a copy), reply, hold, resume, close, reopen, cancel, restore; a seeded case with 200+ entries builds, and its reminders fold. **RLS:** another council sees nothing. **Review fixes (pinned):** two respondents' notices at one typed instant print two named lines, each with its own details and letter; one respondent's notices 1 and 2 on one typed day print in entry order; notices entered out of date order keep their own number, mode and mark, and "the last" is the latest day; a step typed for today prints after a step entered earlier that day, and "documents complete" before a notice typed for its day; entries made at one moment order by when they happened; the informant's name is scrubbed from paper titles in `papers` and `explanations.papers`; the upload form's suggested title (filename without extension) is no title; withdrawn papers, same-dated mails and same-day RTIs give identical output shuffled; the unmarked-date note, and the entered-later note on the office copy only; "respondent" in the cascade line; RTI state words; every case event, cancel and restore print in words; a hold or a cancellation beginning inside a gap splits it; the loader reads no text unless asked, then only the complaint's; migration 0022's indexes exist |
| **2. The Case history page** (now) | Route, page (with `officerOnly()` first), office and committee copies, section 3a with page counts (migration `0023` adds `document_version.page_count`, counted with `pdf-lib` on commit as `packages/core/src/modules/assistant/attachment-prep.ts:268` does, 1 for an image except a TIFF, whose pages are counted from its directory chain (a scanner's or fax's multi-page TIFF; a damaged one gets no count rather than 1); a one-off backfill for papers already on file), footers, appendix tick boxes (off by default), question box, `history.css`, Kannada font with `document.fonts.ready`, Print button, `EXPORT_GENERATED` plus printed reference, header link with `prefetch={false}` | 2-3 days | **Allow-list test:** walks the committee JSON and fails on `mobile`, `email`, `address_lines`, `filename`, `body`, `remarks`, follow-ups, withdrawn papers, `merge_context`, `copy_mail_id`, any letter or copy, papers from a copy, a title that is the filename with or without its extension, or the name of any `is_confidential` party (seeded directly, since nothing writes the flag yet), and checks "Informant (confidential)" is present. Committee footer present. The existing `officer-only.test.ts` and `website-access.test.ts` pass with the new route and page in them (403 for `committee_member` and `auditor`; page gated before fetching), and `'cases/[id]/history:GET'` is added to `MUST_BE_OFFICER_ONLY` (`officer-only.test.ts:125-136`). `history-view.tsx` fetches nothing itself (the gate test reads only `page.tsx`). Committee copy of a cancelled case refused. One attributed audit row per load. `audit.verify_chain` (`0001_rls_and_audit.sql:318`) still passes (`packages/db/src/audit.test.ts`). `page_count` set for a PDF and an image; migration `0023` applies on a copy of the database and passes `check-migrations.mjs`. **Manual print preview** in Chrome and Edge: A4, laptop in dark mode, long complaint, Kannada name and Kannada complaint body printed straight after load, backfilled case, two respondents, the 200-entry case, footer on every page |
| **3. Honest dates and missing words** (now) | The event form asks "When did this happen?" (default today) and "How do you know?" (recorded / from the paper register / my estimate) for every event, the notice included (decision 6). The engine already accepts both (`case-lifecycle.service.ts:52-53,175-176`), and `lib/case-event.ts` already checks them (`:48-58`); a bare date is read through `timestampOfTypedDate` (§2.2). For the notice only "How do you know?" is added: "Date it went out" stays the event's date, and a mismatched `occurredAt` is refused (§2.2). "I have sent this" in the composer gets "How do you know?" too, passed through `markSent` (§2.2). Migration `0024` adds `date_source` to `case_state_history`, and with it `recorded_at timestamptz NOT NULL DEFAULT now()`: a backdated hold or resume is stored at a typed 06:00Z with no milestone to lend it an entry time, and the history orders a day by entry time (§2.1.2 rule 3), so the builder uses the new column for standalone lines and keeps `occurred_at` for rows written before it. `date_source` is written by `apply()` (`:257-267`), by the cascade row in `maybeResolveAllRespondents` (`dateSource` passed in at `:295`, written at `:454-464`), and explicitly as `recorded` by cancel and restore. `closeForRespondent` takes the event's time for `satisfied_at`; `sweepNoNextStep` runs with today, not the backdated time (it is council-wide). An optional text box on `RECORD_DECISION`, `RESUME` and reply. This is a **form gap, not an engine gap**: the engine already stores `reason` in `case_milestone.note` and `case_state_history.reason` (`:207,263`), but the form sends it only when `requiresReason` is true (`case-actions.tsx:82`), and `RECORD_DECISION` does not require one (`case-lifecycle.ts:187-199`). No engine change for it. Blank default service mode in the composer (`composer.tsx:71,108`) | 0.5-1 day | A backdated hold prints ‡ on both lines; future dates refused (already, `case-event.test.ts`); a bare typed date lands at 06:00Z like a notice date; migration `0024` applies on a copy and passes `check-migrations.mjs`; history rows written before it print unmarked; a backdated reply's cascade line ("ready for the committee") carries the same mark as the reply; a backdated reply closes its reminder on the reply's day; a backdated event writes no `no_next_step` row with a past `opened_on` on another case; a notice body whose `occurredAt` differs from `notice.sentAt` is refused; "I have sent this" records its `dateSource`; decision text lands in the milestone note and prints |
| **4. Numbered, frozen copies** (now) | Migration `0025`, issue/list/open routes and pages, per-member issue (decision 5), recipient and purpose, replacement with a reason, "changes since this copy" | 2-2.5 days | The same record gives the same sha256. UPDATE and DELETE refused as `app_rw` (grant) and as owner (trigger). Serial has no gaps and is recorded in `number_allocation`. A tampered snapshot shows `intact: false`, and so do a snapshot and fingerprint rewritten to agree with each other, and an altered question, recipient, issuer's name, purpose, replacement reason, `replaces_copy_id`, `issued_at`, `options`, `copy`, `case_file_id`, `chain_seq_before` or `format_version`. The issuer's name is frozen. A write held open by another writer while a copy is issued is not counted as a change since it. Opening under the wrong case logs nothing. An office copy for someone outside needs the tick; replacements never widen the content or change the member, the typed recipient (a corrected spelling aside) or the purpose; a former member's copy is replaced to the same account under its frozen name. An issue from the page after a change on the case is refused; one after only a print or another issue is not; one naming another copy's, other ticks' or another case's reference is refused. Every issued copy's footer carries "Confidential to the Council". Two checked-in frozen copies reprint to the checked-in markup. A later event is counted; a later print and another issued copy are not (the `CASE_HISTORY` `number_allocation` row is excluded or untagged); on a committee copy a nightly escalation or snooze is not counted. Only current committee members with active accounts are offered for per-member copies. `'cases/[id]/history/copies:GET'` and `'history-copies/[id]:GET'` are in `MUST_BE_OFFICER_ONLY`, and the copy route's segment is `[id]`. Per-member issue gives one number per member, each name in its footer. Chain still verifies |
| **5. Paper corrections** (later) | Change or confirm a paper's kind, with a reason. Each change appends `CORRECTION_RECORDED` through `audit.append` with the case id and the reason in `p_after` (`docs/00-build-plan.md:213`); the office copy prints "Kind corrected on … by …: reason", the committee copy the current kind only. Attach a paper as proof of service for notice N, which writes `service_proof_document_id`; that column is never set today, because `markSent` never passes it (`correspondence.service.ts:368-382`). Also logged with the case id, since the row trigger does not tag `respondent_notice` to the case (`0001_rls_and_audit.sql:262-266`). `lib/case-event.ts` then accepts `serviceProofDocumentId` (refused today, `:79-81`) behind the same-case check | 1-1.5 days | Reclassification writes one `CORRECTION_RECORDED` with its reason, changes "may be summarised" and moves an email-filed explanation into section 3a; "changes since" counts it. Proof can only come from the same case's papers. Proof shows on the notice line |
| **6. Log a call / add a note** (later) | The first writers for `contact_event` and `case_note`, append-only, with amendments as new rows (`supersedes_note_id`) | 1-1.5 days | Append-only; an amendment shows "Amended on …"; office copy only |
| Later | **Phase 3 printable case file**, extending this work: cover, index, audit head hash, letterhead PDF via Gotenberg (`docs/00-build-plan.md:680`), and the bundle that reproduces the explanation and expert report. RTI and court copies (Export Builder, `:466`). Sitting pack with Phase 4 sittings, the question moving to `agenda_item`. Per-member watermarks. Auditor list of issued copies (no contents), a new ADR-0003 decision. Step-up. AI options A and B | Phase 3-6 | — |

**Totals:**
- First usable print (steps 1-2): about 4.5-6.5 days.
- Steps 1-4, the scope now: about 7-10 days.
- Steps 5-6 later: about 2-3 days more.

### 2.7 Risks and deliberate omissions

**Risks:**
- **The report is only as complete as the record.** Until steps 5 and 6, and for entries made before step 3:
  - events carry the click date (except notices, which have asked for their date since `07d9cc0`);
  - the decision wording was not sent by the form;
  - proof of service is never linked;
  - phone calls are missing;
  - `reply_due_at` is never written;
  - a dentist's explanation sent by email is classed as complainant's material and is missing from section 3a.

  The standing notes on every copy say so.
- **Service mode can be misleading.** Until step 3, `markSent` defaulted to `email` and the composer started at email or speed post, so a notice left at the default prints as "by email". Since step 3 the composer asks "How it went" only for a notice (`NOTICE_LETTER_KINDS` in `@ksdc/contracts`, the only letters that record it), with no default, and `markSent` refuses a notice without one. The "Issue a notice" form has no default (`case-actions.tsx`). A notice recorded from a copy of a Council letter is recorded as by email (`mail-intake.service.ts:1838-1843`), which the copy itself shows to be true.
- **Paper kinds can be wrong.** Mitigated by "type not confirmed" until step 5.
- **The committee copy is not the whole brief.** The explanation and expert report are still photocopied; section 3a and the notes say so.
- **Copies may leave the office.** Part 1 and every footer say "for use inside the Council"; step 4 is built now so that anything that goes out is numbered.
- **A paper committee copy is not logged per member and carries no watermark.** Mitigated by the footer and per-member numbered copies.
- **Overclaiming integrity.** The reference number and fingerprint show which state of the record a copy came from. They are not a seal: the chain "does not prove *who wrote it*" (`docs/security-audit-2026-09-11.md:112-118`). The footnote wording must say no more than that.
- **"Changes since" can miss some edits.** It counts only case-tagged audit rows, and `party`, `respondent_notice`, `document_version` and `mail_attachment` changes are not tagged (`0001_rls_and_audit.sql:262-266`): none has a `case_file_id`. (`mail_message` does, `mail.ts:92`, and the audit trigger covers it, so a copy filed against a letter after issue is counted.) Step 5's own writes are tagged explicitly. The opposite risk, counting too much, is handled in `open()` (§2.2 step 4).
- **A reprint is exact only while the layout is unchanged.** An issued copy freezes the projected history, not the page around it: section titles, footer, notes and appendix wording come from today's `HistoryView`. The golden reprint test fails on any change to them; the rule for later steps (5 and 6 will touch the view) is to keep the old layout for copies of the old format, raising `HISTORY_FORMAT` for the new one with a renderer kept for every format already issued, or to freeze the rendered HTML with the copy. The copy page refuses to draw a format it does not know, so raising the format without keeping the old renderer would leave every earlier copy unprintable.
- **An issue can deadlock with mail intake on the same case** (§2.2 step 4, step 1). Rolled back cleanly; the follow-up is for intake to lock the case before its first audited write.
- **Browser print varies, and Ctrl+P bypasses the font wait.** Covered by the manual checks.
- **First explicit `audit.append` calls from app code.** None exists today; the chain-verify test must cover them.

**Deliberately left out:**
- server PDF and letterhead
- bundle of scanned papers
- sitting pack
- RTI and court redaction
- audit head hash and seal
- watermarks
- step-up
- AI
- changes to the phone app
- committee sittings and decisions
- editing parties
- a report "as the record stood" on a past date (issued copies answer this from now on)
- multi-case reports (the register CSV covers these)
- any sending by the system (`docs/v1-scope.md:46`)

**Key files:**
- `C:/Users/counc/Projects/complaints-management/docs/adr/0003-the-website-is-the-officers.md`
- `C:/Users/counc/Projects/complaints-management/apps/web/lib/route.ts`
- `C:/Users/counc/Projects/complaints-management/apps/web/lib/routes.test.ts`
- `C:/Users/counc/Projects/complaints-management/apps/web/lib/officer-only.test.ts`
- `C:/Users/counc/Projects/complaints-management/apps/web/lib/website-access.ts`
- `C:/Users/counc/Projects/complaints-management/apps/web/lib/website-access.test.ts`
- `C:/Users/counc/Projects/complaints-management/apps/web/app/components/officer-only.tsx`
- `C:/Users/counc/Projects/complaints-management/apps/web/lib/labels.ts`
- `C:/Users/counc/Projects/complaints-management/apps/web/lib/case-event.ts`
- `C:/Users/counc/Projects/complaints-management/apps/web/lib/typed-date.ts`
- `C:/Users/counc/Projects/complaints-management/apps/web/lib/api.ts`
- `C:/Users/counc/Projects/complaints-management/apps/web/app/v1/cases/[id]/route.ts`
- `C:/Users/counc/Projects/complaints-management/apps/web/app/v1/cases/[id]/events/[event]/route.ts`
- `C:/Users/counc/Projects/complaints-management/apps/web/app/cases/[id]/page.tsx`
- `C:/Users/counc/Projects/complaints-management/apps/web/app/cases/[id]/letters-table.tsx`
- `C:/Users/counc/Projects/complaints-management/apps/web/app/cases/[id]/case-actions.tsx`
- `C:/Users/counc/Projects/complaints-management/apps/web/app/cases/[id]/compose/composer.tsx`
- `C:/Users/counc/Projects/complaints-management/apps/web/app/screens.css`
- `C:/Users/counc/Projects/complaints-management/apps/mobile/src/lib/cases.ts`
- `C:/Users/counc/Projects/complaints-management/packages/contracts/src/case-lifecycle.ts`
- `C:/Users/counc/Projects/complaints-management/packages/contracts/src/enums.ts`
- `C:/Users/counc/Projects/complaints-management/packages/core/src/modules/cases/case-lifecycle.service.ts`
- `C:/Users/counc/Projects/complaints-management/packages/core/src/modules/cases/case-list.ts`
- `C:/Users/counc/Projects/complaints-management/packages/core/src/modules/documents/documents.service.ts`
- `C:/Users/counc/Projects/complaints-management/packages/core/src/modules/followups/followup.service.ts`
- `C:/Users/counc/Projects/complaints-management/packages/core/src/modules/correspondence/correspondence.service.ts`
- `C:/Users/counc/Projects/complaints-management/packages/core/src/modules/rti/rti.service.ts`
- `C:/Users/counc/Projects/complaints-management/packages/core/src/modules/mail/mail-intake.service.ts`
- `C:/Users/counc/Projects/complaints-management/packages/core/src/modules/mail/cancelled-case.ts`
- `C:/Users/counc/Projects/complaints-management/packages/core/src/modules/register/register.service.ts`
- `C:/Users/counc/Projects/complaints-management/packages/core/src/common/serials.ts`
- `C:/Users/counc/Projects/complaints-management/packages/core/src/services.ts`
- `C:/Users/counc/Projects/complaints-management/packages/db/src/schema/cases.ts`
- `C:/Users/counc/Projects/complaints-management/packages/db/src/schema/mail.ts`
- `C:/Users/counc/Projects/complaints-management/packages/db/migrations/0001_rls_and_audit.sql`
- `C:/Users/counc/Projects/complaints-management/packages/db/migrations/0010_mobile_read_grants.sql`
- `C:/Users/counc/Projects/complaints-management/packages/db/migrations/0017_mail_suggestion.sql`
- `C:/Users/counc/Projects/complaints-management/packages/db/migrations/README.md`
- `C:/Users/counc/Projects/complaints-management/docs/mobile-views-design.md`
