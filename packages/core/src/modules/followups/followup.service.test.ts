import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql, type SQL } from 'drizzle-orm';
import { closeDb, initDb, withCouncil, type Db, type Tx } from '@ksdc/db';
import { KSDC_CONFIG, type CouncilConfig } from '@ksdc/config';
import { addDaysByBasis } from '../../common/working-days.js';
import { CLOSURE_NOTE, FollowupService, type EngineContext } from './followup.service.js';
import { RtiService } from '../rti/rti.service.js';
import { makeCaseFile, makeRespondent, seedCouncilAndOfficer } from '../../test-support/fixtures.js';

/**
 * The follow-up engine's invariants. These are the tests that decide whether the product
 * does the one thing it exists to do.
 */

let db: Db;
const councilId = '66666666-6666-4666-8666-666666666666';
const officer = '77777777-7777-4777-8777-777777777777';
const svc = new FollowupService();

// Thursday 10 September 2026, mid-morning IST.
const DAY0 = new Date('2026-09-10T04:00:00Z');
const at = (isoDate: string) => new Date(`${isoDate}T04:00:00Z`);

const config: CouncilConfig = KSDC_CONFIG;
const ctx: EngineContext = { councilId, userId: officer, config };

beforeAll(async () => {
  db = initDb({ connectionString: process.env.TEST_DATABASE_URL });
  await withCouncil({ councilId }, (tx) =>
    seedCouncilAndOfficer(tx, { councilId, officerId: officer, code: 'FUKS' }),
  );
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  // Nothing is ever deleted (the app role has no DELETE grant), so each test retires the
  // previous test's rows instead: follow-ups cancelled, cases closed with a reason.
  await withCouncil({ councilId }, async (tx) => {
    await tx.execute(sql`UPDATE follow_up SET status = 'cancelled', resolution_note = 'test reset'
                         WHERE council_id = ${councilId}::uuid AND status IN ('open','snoozed')`);
    await tx.execute(sql`UPDATE case_file SET state = 'closed', closed_at = now(),
                           closure_reason = 'withdrawn'
                         WHERE council_id = ${councilId}::uuid AND state <> 'closed'`);
  });
});

let serial = 0;
const makeCase = (tx: Tx, state = 'under_scrutiny') =>
  makeCaseFile(tx, { councilId, serial: ++serial, state, councilCode: 'FUKS' });

/** A case with one real respondent row, so foreign keys are actually exercised. */
async function makeCaseWithRespondent(tx: Tx) {
  const caseFileId = await makeCase(tx, 'awaiting_respondent_reply');
  const { caseRespondentId } = await makeRespondent(tx, { councilId, caseFileId });
  return { caseFileId, caseRespondentId };
}

/**
 * Close a case the way the register reads "closed", by hand and leaving its follow-ups
 * live - what a closure made before closing stopped everything left behind. `state` is the
 * case state proper; `date-only` is a closing date on a case whose state says otherwise,
 * the other half of "closed" as every query reads it.
 */
async function closeByHand(tx: Tx, caseFileId: string, how: 'state' | 'date-only' = 'state') {
  if (how === 'state') {
    await tx.execute(sql`UPDATE case_file SET state = 'closed', closed_at = '2026-09-20T06:00:00Z',
                           closure_reason = 'withdrawn'
                         WHERE id = ${caseFileId}::uuid`);
  } else {
    await tx.execute(sql`UPDATE case_file SET closed_at = '2026-09-20T06:00:00Z' WHERE id = ${caseFileId}::uuid`);
  }
}

describe('opening a follow-up', () => {
  it('computes the due date over working days from the council calendar', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      const f = await svc.open(
        tx,
        ctx,
        { stage: 'await_patient_docs', caseFileId: caseId, waitingOnKind: 'complainant' },
        DAY0,
      );
      // KSDC works Mon-Sat, so from Thursday the 10th, seven working days lands on
      // Friday the 18th: only Sunday the 13th is skipped.
      expect(f.dueOn).toBe('2026-09-18');
      expect(f.escalationLevel).toBe(0);
      expect(f.status).toBe('open');
    });
  });

  it('is idempotent — a repeated transition cannot raise two identical obligations', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      const input = {
        stage: 'await_patient_docs' as const,
        caseFileId: caseId,
        waitingOnKind: 'complainant' as const,
      };
      const a = await svc.open(tx, ctx, input, DAY0);
      const b = await svc.open(tx, ctx, input, DAY0);
      expect(b.id).toBe(a.id);
      expect(await svc.liveForCase(tx, ctx, caseId)).toHaveLength(1);
    });
  });

  it('keeps separate ladders for two respondents on one case', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx, 'awaiting_respondent_reply');
      const { caseRespondentId: r1 } = await makeRespondent(tx, {
        councilId,
        caseFileId: caseId,
        name: 'Dr A. Rao',
      });
      const { caseRespondentId: r2 } = await makeRespondent(tx, {
        councilId,
        caseFileId: caseId,
        name: 'Dr S. Kamath',
      });
      // caseRespondentId is part of the dedupe key, so two dentists get two obligations.
      const a = await svc.open(
        tx,
        ctx,
        {
          stage: 'await_respondent_explanation',
          caseFileId: caseId,
          caseRespondentId: r1,
          waitingOnKind: 'respondent',
        },
        DAY0,
      );
      const b = await svc.open(
        tx,
        ctx,
        {
          stage: 'await_respondent_explanation',
          caseFileId: caseId,
          caseRespondentId: r2,
          waitingOnKind: 'respondent',
        },
        DAY0,
      );
      expect(b.id).not.toBe(a.id);
      expect(await svc.liveForCase(tx, ctx, caseId)).toHaveLength(2);
    });
  });
});

describe('snoozing', () => {
  it('never moves the due date, so a late case cannot be laundered clean', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      const f = await svc.open(
        tx,
        ctx,
        { stage: 'await_patient_docs', caseFileId: caseId, waitingOnKind: 'complainant' },
        DAY0,
      );
      await svc.snooze(tx, ctx, { followUpId: f.id, until: '2026-10-15' });

      const [after] = await svc.liveForCase(tx, ctx, caseId);
      expect(after!.status).toBe('snoozed');
      expect(after!.snoozedUntil).toBe('2026-10-15');
      expect(after!.dueOn).toBe(f.dueOn); // unchanged
    });
  });

  it('refuses to snooze a statutory deadline past its due date', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      const f = await svc.open(
        tx,
        ctx,
        { stage: 'await_patient_docs', caseFileId: caseId, waitingOnKind: 'complainant' },
        DAY0,
      );
      // Force the statutory flag, as the RTI stage will carry in Phase 5.
      await tx.execute(sql`UPDATE follow_up SET is_statutory = true WHERE id = ${f.id}::uuid`);

      await expect(
        svc.snooze(tx, ctx, { followUpId: f.id, until: '2026-12-01' }),
      ).rejects.toThrow(/statutory deadline/i);

      // Snoozing to before the due date is still allowed.
      await expect(
        svc.snooze(tx, ctx, { followUpId: f.id, until: '2026-09-15' }),
      ).resolves.toBeUndefined();
    });
  });

  it('wakes on the tick once the snooze has expired', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      const f = await svc.open(
        tx,
        ctx,
        { stage: 'await_patient_docs', caseFileId: caseId, waitingOnKind: 'complainant' },
        DAY0,
      );
      await svc.snooze(tx, ctx, { followUpId: f.id, until: '2026-09-20' });

      const early = await svc.tick(tx, ctx, at('2026-09-19'));
      expect(early.woken).toBe(0);

      const later = await svc.tick(tx, ctx, at('2026-09-20'));
      expect(later.woken).toBe(1);
      const [row] = await svc.liveForCase(tx, ctx, caseId);
      expect(row!.status).not.toBe('snoozed');
    });
  });
});

describe('escalation', () => {
  it('creates a new row rather than mutating the old one, so three notices are provable', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId: caseId, caseRespondentId: respondentId } =
        await makeCaseWithRespondent(tx);
      await svc.open(
        tx,
        ctx,
        {
          stage: 'await_respondent_explanation',
          caseFileId: caseId,
          caseRespondentId: respondentId,
          waitingOnKind: 'respondent',
        },
        DAY0,
      );

      // Due 18 Sep; the rule escalates 7 working days later.
      await svc.tick(tx, ctx, at('2026-09-28'));
      await svc.tick(tx, ctx, at('2026-10-08'));

      const all = await tx.execute<{
        status: string;
        escalation_level: number;
        escalated_from_id: string | null;
        title: string;
      }>(sql`
        SELECT status, escalation_level, escalated_from_id, title
        FROM follow_up
        WHERE case_file_id = ${caseId}::uuid AND stage = 'await_respondent_explanation'
        ORDER BY escalation_level
      `);

      expect(all.rows).toHaveLength(3);
      expect(all.rows.map((r) => r.escalation_level)).toEqual([0, 1, 2]);
      // The earlier obligations survive as evidence, marked escalated rather than erased.
      expect(all.rows[0]!.status).toBe('escalated');
      expect(all.rows[1]!.status).toBe('escalated');
      expect(all.rows[2]!.status).toBe('open');
      expect(all.rows[1]!.escalated_from_id).toBeTruthy();
    });
  });

  it('says "no reply logged", never "did not respond"', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId: caseId, caseRespondentId } = await makeCaseWithRespondent(tx);
      await svc.open(
        tx,
        ctx,
        {
          stage: 'await_respondent_explanation',
          caseFileId: caseId,
          caseRespondentId,
          waitingOnKind: 'respondent',
        },
        DAY0,
      );
      await svc.tick(tx, ctx, at('2026-09-28'));

      const [row] = await svc.liveForCase(tx, ctx, caseId);
      // In Phase 1 inbound mail is logged by hand, so the software cannot tell silence
      // from an unlogged reply — and must not imply otherwise about a named dentist.
      expect(row!.title).toMatch(/no reply logged/i);
      expect(row!.title).not.toMatch(/did not respond|failed to/i);
    });
  });

  it('says it once however many rungs, and not at all on the officer\'s own task', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const chased = await makeCaseWithRespondent(tx);
      const party = await tx.execute<{ id: string }>(sql`
        SELECT cp.party_id AS id FROM case_respondent cr JOIN case_party cp ON cp.id = cr.case_party_id
        WHERE cr.id = ${chased.caseRespondentId}::uuid`);
      await svc.open(tx, ctx, {
        stage: 'await_respondent_explanation', caseFileId: chased.caseFileId,
        caseRespondentId: chased.caseRespondentId, waitingOnKind: 'respondent',
        waitingOnPartyId: party.rows[0]!.id, title: 'Dr Test Respondent to send an explanation',
      }, DAY0);
      const ownTask = await makeCase(tx, 'awaiting_order_despatch');
      await svc.open(tx, ctx, { stage: 'await_order_despatch', caseFileId: ownTask, waitingOnKind: 'council_officer' }, DAY0);

      // Two rungs, then the proposal.
      for (const d of ['2026-09-28', '2026-10-08', '2026-10-20', '2026-11-02']) await svc.tick(tx, ctx, at(d));

      const titles = await tx.execute<{ stage: string; title: string; escalation_level: number }>(sql`
        SELECT stage, title, escalation_level FROM follow_up
        WHERE case_file_id IN (${chased.caseFileId}::uuid, ${ownTask}::uuid) ORDER BY created_at, escalation_level`);
      for (const r of titles.rows.filter((x) => x.stage === 'await_respondent_explanation' && x.escalation_level > 0)) {
        expect(r.title).toBe('Dr Test Respondent to send an explanation - no reply logged, check the mailbox');
      }
      for (const r of titles.rows.filter((x) => x.stage === 'await_order_despatch')) {
        expect(r.title).not.toMatch(/no reply logged/);
      }
      // The proposal names the dentist, so two on one case are two different cards.
      const proposal = titles.rows.find((x) => x.stage === 'propose_ex_parte');
      expect(proposal!.title).toBe('Decide whether to proceed ex parte against Dr Test Respondent');
    });
  });

  it('waits the configured gap rather than escalating every single day', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId: caseId, caseRespondentId } = await makeCaseWithRespondent(tx);
      await svc.open(
        tx,
        ctx,
        {
          stage: 'await_respondent_explanation',
          caseFileId: caseId,
          caseRespondentId,
          waitingOnKind: 'respondent',
        },
        DAY0,
      );
      // One day past due is not yet an escalation.
      expect((await svc.tick(tx, ctx, at('2026-09-19'))).escalated).toBe(0);
      expect((await svc.tick(tx, ctx, at('2026-09-21'))).escalated).toBe(0);
      expect((await svc.tick(tx, ctx, at('2026-09-28'))).escalated).toBe(1);
    });
  });

  it('stops at a proposal and never declares anyone ex parte itself', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId: caseId, caseRespondentId: respondentId } =
        await makeCaseWithRespondent(tx);
      await svc.open(
        tx,
        ctx,
        {
          stage: 'await_respondent_explanation',
          caseFileId: caseId,
          caseRespondentId: respondentId,
          waitingOnKind: 'respondent',
        },
        DAY0,
      );

      // Run the ladder out: notice 1, escalation to 2, escalation to 3, then the proposal.
      for (const d of ['2026-09-28', '2026-10-08', '2026-10-20', '2026-11-02']) {
        await svc.tick(tx, ctx, at(d));
      }

      const proposals = await tx.execute<{ stage: string; waiting_on_kind: string; detail: string }>(
        sql`SELECT stage, waiting_on_kind, detail FROM follow_up
            WHERE case_file_id = ${caseId}::uuid AND stage = 'propose_ex_parte'`,
      );
      expect(proposals.rows).toHaveLength(1);
      // The decision is on the officer's desk, not the respondent's.
      expect(proposals.rows[0]!.waiting_on_kind).toBe('council_officer');
      expect(proposals.rows[0]!.detail).toMatch(/has not decided anything/i);

      // And crucially: the engine has not touched the respondent's notice ladder. The
      // count still reads zero, because no letter has been confirmed as despatched. A
      // timer-driven count here would become the legal basis for an ex parte finding
      // against a named dentist.
      const respondentRows = await tx.execute<{ notice_count: number; notice_state: string }>(
        sql`SELECT notice_count, notice_state FROM case_respondent WHERE id = ${respondentId}::uuid`,
      );
      expect(respondentRows.rows[0]!.notice_count).toBe(0);
      expect(respondentRows.rows[0]!.notice_state).toBe('not_issued');
    });
  });

  it('runs the whole ladder in about six weeks, not twelve', async () => {
    // Regression. The escalated row used to be created due one gap in the future, and the
    // escalation check then waited another gap on top — so three notices to a dentist took
    // twelve weeks instead of six, and nobody would have noticed except the dentist.
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId, caseRespondentId } = await makeCaseWithRespondent(tx);
      await svc.open(
        tx,
        ctx,
        {
          stage: 'await_respondent_explanation',
          caseFileId,
          caseRespondentId,
          waitingOnKind: 'respondent',
        },
        DAY0,
      );

      // Tick every day for twelve weeks and record when each rung actually fires.
      const fired: string[] = [];
      let cursor = new Date(DAY0);
      for (let i = 0; i < 84; i++) {
        cursor = new Date(cursor.getTime() + 86_400_000);
        const r = await svc.tick(tx, ctx, cursor);
        if (r.escalated || r.proposals) fired.push(cursor.toISOString().slice(0, 10));
      }

      // Notice 2, notice 3, then the proposal — three events, roughly a week apart each,
      // all inside six weeks of the original deadline.
      expect(fired).toHaveLength(3);
      const lastEvent = fired.at(-1)!;
      const weeks = (Date.parse(lastEvent) - Date.parse('2026-09-18')) / (7 * 86_400_000);
      expect(weeks).toBeLessThan(6);
    });
  });

  it('never escalates or proposes on a closed case, even with a live row left on it', async () => {
    // Defence in depth: closing stops the chase, and the nightly job stops what older
    // closures left - but the end of this ladder is an ex parte proposal against a named
    // dentist, and a finished case must never get one because a row slipped through.
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const chase = async (caseFileId: string, caseRespondentId: string) =>
        svc.open(
          tx,
          ctx,
          { stage: 'await_respondent_explanation', caseFileId, caseRespondentId, waitingOnKind: 'respondent' },
          DAY0,
        );

      // Closed by its state: one rung due to escalate, one at the top of the ladder.
      const closed = await makeCaseWithRespondent(tx);
      const { caseRespondentId: second } = await makeRespondent(tx, { councilId, caseFileId: closed.caseFileId, name: 'Dr Top Rung' });
      const rung = await chase(closed.caseFileId, closed.caseRespondentId);
      const top = await chase(closed.caseFileId, second);
      await tx.execute(sql`UPDATE follow_up SET escalation_level = 2 WHERE id = ${top.id}::uuid`);
      await closeByHand(tx, closed.caseFileId, 'state');

      // Closed by its closing date alone.
      const dated = await makeCaseWithRespondent(tx);
      const datedRung = await chase(dated.caseFileId, dated.caseRespondentId);
      await closeByHand(tx, dated.caseFileId, 'date-only');

      // An open case beside them, due the same day, so the tick is shown to be running.
      const open = await makeCaseWithRespondent(tx);
      const openRung = await chase(open.caseFileId, open.caseRespondentId);

      // Due 18 Sep; the rule escalates seven working days later.
      const r = await svc.tick(tx, ctx, at('2026-09-28'));
      expect(r.escalated).toBe(1);
      expect(r.proposals).toBe(0);

      const rows = await tx.execute<{ id: string; status: string; escalation_level: number }>(sql`
        SELECT id, status, escalation_level FROM follow_up
        WHERE id IN (${rung.id}::uuid, ${top.id}::uuid, ${datedRung.id}::uuid, ${openRung.id}::uuid)
      `);
      const byId = new Map(rows.rows.map((x) => [x.id, x]));
      expect(byId.get(rung.id)).toMatchObject({ status: 'open', escalation_level: 0 });
      expect(byId.get(top.id)).toMatchObject({ status: 'open', escalation_level: 2 });
      expect(byId.get(datedRung.id)).toMatchObject({ status: 'open', escalation_level: 0 });
      expect(byId.get(openRung.id)!.status).toBe('escalated');

      const opened = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM follow_up
        WHERE case_file_id IN (${closed.caseFileId}::uuid, ${dated.caseFileId}::uuid)
          AND (stage = 'propose_ex_parte' OR escalated_from_id IS NOT NULL)
      `);
      expect(opened.rows[0]!.n).toBe(0);
    });
  });

  it('never escalates or proposes on a case on hold', async () => {
    // Holding a case takes it off every list, and its page says its deadlines are
    // suspended. The tick used to go on escalating it regardless, rung after rung, to an
    // ex parte proposal nobody saw until the case was resumed.
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const held = await makeCaseWithRespondent(tx);
      const { caseRespondentId: topDentist } = await makeRespondent(tx, { councilId, caseFileId: held.caseFileId, name: 'Dr Top Rung' });
      const chase = (caseRespondentId: string) =>
        svc.open(
          tx,
          ctx,
          { stage: 'await_respondent_explanation', caseFileId: held.caseFileId, caseRespondentId, waitingOnKind: 'respondent' },
          DAY0,
        );
      const rung = await chase(held.caseRespondentId);
      const top = await chase(topDentist);
      await tx.execute(sql`UPDATE follow_up SET escalation_level = 2 WHERE id = ${top.id}::uuid`);
      await tx.execute(sql`UPDATE case_file SET on_hold = true, hold_reason = 'sub judice', held_since = now()
                           WHERE id = ${held.caseFileId}::uuid`);

      await svc.tick(tx, ctx, at('2026-10-28'));

      const rows = await tx.execute<{ id: string; status: string; escalation_level: number }>(sql`
        SELECT id, status, escalation_level FROM follow_up WHERE id IN (${rung.id}::uuid, ${top.id}::uuid)`);
      const byId = new Map(rows.rows.map((x) => [x.id, x]));
      expect(byId.get(rung.id)).toMatchObject({ status: 'open', escalation_level: 0 });
      expect(byId.get(top.id)).toMatchObject({ status: 'open', escalation_level: 2 });
      const opened = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM follow_up
        WHERE case_file_id = ${held.caseFileId}::uuid
          AND (stage = 'propose_ex_parte' OR escalated_from_id IS NOT NULL)`);
      expect(opened.rows[0]!.n).toBe(0);
    });
  });

  it('never escalates a proposal — it waits for a person indefinitely', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      await svc.open(
        tx,
        ctx,
        { stage: 'propose_closure', caseFileId: caseId, waitingOnKind: 'council_officer' },
        DAY0,
      );
      const r = await svc.tick(tx, ctx, at('2027-01-01'));
      expect(r.escalated).toBe(0);
      const live = await svc.liveForCase(tx, ctx, caseId);
      expect(live).toHaveLength(1);
      expect(live[0]!.escalationLevel).toBe(0);
    });
  });
});

describe('a further notice to the same dentist', () => {
  const cal = svc.calendarOf(config);
  const sevenDaysFrom = (d: string) => addDaysByBasis(d, 7, 'working_days', cal);
  const chaseFor = (c: { caseFileId: string; caseRespondentId: string }) => ({
    stage: 'await_respondent_explanation' as const,
    ...c,
    waitingOnKind: 'respondent' as const,
    title: 'Dr A. Test to send an explanation',
  });
  const rungs = async (tx: Tx, caseFileId: string) =>
    (
      await tx.execute<{
        id: string; status: string; opened_on: string; due_on: string;
        escalation_level: number; escalated_from_id: string | null; title: string;
      }>(sql`
        SELECT id, status, opened_on::text, due_on::text, escalation_level, escalated_from_id, title
        FROM follow_up WHERE case_file_id = ${caseFileId}::uuid AND stage = 'await_respondent_explanation'
        ORDER BY created_at, opened_on, escalation_level`)
    ).rows;

  it('restarts the chase from its own date, as the next rung, and keeps the first as it was', async () => {
    // Regression. The second notice left the first one's reminder live and unchanged, so the
    // Dashboard called a dentist 58 days late on a letter sent to them 19 days before.
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const c = await makeCaseWithRespondent(tx);
      const first = await svc.openForNotice(tx, ctx, chaseFor(c), 1, at('2026-10-16'));
      expect(first.escalationLevel).toBe(0);
      const second = await svc.openForNotice(tx, ctx, chaseFor(c), 2, at('2026-12-02'));

      expect(second.id).not.toBe(first.id);
      expect(second.dueOn).toBe(sevenDaysFrom('2026-12-02'));
      const rows = await rungs(tx, c.caseFileId);
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.id === first.id)).toMatchObject({
        status: 'escalated', opened_on: '2026-10-16', due_on: sevenDaysFrom('2026-10-16'), escalation_level: 0,
      });
      expect(rows.find((r) => r.id === second.id)).toMatchObject({
        status: 'open', opened_on: '2026-12-02', escalation_level: 1, escalated_from_id: first.id,
      });
    });
  });

  it('changes nothing when the same notice arrives twice, or an older one is typed in late', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const c = await makeCaseWithRespondent(tx);
      const live = await svc.openForNotice(tx, ctx, chaseFor(c), 1, at('2026-12-02'));
      for (const [no, day] of [[1, '2026-12-02'], [2, '2026-12-02'], [2, '2026-10-16']] as const) {
        const again = await svc.openForNotice(tx, ctx, chaseFor(c), no, at(day));
        expect(again).toMatchObject({ id: live.id, dueOn: live.dueOn, status: 'open' });
      }
      expect(await rungs(tx, c.caseFileId)).toHaveLength(1);
    });
  });

  it('answers the reminder that said a notice was owed, and gives the letter its full period', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const c = await makeCaseWithRespondent(tx);
      await svc.openForNotice(tx, ctx, chaseFor(c), 1, DAY0);
      // The tick asks for the second notice: a rung due the day it is raised.
      await svc.tick(tx, ctx, at('2026-10-05'));
      const [owed] = await svc.liveForCase(tx, ctx, c.caseFileId);
      expect(owed).toMatchObject({ escalationLevel: 1, dueOn: '2026-10-05' });

      const sent = await svc.openForNotice(tx, ctx, chaseFor(c), 2, at('2026-10-05'));
      expect(sent).toMatchObject({ escalationLevel: 1, dueOn: sevenDaysFrom('2026-10-05') });
      // The tick's own words are not carried on: this is a new letter, not an unlogged reply.
      expect(sent.title).toBe('Dr A. Test to send an explanation');
      // Not chased again until the new date and the grace gap have both gone by.
      expect((await svc.tick(tx, ctx, at(sent.dueOn))).escalated).toBe(0);
      expect((await svc.liveForCase(tx, ctx, c.caseFileId)).map((f) => f.id)).toEqual([sent.id]);
    });
  });

  it('still ends in one proposal after the third notice, and never before it', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const c = await makeCaseWithRespondent(tx);
      await svc.openForNotice(tx, ctx, chaseFor(c), 1, DAY0);
      await svc.openForNotice(tx, ctx, chaseFor(c), 2, at('2026-10-05'));
      const third = await svc.openForNotice(tx, ctx, chaseFor(c), 3, at('2026-10-26'));
      expect(third.escalationLevel).toBe(2);

      expect(await svc.tick(tx, ctx, at(third.dueOn))).toMatchObject({ escalated: 0, proposals: 0 });
      expect(await svc.tick(tx, ctx, at('2026-12-01'))).toMatchObject({ escalated: 0, proposals: 1 });
      const live = await svc.liveForCase(tx, ctx, c.caseFileId);
      expect(live.map((f) => f.stage)).toEqual(['propose_ex_parte']);
    });
  });

  it('restarts a snoozed chase as an open one', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const c = await makeCaseWithRespondent(tx);
      const first = await svc.openForNotice(tx, ctx, chaseFor(c), 1, DAY0);
      await svc.snooze(tx, ctx, { followUpId: first.id, until: '2026-12-20' });
      const second = await svc.openForNotice(tx, ctx, chaseFor(c), 2, at('2026-10-05'));
      expect(second).toMatchObject({ status: 'open', snoozedUntil: null });
      expect((await svc.liveForCase(tx, ctx, c.caseFileId)).map((f) => f.id)).toEqual([second.id]);
    });
  });
});

describe('resuming a held case', () => {
  it('moves each due date on by the days held, counting from when the reminder opened if later', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseFileId = await makeCase(tx);
      const before = await svc.open(tx, ctx, { stage: 'ad_hoc', caseFileId, waitingOnKind: 'council_officer', title: 'Opened before the hold' }, DAY0);
      // Held on 15 September; this one opened on the 20th, during the hold.
      const during = await svc.open(
        tx, ctx,
        { stage: 'await_patient_docs', caseFileId, waitingOnKind: 'complainant' },
        at('2026-09-20'),
      );
      const statutory = await svc.open(
        tx, ctx,
        { stage: 'await_order_despatch', caseFileId, waitingOnKind: 'council_officer' },
        DAY0,
      );
      await tx.execute(sql`UPDATE follow_up SET is_statutory = true WHERE id = ${statutory.id}::uuid`);

      const moved = await svc.shiftForHold(tx, ctx, {
        caseFileId,
        heldSince: at('2026-09-15'),
        resumedAt: at('2026-09-25'),
      });
      expect(moved).toBe(2);

      const rows = await tx.execute<{ id: string; due_on: string }>(sql`
        SELECT id, due_on::text FROM follow_up WHERE id IN (${before.id}::uuid, ${during.id}::uuid, ${statutory.id}::uuid)`);
      const due = new Map(rows.rows.map((r) => [r.id, r.due_on]));
      const plus = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
      expect(due.get(before.id)).toBe(plus(before.dueOn, 10)); // 15th to 25th
      expect(due.get(during.id)).toBe(plus(during.dueOn, 5)); // 20th to 25th
      expect(due.get(statutory.id)).toBe(statutory.dueOn); // the law's clock does not stop
    });
  });
});

describe('the no-next-step invariant', () => {
  it('flags an open case that nobody is chasing', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      const swept = await svc.sweepNoNextStep(tx, ctx, DAY0);
      expect(swept.flagged).toBeGreaterThanOrEqual(1);

      const live = await svc.liveForCase(tx, ctx, caseId);
      expect(live.map((f) => f.stage)).toContain('no_next_step');
      expect(live[0]!.title).toMatch(/no next step/i);
    });
  });

  it('does not flag a case that already has a live follow-up', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      await svc.open(
        tx,
        ctx,
        { stage: 'await_patient_docs', caseFileId: caseId, waitingOnKind: 'complainant' },
        DAY0,
      );
      await svc.sweepNoNextStep(tx, ctx, DAY0);
      const live = await svc.liveForCase(tx, ctx, caseId);
      expect(live.map((f) => f.stage)).not.toContain('no_next_step');
    });
  });

  it('clears the flag once a real next step appears', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      await svc.sweepNoNextStep(tx, ctx, DAY0);
      expect((await svc.liveForCase(tx, ctx, caseId)).map((f) => f.stage)).toContain(
        'no_next_step',
      );

      await svc.open(
        tx,
        ctx,
        { stage: 'await_patient_docs', caseFileId: caseId, waitingOnKind: 'complainant' },
        DAY0,
      );
      const swept = await svc.sweepNoNextStep(tx, ctx, DAY0);
      expect(swept.cleared).toBeGreaterThanOrEqual(1);
      expect((await svc.liveForCase(tx, ctx, caseId)).map((f) => f.stage)).not.toContain(
        'no_next_step',
      );
    });
  });

  it('leaves closed and on-hold cases alone', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const held = await makeCase(tx);
      await tx.execute(sql`
        UPDATE case_file SET on_hold = true, hold_reason = 'sub judice', held_since = now()
        WHERE id = ${held}::uuid
      `);
      await svc.sweepNoNextStep(tx, ctx, DAY0);
      expect(await svc.liveForCase(tx, ctx, held)).toHaveLength(0);
    });
  });
});

describe('the nightly repair of closed cases', () => {
  const NOW = new Date('2026-10-01T03:30:00Z');

  it('stops what an older closure left live, once, and nothing else', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const open = (caseFileId: string, stage: 'ad_hoc' | 'await_patient_docs', dedupeSuffix?: string) =>
        svc.open(
          tx,
          ctx,
          { stage, caseFileId, waitingOnKind: stage === 'ad_hoc' ? 'council_officer' : 'complainant', dedupeSuffix },
          DAY0,
        );

      // Closed by its state: a live task, a snoozed reminder, and one the officer dismissed.
      const closed = await makeCase(tx);
      const task = await open(closed, 'ad_hoc', 'task');
      const docs = await open(closed, 'await_patient_docs');
      await svc.snooze(tx, ctx, { followUpId: docs.id, until: '2026-12-31' });
      const dismissed = await open(closed, 'ad_hoc', 'dismissed');
      await svc.dismiss(tx, ctx, { followUpId: dismissed.id, reason: 'Done by phone' });
      // Closed by its closing date alone.
      const dated = await makeCase(tx);
      const datedTask = await open(dated, 'ad_hoc');
      // An open case, and an RTI application about the closed one: neither is touched.
      const stillOpen = await makeCase(tx);
      const openTask = await open(stillOpen, 'ad_hoc');
      const { rtiRequestId } = await new RtiService().receive(tx, ctx, {
        receivedOn: '2026-09-15',
        receivedVia: 'post',
        applicantName: 'Mr Test Applicant',
        requestText: 'Copies of the file of this complaint.',
        applicationFeeReceived: true,
        caseFileIds: [closed],
      });
      await closeByHand(tx, closed, 'state');
      await closeByHand(tx, dated, 'date-only');

      const rowsOf = async (where: SQL) =>
        (
          await tx.execute<{
            id: string;
            status: string;
            satisfied_at: Date | null;
            satisfied_by: string | null;
            resolution_note: string | null;
          }>(sql`SELECT id, status::text AS status, satisfied_at, satisfied_by, resolution_note
                 FROM follow_up WHERE ${where} ORDER BY id`)
        ).rows;
      const dismissedBefore = await rowsOf(sql`id = ${dismissed.id}::uuid`);
      const rtiBefore = await rowsOf(sql`rti_request_id = ${rtiRequestId}::uuid`);
      expect(rtiBefore.filter((x) => x.status === 'open').length).toBeGreaterThan(0);

      // The reset before each test leaves nothing else live in this council.
      expect(await svc.stopOnClosedCases(tx, ctx, NOW)).toBe(3);

      for (const row of await rowsOf(sql`id IN (${task.id}::uuid, ${docs.id}::uuid, ${datedTask.id}::uuid)`)) {
        expect(row.status).toBe('superseded');
        expect(row.resolution_note).toBe(CLOSURE_NOTE);
        // Dated when it really stopped, and by nobody: the system did it.
        expect(new Date(row.satisfied_at!).toISOString()).toBe(NOW.toISOString());
        expect(row.satisfied_by).toBeNull();
      }
      expect(await rowsOf(sql`id = ${dismissed.id}::uuid`)).toEqual(dismissedBefore);
      expect(await rowsOf(sql`rti_request_id = ${rtiRequestId}::uuid`)).toEqual(rtiBefore);
      expect((await svc.liveForCase(tx, ctx, stillOpen)).map((f) => f.id)).toEqual([openTask.id]);

      // An invariant, not a one-off: run again, there is nothing left to stop. The sweep
      // that follows it each night must not raise a "no next step" flag on either closed
      // case, or the two would stop and raise it again every night.
      await svc.sweepNoNextStep(tx, ctx, NOW);
      expect(await svc.liveForCase(tx, ctx, closed)).toEqual([]);
      expect(await svc.liveForCase(tx, ctx, dated)).toEqual([]);
      expect(await svc.stopOnClosedCases(tx, ctx, NOW)).toBe(0);
    });
  });
});

describe('satisfying and dismissing', () => {
  it('records which contact event satisfied the follow-up', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      const f = await svc.open(
        tx,
        ctx,
        { stage: 'await_patient_docs', caseFileId: caseId, waitingOnKind: 'complainant' },
        DAY0,
      );

      const contact = await tx.execute<{ id: string }>(sql`
        INSERT INTO contact_event (council_id, case_file_id, channel, direction, summary, occurred_at)
        VALUES (${councilId}::uuid, ${caseId}::uuid, 'email'::contact_channel,
                'in'::contact_direction, 'Bills and prescriptions received', now())
        RETURNING id
      `);

      await svc.satisfy(tx, ctx, {
        followUpId: f.id,
        contactEventId: contact.rows[0]!.id,
        note: 'documents complete',
      });

      expect(await svc.liveForCase(tx, ctx, caseId)).toHaveLength(0);
      const row = await tx.execute<{ satisfied_by_contact_event_id: string }>(
        sql`SELECT satisfied_by_contact_event_id FROM follow_up WHERE id = ${f.id}::uuid`,
      );
      // "How do we know they replied?" has an answer that points at a record.
      expect(row.rows[0]!.satisfied_by_contact_event_id).toBe(contact.rows[0]!.id);
    });
  });

  it('refuses to dismiss without a reason', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      const f = await svc.open(
        tx,
        ctx,
        { stage: 'await_patient_docs', caseFileId: caseId, waitingOnKind: 'complainant' },
        DAY0,
      );
      await expect(svc.dismiss(tx, ctx, { followUpId: f.id, reason: '  ' })).rejects.toThrow(
        /requires a reason/i,
      );
      await expect(
        svc.dismiss(tx, ctx, { followUpId: f.id, reason: 'complainant withdrew by phone' }),
      ).resolves.toBeUndefined();
    });
  });

  it('refuses done, snooze and drop on a reminder that has ended, and leaves it as it ended', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      const chase = await svc.open(
        tx,
        ctx,
        { stage: 'ad_hoc', caseFileId: caseId, waitingOnKind: 'council_officer', title: 'Ring the clinic' },
        DAY0,
      );
      // Follow-ups is open in one tab; in another the case is closed, backdated.
      const CLOSED_ON = new Date('2026-09-25T06:00:00Z');
      await closeByHand(tx, caseId);
      expect(await svc.stopForClosedCase(tx, ctx, { caseFileId: caseId, at: CLOSED_ON })).toBe(1);

      const rowOf = async () =>
        (
          await tx.execute(sql`SELECT status::text AS status, satisfied_at, satisfied_by, resolution_note,
                                      snoozed_until, snooze_count
                               FROM follow_up WHERE id = ${chase.id}::uuid`)
        ).rows[0];
      const stopped = await rowOf();
      expect(stopped).toMatchObject({ status: 'superseded', satisfied_by: officer, resolution_note: CLOSURE_NOTE });

      // The buttons on the Follow-ups page left open since. Snooze would make it live again
      // on a closed case; Done and Drop would write over the closure's date, officer and note.
      const ended = { status: 409, message: expect.stringMatching(/already ended/) };
      await expect(svc.snooze(tx, ctx, { followUpId: chase.id, until: '2026-12-10' })).rejects.toMatchObject(ended);
      await expect(svc.satisfy(tx, ctx, { followUpId: chase.id, note: 'Rang them' })).rejects.toMatchObject(ended);
      await expect(svc.dismiss(tx, ctx, { followUpId: chase.id, reason: 'Not needed' })).rejects.toMatchObject(ended);

      expect(await rowOf()).toEqual(stopped);
      expect(await svc.liveForCase(tx, ctx, caseId)).toEqual([]);

      // A live reminder, snoozed or not, still takes all three.
      const other = await makeCase(tx);
      const open = (dedupeSuffix: string) =>
        svc.open(tx, ctx, { stage: 'ad_hoc', caseFileId: other, waitingOnKind: 'council_officer', dedupeSuffix }, DAY0);
      const a = await open('a');
      await svc.snooze(tx, ctx, { followUpId: a.id, until: '2026-10-15' });
      await svc.snooze(tx, ctx, { followUpId: a.id, until: '2026-10-20' });
      await svc.satisfy(tx, ctx, { followUpId: a.id, note: 'Done' });
      const b = await open('b');
      await svc.dismiss(tx, ctx, { followUpId: b.id, reason: 'Not needed' });
      expect(await svc.liveForCase(tx, ctx, other)).toEqual([]);
    });
  });

  it('lets the software mark done only what is still live, without refusing what has ended', async () => {
    // Filing a reply, or entering a despatch number, marks done the reminders it has just
    // read as live. One that ended in between (Done in another tab, the case closed) must
    // not roll back the filing: it is left exactly as it ended, and the answer is false.
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      const open = (dedupeSuffix: string) =>
        svc.open(tx, ctx, { stage: 'ad_hoc', caseFileId: caseId, waitingOnKind: 'council_officer', dedupeSuffix }, DAY0);
      const ended = await open('ended');
      await svc.satisfy(tx, ctx, { followUpId: ended.id, note: 'Done by hand' });
      const before = (
        await tx.execute(sql`SELECT status::text AS status, satisfied_at, resolution_note
                             FROM follow_up WHERE id = ${ended.id}::uuid`)
      ).rows[0];

      expect(await svc.satisfyIfLive(tx, ctx, { followUpId: ended.id, note: 'Answered by mail' })).toBe(false);
      expect(
        (
          await tx.execute(sql`SELECT status::text AS status, satisfied_at, resolution_note
                               FROM follow_up WHERE id = ${ended.id}::uuid`)
        ).rows[0],
      ).toEqual(before);

      const snoozed = await open('snoozed');
      await svc.snooze(tx, ctx, { followUpId: snoozed.id, until: '2026-10-15' });
      expect(await svc.satisfyIfLive(tx, ctx, { followUpId: snoozed.id, note: 'Answered by mail' })).toBe(true);
      expect(await svc.liveForCase(tx, ctx, caseId)).toEqual([]);
    });
  });

  it('supersedes the right stages when a case moves on', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const caseId = await makeCase(tx);
      await svc.open(
        tx,
        ctx,
        { stage: 'await_patient_docs', caseFileId: caseId, waitingOnKind: 'complainant' },
        DAY0,
      );
      await svc.open(
        tx,
        ctx,
        { stage: 'ad_hoc', caseFileId: caseId, waitingOnKind: 'council_officer' },
        DAY0,
      );

      const n = await svc.supersede(tx, ctx, {
        caseFileId: caseId,
        stages: ['await_patient_docs'],
      });
      expect(n).toBe(1);

      const live = await svc.liveForCase(tx, ctx, caseId);
      expect(live.map((f) => f.stage)).toEqual(['ad_hoc']);
    });
  });
});
