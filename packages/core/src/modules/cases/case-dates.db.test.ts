import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { caseStateHistory, closeDb, initDb, withCouncil, type Tx } from '@ksdc/db';
import { KSDC_CONFIG } from '@ksdc/config';
import { MILESTONE_WORDS, READY_FOR_COMMITTEE_WORDS, type CaseHistory, type HistoryEntry } from '@ksdc/contracts';
import { todayIn } from '../../common/working-days.js';
import { FollowupService, type EngineContext } from '../followups/followup.service.js';
import { CorrespondenceService } from '../correspondence/correspondence.service.js';
import { CaseIntakeService } from './case-intake.service.js';
import { CaseLifecycleService } from './case-lifecycle.service.js';
import { forCopy } from './case-history.js';
import { caseHistoryFor, loadCaseHistorySources } from './case-history-sources.js';
import { makeRespondent, seedCouncilAndOfficer } from '../../test-support/fixtures.js';

/**
 * Honest dates (case history, step 3), against a real database.
 *
 * Recording a step now asks "When did this happen?" and "How do you know?". What is held
 * here is that the answer reaches every row the step writes - the history row of a hold or
 * a resume, which has no milestone to carry it (migration 0024), and the "ready for the
 * committee" row the engine raises after a reply - that a reply typed in late closes its
 * reminder on the reply's day, that a backdated step does not flag other cases as silent
 * since that day, and that a step dated before the case arrived is refused in words.
 * Invented names throughout.
 */

const councilId = 'da7e5111-1111-4111-8111-111111111111';
const officer = 'da7e5222-2222-4222-8222-222222222222';

const followups = new FollowupService();
const lifecycle = new CaseLifecycleService(followups);
const intake = new CaseIntakeService(followups);
const correspondence = new CorrespondenceService(lifecycle, followups);
const ctx: EngineContext = { councilId, userId: officer, config: KSDC_CONFIG };
const tz = KSDC_CONFIG.calendar.timezone;

/** A typed day, as the website stores one: midday in Bengaluru (lib/typed-date.ts). */
const typed = (day: string) => new Date(`${day}T06:00:00Z`);
const RECEIVED = new Date('2026-09-10T05:30:00Z');

beforeAll(async () => {
  initDb({ connectionString: process.env.TEST_DATABASE_URL });
  await withCouncil({ councilId }, (tx) => seedCouncilAndOfficer(tx, { councilId, officerId: officer, code: 'DATE' }));
  await withCouncil({ councilId, userId: officer }, (tx) => correspondence.seedTemplates(tx, ctx));
});

afterAll(async () => {
  await closeDb();
});

const asOfficer = <T>(fn: (tx: Tx) => Promise<T>) => withCouncil({ councilId, userId: officer }, fn);
const entries = (h: CaseHistory) => h.timeline.filter((t): t is HistoryEntry => t.type === 'entry');
const line = (h: CaseHistory, text: string) => entries(h).find((e) => e.text === text);

async function newComplaint(tx: Tx) {
  return intake.create(tx, ctx, {
    summary: 'Crown fell off within a week',
    receivedAt: RECEIVED,
    complainant: { fullName: 'Smt. K. Devi', mobile: '+91 98450 12345', email: 'kdevi@example.in' },
  });
}

/** A complaint with its papers in and one dentist named, ready for a notice. */
async function underScrutiny(tx: Tx) {
  const c = await newComplaint(tx);
  await lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL', occurredAt: typed('2026-09-11') });
  const dr = await makeRespondent(tx, { councilId, caseFileId: c.caseFileId, name: 'Dr N. Hegde' });
  return { ...c, caseRespondentId: dr.caseRespondentId };
}

async function historyRows(tx: Tx, caseFileId: string) {
  const r = await tx.execute<{ event: string; date_source: string | null; recorded_at: Date; occurred_at: Date }>(sql`
    SELECT event, date_source::text AS date_source, recorded_at, occurred_at
    FROM case_state_history WHERE case_file_id = ${caseFileId}::uuid ORDER BY occurred_at, recorded_at`);
  return r.rows;
}

describe('migration 0024', () => {
  it('gives case_state_history a nullable date source with no default, and an entry time', async () => {
    await asOfficer(async (tx) => {
      const cols = await tx.execute<{ column_name: string; udt_name: string; is_nullable: string; column_default: string | null }>(sql`
        SELECT column_name, udt_name, is_nullable, column_default FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'case_state_history'
          AND column_name IN ('date_source', 'recorded_at')
        ORDER BY column_name`);
      expect(cols.rows).toEqual([
        // No default: a row from before 0024 was never asked, and must not claim "recorded".
        { column_name: 'date_source', udt_name: 'date_source', is_nullable: 'YES', column_default: null },
        { column_name: 'recorded_at', udt_name: 'timestamptz', is_nullable: 'NO', column_default: 'now()' },
      ]);
    });
  });
});

describe('every history row says how its date is known', () => {
  it('intake, a step, a cancellation and a restore each write their date source', async () => {
    await asOfficer(async (tx) => {
      const c = await underScrutiny(tx);
      await lifecycle.cancel(tx, ctx, { caseFileId: c.caseFileId, reason: 'Opened twice by mistake' });
      await lifecycle.restore(tx, ctx, { caseFileId: c.caseFileId }, new Date(Date.now() + 1000));
      const rows = await historyRows(tx, c.caseFileId);
      expect(rows.map((r) => [r.event, r.date_source])).toEqual([
        ['LOG_INTAKE', 'recorded'],
        ['MARK_COMPLETE_ON_ARRIVAL', 'recorded'],
        ['CANCEL_OPENED_IN_ERROR', 'recorded'],
        ['RESTORE_CANCELLED_CASE', 'recorded'],
      ]);
      // The step's history row was entered when its milestones were: one transaction.
      const m = await tx.execute<{ recorded_at: Date }>(sql`
        SELECT recorded_at FROM case_milestone WHERE case_file_id = ${c.caseFileId}::uuid AND milestone = 'documents_complete'`);
      const step = rows.find((r) => r.event === 'MARK_COMPLETE_ON_ARRIVAL')!;
      expect(new Date(step.recorded_at).getTime()).toBe(new Date(m.rows[0]!.recorded_at).getTime());
    });
  });

  it('a case entered from the book writes the same answer on its opening history row as on its received milestone', async () => {
    await asOfficer(async (tx) => {
      for (const dateSource of ['from_physical_register', 'estimated_by_officer'] as const) {
        const c = await intake.create(tx, ctx, {
          summary: 'Bridge loose after a month',
          receivedAt: typed('2026-03-02'),
          dateSource,
          isBackfilled: true,
          complainant: { fullName: 'Sri R. Gowda', mobile: '+91 98450 54321' },
        });
        const rows = await historyRows(tx, c.caseFileId);
        expect(rows.map((r) => [r.event, r.date_source])).toEqual([['LOG_INTAKE', dateSource]]);
        const m = await tx.execute<{ date_source: string }>(sql`
          SELECT date_source::text AS date_source FROM case_milestone
          WHERE case_file_id = ${c.caseFileId}::uuid AND milestone = 'received'`);
        expect(m.rows).toEqual([{ date_source: dateSource }]);
      }
    });
  });

  it('a backdated hold prints ‡ on both its lines, on the office and the committee copy', async () => {
    await asOfficer(async (tx) => {
      const c = await underScrutiny(tx);
      await lifecycle.apply(tx, ctx, {
        caseFileId: c.caseFileId,
        event: 'PUT_ON_HOLD',
        reason: 'Matter before the City Civil Court',
        occurredAt: typed('2026-09-20'),
        dateSource: 'estimated_by_officer',
      });
      await lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event: 'RESUME', occurredAt: typed('2026-09-25'), dateSource: 'estimated_by_officer' });
      const rows = await historyRows(tx, c.caseFileId);
      expect(rows.filter((r) => r.event === 'PUT_ON_HOLD' || r.event === 'RESUME').map((r) => r.date_source)).toEqual([
        'estimated_by_officer',
        'estimated_by_officer',
      ]);

      const h = await caseHistoryFor(tx, ctx, c.caseFileId);
      for (const copy of [h, forCopy(h, 'committee')]) {
        expect(line(copy, 'Put on hold')?.mark).toBe('‡');
        expect(line(copy, 'Hold lifted after 5 days')?.mark).toBe('‡');
      }
      // Entered today, typed for September: the office copy says when it was entered.
      expect(line(h, 'Put on hold')?.enteredOn).toBe(todayIn(tz));
    });
  });

  it('a history row written before migration 0024 prints unmarked, placed by its own time', async () => {
    await asOfficer(async (tx) => {
      const c = await underScrutiny(tx);
      // As the engine wrote rows before 0024: no date source.
      await tx.insert(caseStateHistory).values({
        councilId,
        caseFileId: c.caseFileId,
        fromState: 'under_scrutiny',
        toState: 'under_scrutiny',
        event: 'PUT_ON_HOLD',
        reason: 'Sub judice',
        actorUserId: officer,
        occurredAt: typed('2026-09-15'),
      });
      const sources = await loadCaseHistorySources(tx, ctx, c.caseFileId);
      const old = sources.history.find((r) => r.event === 'PUT_ON_HOLD')!;
      expect(old.dateSource).toBeNull();
      // Its recorded_at is the moment the column was added (or, here, now): not an entry time.
      expect(old.recordedAt).toBeNull();
      const h = await caseHistoryFor(tx, ctx, c.caseFileId);
      expect(line(h, 'Put on hold')?.mark).toBe('');
      expect(line(h, 'Put on hold')?.enteredOn).toBeNull();
    });
  });
});

describe('a reply typed in from the paper register', () => {
  it('marks the reply and the "ready for the committee" line alike, and closes its reminder on the reply\'s day', async () => {
    await asOfficer(async (tx) => {
      const c = await underScrutiny(tx);
      await lifecycle.apply(tx, ctx, {
        caseFileId: c.caseFileId,
        event: 'ISSUE_RESPONDENT_NOTICE',
        caseRespondentId: c.caseRespondentId,
        occurredAt: typed('2026-09-12'),
        notice: { serviceMode: 'speed_post', sentAt: typed('2026-09-12') },
      });
      const result = await lifecycle.apply(tx, ctx, {
        caseFileId: c.caseFileId,
        event: 'RECORD_RESPONDENT_REPLY',
        caseRespondentId: c.caseRespondentId,
        occurredAt: typed('2026-10-01'),
        dateSource: 'from_physical_register',
      });
      expect(result.cascaded).toBe(true);

      const rows = await historyRows(tx, c.caseFileId);
      expect(rows.find((r) => r.event === 'RECORD_RESPONDENT_REPLY')!.date_source).toBe('from_physical_register');
      expect(rows.find((r) => r.event === 'ALL_RESPONDENTS_RESOLVED')!.date_source).toBe('from_physical_register');

      const h = await caseHistoryFor(tx, ctx, c.caseFileId);
      const reply = line(h, 'Dr N. Hegde replied')!;
      const ready = line(h, READY_FOR_COMMITTEE_WORDS)!;
      expect(reply.mark).toBe('†');
      expect(ready.mark).toBe(reply.mark);
      expect(entries(h).indexOf(reply)).toBeLessThan(entries(h).indexOf(ready));

      // The reminder to chase the dentist closed on 1 October, the reply's day, not today.
      const closed = await tx.execute<{ satisfied_at: Date }>(sql`
        SELECT satisfied_at FROM follow_up
        WHERE case_file_id = ${c.caseFileId}::uuid AND stage = 'await_respondent_explanation' AND status = 'satisfied'`);
      expect(closed.rows).toHaveLength(1);
      expect(new Date(closed.rows[0]!.satisfied_at).toISOString()).toBe(typed('2026-10-01').toISOString());
      expect(h.reminders.find((r) => /explanation/i.test(r.text))?.text).toContain('done on 1 Oct 2026');
    });
  });
});

describe('a backdated step and the rest of the council', () => {
  it('writes no "no next step" with a past date on another case', async () => {
    await asOfficer(async (tx) => {
      // Another case, with nothing left scheduled: the sweep will flag it.
      const other = await newComplaint(tx);
      await tx.execute(sql`UPDATE follow_up SET status = 'satisfied', satisfied_at = now() WHERE case_file_id = ${other.caseFileId}::uuid`);

      const c = await underScrutiny(tx);
      await lifecycle.apply(tx, ctx, {
        caseFileId: c.caseFileId,
        event: 'PUT_ON_HOLD',
        reason: 'Sub judice',
        occurredAt: typed('2026-09-12'),
        dateSource: 'from_physical_register',
      });

      const flags = await tx.execute<{ opened_on: string }>(sql`
        SELECT opened_on::text AS opened_on FROM follow_up
        WHERE case_file_id = ${other.caseFileId}::uuid AND stage = 'no_next_step'`);
      expect(flags.rows).toHaveLength(1);
      expect(flags.rows[0]!.opened_on).toBe(todayIn(tz));
    });
  });
});

describe('a step dated before the case arrived', () => {
  it('is refused in words, by its own day and the day of receipt; the day of receipt itself is fine', async () => {
    const c = await asOfficer((tx) => newComplaint(tx));
    await expect(
      asOfficer((tx) =>
        lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL', occurredAt: typed('2026-09-09') }),
      ),
    ).rejects.toThrow(
      '9 Sep 2026 is before this case was received, on 10 Sep 2026. Nothing on a case can have happened before it arrived. Check the date and try again.',
    );
    // A notice confirmed as sent before the case arrived is refused the same way, through markSent.
    await expect(
      asOfficer(async (tx) => {
        const draft = await correspondence.draft(tx, ctx, { caseFileId: c.caseFileId, kind: 'request_docs' });
        return correspondence.markSent(tx, ctx, { correspondenceId: draft.correspondenceId, sentAt: typed('2026-08-30') });
      }),
    ).rejects.toThrow(/30 Aug 2026 is before this case was received/);
    // Received at 11am on the 10th; a step typed for the 10th is stored at midday that day.
    const ok = await asOfficer((tx) =>
      lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL', occurredAt: typed('2026-09-10') }),
    );
    expect(ok.to).toBe('under_scrutiny');
  });
});

describe('"I have sent this", and the decision in the committee\'s words', () => {
  it('a letter confirmed from the dispatch book records † on its step', async () => {
    await asOfficer(async (tx) => {
      const c = await newComplaint(tx);
      const draft = await correspondence.draft(tx, ctx, { caseFileId: c.caseFileId, kind: 'request_docs' });
      await correspondence.markSent(tx, ctx, {
        correspondenceId: draft.correspondenceId,
        sentAt: typed('2026-09-12'),
        serviceMode: 'speed_post',
        dateSource: 'from_physical_register',
      });
      const m = await tx.execute<{ milestone: string; date_source: string }>(sql`
        SELECT milestone::text AS milestone, date_source::text AS date_source FROM case_milestone
        WHERE case_file_id = ${c.caseFileId}::uuid AND milestone IN ('acknowledged', 'documents_requested')
        ORDER BY milestone`);
      expect(m.rows.map((r) => r.date_source)).toEqual(['from_physical_register', 'from_physical_register']);
      const rows = await historyRows(tx, c.caseFileId);
      expect(rows.find((r) => r.event === 'REQUEST_DOCUMENTS')!.date_source).toBe('from_physical_register');
      const h = await caseHistoryFor(tx, ctx, c.caseFileId);
      expect(line(h, 'Acknowledged; documents asked for from the complainant')?.mark).toBe('†');
    });
  });

  it('a letter that moves no step keeps its own answer, prints it, and is refused a date before receipt', async () => {
    await asOfficer(async (tx) => {
      const c = await newComplaint(tx);
      const draft = await correspondence.draft(tx, ctx, { caseFileId: c.caseFileId, kind: 'ack_complaint' });
      const result = await correspondence.markSent(tx, ctx, {
        correspondenceId: draft.correspondenceId,
        sentAt: typed('2026-09-12'),
        dateSource: 'from_physical_register',
      });
      expect(result.transitioned).toBeNull();
      const row = await tx.execute<{ sent_date_source: string | null }>(sql`
        SELECT sent_date_source::text AS sent_date_source FROM correspondence WHERE id = ${draft.correspondenceId}::uuid`);
      expect(row.rows).toEqual([{ sent_date_source: 'from_physical_register' }]);
      const h = await caseHistoryFor(tx, ctx, c.caseFileId);
      const sent = entries(h).filter((e) => e.kind === 'letter_sent');
      expect(sent.map((e) => [e.day, e.mark])).toEqual([['2026-09-12', '†']]);
    });
    // No answer given (a copy from the mailbox): recorded as it happened.
    await asOfficer(async (tx) => {
      const c = await newComplaint(tx);
      const draft = await correspondence.draft(tx, ctx, { caseFileId: c.caseFileId, kind: 'ack_complaint' });
      await correspondence.markSent(tx, ctx, { correspondenceId: draft.correspondenceId, sentAt: typed('2026-09-12') });
      const row = await tx.execute<{ sent_date_source: string | null }>(sql`
        SELECT sent_date_source::text AS sent_date_source FROM correspondence WHERE id = ${draft.correspondenceId}::uuid`);
      expect(row.rows).toEqual([{ sent_date_source: 'recorded' }]);
    });
    const c = await asOfficer((tx) => newComplaint(tx));
    await expect(
      asOfficer(async (tx) => {
        const draft = await correspondence.draft(tx, ctx, { caseFileId: c.caseFileId, kind: 'ack_complaint' });
        return correspondence.markSent(tx, ctx, { correspondenceId: draft.correspondenceId, sentAt: typed('2026-09-09') });
      }),
    ).rejects.toThrow(
      '9 Sep 2026 is before this case was received, on 10 Sep 2026. Nothing on a case can have happened before it arrived. Check the date and try again.',
    );
  });

  it('a notice confirmed without saying how it went is refused, never recorded as emailed', async () => {
    const c = await asOfficer((tx) => underScrutiny(tx));
    await expect(
      asOfficer(async (tx) => {
        const draft = await correspondence.draft(tx, ctx, {
          caseFileId: c.caseFileId,
          kind: 'respondent_explanation_sought',
          caseRespondentId: c.caseRespondentId,
        });
        return correspondence.markSent(tx, ctx, {
          correspondenceId: draft.correspondenceId,
          sentAt: typed('2026-09-12'),
          caseRespondentId: c.caseRespondentId,
        });
      }),
    ).rejects.toThrow('Say how the notice went: by email, registered post, speed post, courier, by hand or WhatsApp.');
    const notices = await asOfficer((tx) =>
      tx.execute(sql`SELECT id FROM respondent_notice WHERE case_respondent_id = ${c.caseRespondentId}::uuid`),
    );
    expect(notices.rows).toHaveLength(0);
  });

  it('the decision text lands in the milestone note and prints on both copies', async () => {
    const words = 'Resolved that the respondent be warned and directed to refund the fee.';
    await asOfficer(async (tx) => {
      const c = await underScrutiny(tx);
      await lifecycle.apply(tx, ctx, {
        caseFileId: c.caseFileId,
        event: 'ISSUE_RESPONDENT_NOTICE',
        caseRespondentId: c.caseRespondentId,
        occurredAt: typed('2026-09-12'),
        notice: { serviceMode: 'email', sentAt: typed('2026-09-12') },
      });
      await lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event: 'RECORD_RESPONDENT_REPLY', caseRespondentId: c.caseRespondentId });
      await lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event: 'RECORD_DECISION', reason: words });

      const m = await tx.execute<{ note: string | null }>(sql`
        SELECT note FROM case_milestone WHERE case_file_id = ${c.caseFileId}::uuid AND milestone = 'decision_recorded'`);
      expect(m.rows).toEqual([{ note: words }]);

      const h = await caseHistoryFor(tx, ctx, c.caseFileId);
      expect(line(h, MILESTONE_WORDS.decision_recorded)?.note).toBe(words);
      expect(line(forCopy(h, 'committee'), MILESTONE_WORDS.decision_recorded)?.note).toBe(words);
    });
  });
});
