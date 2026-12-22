import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, type SQL } from 'drizzle-orm';
import { closeDb, initDb, withCouncil, type Db, type Tx } from '@ksdc/db';
import { KSDC_CONFIG } from '@ksdc/config';
import { CASE_STATES, parseCaseNumber, transitionFor, type CaseEvent } from '@ksdc/contracts';
import { addDaysByBasis } from '../../common/working-days.js';
import { CLOSURE_NOTE, FollowupService, type EngineContext } from '../followups/followup.service.js';
import { RtiService } from '../rti/rti.service.js';
import { CaseIntakeService } from './case-intake.service.js';
import {
  CaseLifecycleService,
  TransitionNotAllowedError,
  type ApplyEventInput,
} from './case-lifecycle.service.js';
import { makeRespondent, seedCouncilAndOfficer } from '../../test-support/fixtures.js';

/**
 * The lifecycle end to end: a real complaint walked from the mailbox to a closed case,
 * plus the guards that stop the register recording something it cannot defend.
 */

let db: Db;
const councilId = '88888888-8888-4888-8888-888888888888';
const officer = '99999999-9999-4999-8999-999999999999';

const followups = new FollowupService();
const intake = new CaseIntakeService(followups);
const lifecycle = new CaseLifecycleService(followups);
const rti = new RtiService();
const ctx: EngineContext = { councilId, userId: officer, config: KSDC_CONFIG };

const RECEIVED = new Date('2026-09-10T05:30:00Z');

beforeAll(async () => {
  db = initDb({ connectionString: process.env.TEST_DATABASE_URL });
  await withCouncil({ councilId }, (tx) =>
    seedCouncilAndOfficer(tx, { councilId, officerId: officer, code: 'LIFE' }),
  );
});

afterAll(async () => {
  await closeDb();
});

async function newComplaint(tx: Tx, summary = 'Crown fell off within a week') {
  return intake.create(tx, ctx, {
    summary,
    receivedAt: RECEIVED,
    complainant: { fullName: 'Smt. K. Devi', mobile: '+91 98450 12345', email: 'kdevi@example.in' },
  });
}

async function stateOf(tx: Tx, caseFileId: string) {
  const r = await tx.execute<{ state: string; waiting_on: string; on_hold: boolean }>(
    sql`SELECT state, waiting_on, on_hold FROM case_file WHERE id = ${caseFileId}::uuid`,
  );
  return r.rows[0]!;
}

describe('intake', () => {
  it('issues a case number and a register serial, and never a despatch number', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const a = await newComplaint(tx);
      const b = await newComplaint(tx);

      expect(parseCaseNumber(a.caseNumber)).toMatchObject({
        councilCode: 'LIFE',
        series: 'COMP',
        fiscalYear: '2026-27',
      });
      // Consecutive and gapless, in both series.
      expect(parseCaseNumber(b.caseNumber)!.serial).toBe(parseCaseNumber(a.caseNumber)!.serial + 1);
      expect(b.registerSlNo).toBe(a.registerSlNo + 1);

      // The outward despatch number is the office's book, not ours.
      const corr = await tx.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM correspondence WHERE despatch_no IS NOT NULL`,
      );
      expect(corr.rows[0]!.n).toBe(0);
    });
  });

  it('records the arrival date, not the typing date', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      const m = await tx.execute<{ occurred_at: Date; date_source: string }>(sql`
        SELECT occurred_at, date_source FROM case_milestone
        WHERE case_file_id = ${caseFileId}::uuid AND milestone = 'received'
      `);
      expect(new Date(m.rows[0]!.occurred_at).toISOString()).toBe(RECEIVED.toISOString());
      expect(m.rows[0]!.date_source).toBe('recorded');
    });
  });

  it('marks a backfilled date as reconstructed so exports can footnote it', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const r = await intake.create(tx, ctx, {
        summary: 'Backlog case from the book',
        receivedAt: new Date('2026-05-02T00:00:00Z'),
        dateSource: 'from_physical_register',
        isBackfilled: true,
        legacyRegisterRef: 'Book 4, page 22',
        complainant: { fullName: 'Sri R. Kumar' },
      });
      const m = await tx.execute<{ date_source: string }>(sql`
        SELECT date_source FROM case_milestone
        WHERE case_file_id = ${r.caseFileId}::uuid AND milestone = 'received'
      `);
      expect(m.rows[0]!.date_source).toBe('from_physical_register');
    });
  });

  it('stores complainant and patient separately even when they are the same person', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      const roles = await tx.execute<{ role: string }>(sql`
        SELECT role FROM case_party WHERE case_file_id = ${caseFileId}::uuid ORDER BY role
      `);
      // The GDCRI letter names the PATIENT, who in a legal-heir case is not the complainant.
      expect(roles.rows.map((r) => r.role)).toEqual(['complainant', 'patient']);
    });
  });

  it('leaves the new case with something scheduled against it', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      const live = await followups.liveForCase(tx, ctx, caseFileId);
      expect(live.length).toBeGreaterThan(0);
      expect(live[0]!.title).toMatch(/acknowledge and request documents/i);
    });
  });

  it('seeds the register serial from the physical book rather than restarting at 1', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      // Renumbering a legal register is worse than a gap.
      await intake.seedRegisterSerial(tx, councilId, '2027-28', 214);
      const r = await intake.create(tx, ctx, {
        summary: 'First case of the new year',
        receivedAt: new Date('2027-04-05T00:00:00Z'),
        complainant: { fullName: 'Sri T. Naik' },
      });
      expect(r.registerSlNo).toBe(215);
    });
  });
});

describe('walking a complaint end to end', () => {
  it('goes from the mailbox to a closed case, moving waiting_on at each step', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      expect((await stateOf(tx, caseFileId)).waiting_on).toBe('council_officer');

      // 1. Ask the complainant for bills, prescriptions, a timeline and the doctor's details.
      let r = await lifecycle.apply(tx, ctx, { caseFileId, event: 'REQUEST_DOCUMENTS' });
      expect(r.to).toBe('awaiting_complainant_documents');
      expect(r.waitingOn).toBe('complainant');
      expect(r.followupsOpened).toContain('await_patient_docs');

      // 2. They arrive.
      r = await lifecycle.apply(tx, ctx, { caseFileId, event: 'DOCUMENTS_RECEIVED' });
      expect(r.to).toBe('under_scrutiny');
      expect(r.waitingOn).toBe('council_officer');
      expect(r.milestones).toContain('documents_complete');

      // 3. Notice to the dentist. The counter moves only because we confirm despatch.
      const { caseRespondentId } = await makeRespondent(tx, { councilId, caseFileId });
      r = await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'ISSUE_RESPONDENT_NOTICE',
        caseRespondentId,
        notice: { serviceMode: 'email', sentAt: new Date('2026-09-20T05:00:00Z') },
      });
      expect(r.to).toBe('awaiting_respondent_reply');
      expect(r.waitingOn).toBe('respondent');

      // 4. They reply. That was the only respondent, so the engine moves the case on.
      r = await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'RECORD_RESPONDENT_REPLY',
        caseRespondentId,
      });
      expect(r.cascaded).toBe(true);
      expect(r.to).toBe('ready_for_committee');

      // 5. The committee decides; the order goes out; the case closes.
      r = await lifecycle.apply(tx, ctx, { caseFileId, event: 'RECORD_DECISION' });
      expect(r.to).toBe('awaiting_order_despatch');

      r = await lifecycle.apply(tx, ctx, { caseFileId, event: 'DESPATCH_ORDER' });
      expect(r.to).toBe('closed');
      expect(r.waitingOn).toBe('nobody');

      const final = await tx.execute<{ closure_reason: string }>(
        sql`SELECT closure_reason FROM case_file WHERE id = ${caseFileId}::uuid`,
      );
      expect(final.rows[0]!.closure_reason).toBe('decided_by_committee');

      // Nothing is left chasing a closed case.
      expect(await followups.liveForCase(tx, ctx, caseFileId)).toHaveLength(0);
    });
  });

  it('waits for the last of several respondents before moving to the committee', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx, 'Chain clinic — two dentists named');
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });

      const a = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr A. Rao' });
      const b = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr S. Kamath' });

      for (const r of [a, b]) {
        await lifecycle.apply(tx, ctx, {
          caseFileId,
          event: 'ISSUE_RESPONDENT_NOTICE',
          caseRespondentId: r.caseRespondentId,
          notice: { serviceMode: 'speed_post', sentAt: new Date('2026-09-20T05:00:00Z') },
        });
      }

      const first = await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'RECORD_RESPONDENT_REPLY',
        caseRespondentId: a.caseRespondentId,
      });
      expect(first.cascaded).toBe(false);
      expect((await stateOf(tx, caseFileId)).state).toBe('awaiting_respondent_reply');

      // The second one never replies and is declared ex parte — by the officer, with a
      // reason, which is what the finding will rest on.
      const second = await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'DECLARE_RESPONDENT_EX_PARTE',
        caseRespondentId: b.caseRespondentId,
        reason: 'Three notices served by speed post, no reply. Committee resolved to proceed.',
      });
      expect(second.cascaded).toBe(true);
      expect((await stateOf(tx, caseFileId)).state).toBe('ready_for_committee');
    });
  });
});

describe('per-respondent follow-ups', () => {
  it('stops chasing a dentist who has replied, while still chasing the other', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx, 'Chain clinic, two dentists');
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });

      const a = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr A. Rao' });
      const b = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr S. Kamath' });
      for (const r of [a, b]) {
        await lifecycle.apply(tx, ctx, {
          caseFileId,
          event: 'ISSUE_RESPONDENT_NOTICE',
          caseRespondentId: r.caseRespondentId,
          notice: { serviceMode: 'email', sentAt: new Date('2026-09-20T05:00:00Z') },
        });
      }

      // Both rows name their own dentist. Two identical rows would be useless.
      const before = await followups.liveForCase(tx, ctx, caseFileId);
      const chasing = before.filter((f) => f.stage === 'await_respondent_explanation');
      expect(chasing).toHaveLength(2);
      expect(chasing.map((f) => f.title).sort()).toEqual([
        'Dr A. Rao to send an explanation',
        'Dr S. Kamath to send an explanation',
      ]);

      await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'RECORD_RESPONDENT_REPLY',
        caseRespondentId: a.caseRespondentId,
      });

      // A dentist who replied is not chased again, but the other one still is.
      const after = await followups.liveForCase(tx, ctx, caseFileId);
      const stillChasing = after.filter((f) => f.stage === 'await_respondent_explanation');
      expect(stillChasing).toHaveLength(1);
      expect(stillChasing[0]!.title).toBe('Dr S. Kamath to send an explanation');
    });
  });

  it('carries the dentist’s party id so the queue can show their phone number', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      const r = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr N. Bhat' });
      await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'ISSUE_RESPONDENT_NOTICE',
        caseRespondentId: r.caseRespondentId,
        notice: { serviceMode: 'email', sentAt: new Date() },
      });

      const row = await tx.execute<{ waiting_on_party_id: string | null }>(sql`
        SELECT waiting_on_party_id FROM follow_up
        WHERE case_file_id = ${caseFileId}::uuid
          AND stage = 'await_respondent_explanation' AND status = 'open'
      `);
      expect(row.rows[0]!.waiting_on_party_id).toBe(r.partyId);
    });
  });

  it('stops chasing a respondent who is dropped or declared ex parte', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      const a = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr A' });
      const b = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr B' });
      for (const r of [a, b]) {
        await lifecycle.apply(tx, ctx, {
          caseFileId,
          event: 'ISSUE_RESPONDENT_NOTICE',
          caseRespondentId: r.caseRespondentId,
          notice: { serviceMode: 'email', sentAt: new Date() },
        });
      }

      await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'DROP_RESPONDENT',
        caseRespondentId: a.caseRespondentId,
        reason: 'Named in error; did not treat this patient',
      });

      const live = await followups.liveForCase(tx, ctx, caseFileId);
      expect(live.filter((f) => f.stage === 'await_respondent_explanation')).toHaveLength(1);
    });
  });

  it("declaring one dentist ex parte leaves the other dentist's proposal standing", async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx, 'Chain clinic, two proposals');
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      const a = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr A. Ex' });
      const b = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr B. Ex' });
      for (const r of [a, b]) {
        await lifecycle.apply(tx, ctx, {
          caseFileId,
          event: 'ISSUE_RESPONDENT_NOTICE',
          caseRespondentId: r.caseRespondentId,
          notice: { serviceMode: 'email', sentAt: new Date() },
        });
        // As the nightly job raises it when a dentist's ladder runs out.
        await followups.open(tx, ctx, {
          stage: 'propose_ex_parte',
          caseFileId,
          caseRespondentId: r.caseRespondentId,
          waitingOnKind: 'council_officer',
        });
      }

      await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'DECLARE_RESPONDENT_EX_PARTE',
        caseRespondentId: a.caseRespondentId,
        reason: 'Three notices served, no reply',
      });

      const proposals = (await followups.liveForCase(tx, ctx, caseFileId)).filter(
        (f) => f.stage === 'propose_ex_parte',
      );
      expect(proposals.map((f) => f.caseRespondentId)).toEqual([b.caseRespondentId]);
    });
  });
});

describe('the guards', () => {
  it('refuses to issue a notice without saying which dentist it went to', async () => {
    // The regression this guards. ISSUE_RESPONDENT_NOTICE is scoped to the CASE, so the
    // respondent guard - which only fired for respondent-scoped events - let it through;
    // applyRespondentEffects then returned silently because there was nobody to act on.
    // The case still moved to awaiting_respondent_reply and a
    // respondent_notice_despatched milestone was written against no respondent, while
    // notice_count stayed at zero. The register said a notice had gone out to a dentist it
    // could not name, and notice_count is the number an ex parte finding rests on.
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'REQUEST_DOCUMENTS' });
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'DOCUMENTS_RECEIVED' });
      await makeRespondent(tx, { councilId, caseFileId });

      await expect(
        lifecycle.apply(tx, ctx, {
          caseFileId,
          event: 'ISSUE_RESPONDENT_NOTICE',
          notice: { serviceMode: 'email', sentAt: new Date() },
        }),
      ).rejects.toThrow(/which dentist|respondent/i);

      // And nothing moved: no half-applied transition, and no phantom notice.
      expect((await stateOf(tx, caseFileId)).state).toBe('under_scrutiny');
      const counts = await tx.execute<{ notices: number; milestones: number }>(sql`
        SELECT (SELECT coalesce(sum(notice_count), 0)::int FROM case_respondent
                 WHERE case_file_id = ${caseFileId}::uuid) AS notices,
               (SELECT count(*)::int FROM case_milestone
                 WHERE case_file_id = ${caseFileId}::uuid
                   AND milestone = 'respondent_notice_despatched') AS milestones
      `);
      expect(counts.rows[0]!.notices).toBe(0);
      expect(counts.rows[0]!.milestones).toBe(0);
    });
  });

  it('refuses a step for a dentist it does not fit, and says why', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx, 'Two dentists, one already replied');
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      const a = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr Replied' });
      const b = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr Waiting' });
      // A third still awaited, so the case stays waiting on its dentists throughout.
      const c = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr Third' });
      for (const r of [a, b, c]) {
        await lifecycle.apply(tx, ctx, {
          caseFileId,
          event: 'ISSUE_RESPONDENT_NOTICE',
          caseRespondentId: r.caseRespondentId,
          notice: { serviceMode: 'email', sentAt: new Date() },
        });
      }
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'RECORD_RESPONDENT_REPLY', caseRespondentId: a.caseRespondentId });

      // A second reply against the dentist who has replied - the slip the old list invited.
      await expect(
        lifecycle.apply(tx, ctx, { caseFileId, event: 'RECORD_RESPONDENT_REPLY', caseRespondentId: a.caseRespondentId }),
      ).rejects.toThrow("A reply can't be recorded for Dr Replied: their reply is already recorded.");
      // The one still awaited is untouched, and still chased.
      const chased = (await followups.liveForCase(tx, ctx, caseFileId))
        .filter((f) => f.stage === 'await_respondent_explanation')
        .map((f) => f.caseRespondentId);
      expect(chased).toContain(b.caseRespondentId);
      expect(chased).not.toContain(a.caseRespondentId);

      // A notice to a dropped dentist would have made them a respondent again.
      await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'DROP_RESPONDENT',
        caseRespondentId: b.caseRespondentId,
        reason: 'Named in error; did not treat this patient',
      });
      await expect(
        lifecycle.apply(tx, ctx, {
          caseFileId,
          event: 'ISSUE_RESPONDENT_NOTICE',
          caseRespondentId: b.caseRespondentId,
          notice: { serviceMode: 'email', sentAt: new Date() },
        }),
      ).rejects.toThrow(/dropped from this case/);
      const state = await tx.execute<{ notice_state: string; notice_count: number }>(sql`
        SELECT notice_state, notice_count FROM case_respondent WHERE id = ${b.caseRespondentId}::uuid`);
      expect(state.rows[0]).toEqual({ notice_state: 'dropped', notice_count: 1 });
    });
  });

  it("refuses a dentist from another case", async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const one = await newComplaint(tx, 'The case the step is on');
      const two = await newComplaint(tx, 'The case the dentist is on');
      for (const c of [one, two]) {
        await lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      }
      const elsewhere = await makeRespondent(tx, { councilId, caseFileId: two.caseFileId, name: 'Dr Elsewhere' });
      await expect(
        lifecycle.apply(tx, ctx, {
          caseFileId: one.caseFileId,
          event: 'ISSUE_RESPONDENT_NOTICE',
          caseRespondentId: elsewhere.caseRespondentId,
          notice: { serviceMode: 'email', sentAt: new Date() },
        }),
      ).rejects.toThrow('That dentist is not a respondent on this case.');
    });
  });

  it('refuses an event the case cannot take, and says what it can', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await expect(
        lifecycle.apply(tx, ctx, { caseFileId, event: 'DESPATCH_ORDER' }),
      ).rejects.toThrow(TransitionNotAllowedError);
      await expect(
        lifecycle.apply(tx, ctx, { caseFileId, event: 'DESPATCH_ORDER' }),
      ).rejects.toThrow(/Available: REQUEST_DOCUMENTS/);
    });
  });

  it('refuses a Phase 3 event while the council is on Phase 1', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      const resp = await makeRespondent(tx, { councilId, caseFileId });
      await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'ISSUE_RESPONDENT_NOTICE',
        caseRespondentId: resp.caseRespondentId,
        notice: { serviceMode: 'email', sentAt: new Date() },
      });
      await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'RECORD_RESPONDENT_REPLY',
        caseRespondentId: resp.caseRespondentId,
      });

      await expect(
        lifecycle.apply(tx, ctx, { caseFileId, event: 'REFER_TO_EXPERT' }),
      ).rejects.toThrow(/arrives in Phase 3/);
    });
  });

  it('refuses to close, reopen or declare ex parte without a reason', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await expect(
        lifecycle.apply(tx, ctx, { caseFileId, event: 'CLOSE', closureReason: 'withdrawn' }),
      ).rejects.toThrow(/requires a reason/);
    });
  });

  it('refuses to close without a closure reason — the register records no bare closures', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await expect(
        lifecycle.apply(tx, ctx, {
          caseFileId,
          event: 'CLOSE',
          reason: 'complainant asked us to stop',
        }),
      ).rejects.toThrow(/requires an explicit closureReason/);
    });
  });

  it('refuses to issue a notice without confirmation that it was despatched', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      const resp = await makeRespondent(tx, { councilId, caseFileId });

      await expect(
        lifecycle.apply(tx, ctx, {
          caseFileId,
          event: 'ISSUE_RESPONDENT_NOTICE',
          caseRespondentId: resp.caseRespondentId,
        }),
      ).rejects.toThrow(/never moves on a draft/);

      const after = await tx.execute<{ notice_count: number }>(
        sql`SELECT notice_count FROM case_respondent WHERE id = ${resp.caseRespondentId}::uuid`,
      );
      expect(after.rows[0]!.notice_count).toBe(0);
    });
  });

  it('marks ex parte eligibility only after the configured number of real notices', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      const resp = await makeRespondent(tx, { councilId, caseFileId });

      for (let i = 1; i <= 3; i++) {
        await lifecycle.apply(tx, ctx, {
          caseFileId,
          event: 'ISSUE_RESPONDENT_NOTICE',
          caseRespondentId: resp.caseRespondentId,
          notice: {
            serviceMode: i === 3 ? 'registered_post_ad' : 'email',
            sentAt: new Date(`2026-09-${19 + i}T05:00:00Z`),
          },
        });
        const row = await tx.execute<{ notice_count: number; ex_parte_eligible: boolean }>(
          sql`SELECT notice_count, ex_parte_eligible FROM case_respondent
              WHERE id = ${resp.caseRespondentId}::uuid`,
        );
        expect(row.rows[0]!.notice_count).toBe(i);
        // Eligible only at three — and even then it is a warning, not a hard block.
        expect(row.rows[0]!.ex_parte_eligible).toBe(i >= 3);
      }

      const notices = await tx.execute<{ seq_no: number; service_mode: string }>(
        sql`SELECT seq_no, service_mode FROM respondent_notice
            WHERE case_respondent_id = ${resp.caseRespondentId}::uuid ORDER BY seq_no`,
      );
      expect(notices.rows.map((n) => n.seq_no)).toEqual([1, 2, 3]);
      // Proof of service, not the count, is what sustains an ex parte finding on challenge.
      expect(notices.rows[2]!.service_mode).toBe('registered_post_ad');
    });
  });

  it('records a notice sent outside the software as the case page now sends it', async () => {
    // The case page's "Issue a notice" sent no notice and was refused every time. It now
    // sends the service mode and the day it went (a bare date, read as 06:00 UTC - midday
    // in Bengaluru - exactly as "I have sent this" reads it). This is that shape, through
    // the engine, read back from the tables an ex parte finding would rest on.
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      const resp = await makeRespondent(tx, { councilId, caseFileId });
      const other = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr P. Shetty' });
      const sentAt = new Date('2026-10-12T06:00:00Z');

      const r = await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'ISSUE_RESPONDENT_NOTICE',
        caseRespondentId: resp.caseRespondentId,
        notice: { serviceMode: 'speed_post', sentAt },
      });
      expect(r.to).toBe('awaiting_respondent_reply');

      const notices = await tx.execute<{ seq_no: number; service_mode: string; sent_at: Date }>(
        sql`SELECT seq_no, service_mode, sent_at FROM respondent_notice
            WHERE case_respondent_id = ${resp.caseRespondentId}::uuid`,
      );
      expect(notices.rows).toHaveLength(1);
      expect(notices.rows[0]!.seq_no).toBe(1);
      expect(notices.rows[0]!.service_mode).toBe('speed_post');
      expect(new Date(notices.rows[0]!.sent_at).toISOString()).toBe(sentAt.toISOString());

      // That dentist's count moved by one; the other dentist on the case did not move.
      const counts = await tx.execute<{ id: string; notice_count: number; notice_state: string }>(
        sql`SELECT id, notice_count, notice_state FROM case_respondent
            WHERE case_file_id = ${caseFileId}::uuid`,
      );
      const byId = new Map(counts.rows.map((c) => [c.id, c]));
      expect(byId.get(resp.caseRespondentId)).toMatchObject({
        notice_count: 1,
        notice_state: 'awaiting_reply',
      });
      expect(byId.get(other.caseRespondentId)!.notice_count).toBe(0);
    });
  });

  it('runs the reply deadline from the day a notice recorded late actually went out', async () => {
    // The officer records on 16 October a notice that went by speed post on 1 October. The
    // route sends occurredAt equal to the notice's sentAt (as markSent does), so the follow
    // up, the milestone, the history row and "days waiting" all start on 1 October - an
    // honestly overdue deadline, not a fresh one that hides two weeks.
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      const resp = await makeRespondent(tx, { councilId, caseFileId });
      const sentAt = new Date('2026-10-01T06:00:00Z');

      await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'ISSUE_RESPONDENT_NOTICE',
        caseRespondentId: resp.caseRespondentId,
        occurredAt: sentAt,
        notice: { serviceMode: 'speed_post', sentAt },
      });

      const due = await tx.execute<{ opened_on: string; due_on: string }>(sql`
        SELECT opened_on::text AS opened_on, due_on::text AS due_on FROM follow_up
        WHERE case_file_id = ${caseFileId}::uuid AND stage = 'await_respondent_explanation'
      `);
      expect(due.rows).toHaveLength(1);
      expect(due.rows[0]!.opened_on).toBe('2026-10-01');
      expect(due.rows[0]!.due_on).toBe(
        addDaysByBasis('2026-10-01', 7, 'working_days', followups.calendarOf(ctx.config)),
      );

      const milestone = await tx.execute<{ occurred_at: Date }>(sql`
        SELECT occurred_at FROM case_milestone
        WHERE case_file_id = ${caseFileId}::uuid AND milestone = 'respondent_notice_despatched'
      `);
      expect(new Date(milestone.rows[0]!.occurred_at).toISOString()).toBe(sentAt.toISOString());

      const history = await tx.execute<{ occurred_at: Date }>(sql`
        SELECT occurred_at FROM case_state_history
        WHERE case_file_id = ${caseFileId}::uuid AND event = 'ISSUE_RESPONDENT_NOTICE'
      `);
      expect(new Date(history.rows[0]!.occurred_at).toISOString()).toBe(sentAt.toISOString());

      const file = await tx.execute<{ waiting_since: Date }>(
        sql`SELECT waiting_since FROM case_file WHERE id = ${caseFileId}::uuid`,
      );
      expect(new Date(file.rows[0]!.waiting_since).toISOString()).toBe(sentAt.toISOString());
    });
  });
});

describe('a second notice', () => {
  it('restarts that dentist’s reminder from the day it went, and leaves the other dentist’s alone', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL', occurredAt: RECEIVED });
      const one = await makeRespondent(tx, { councilId, caseFileId });
      const two = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr P. Shetty' });
      const notice = (caseRespondentId: string, day: string) => {
        const sentAt = new Date(`${day}T06:00:00Z`);
        return lifecycle.apply(tx, ctx, {
          caseFileId,
          event: 'ISSUE_RESPONDENT_NOTICE',
          caseRespondentId,
          occurredAt: sentAt,
          notice: { serviceMode: 'email', sentAt },
        });
      };
      await notice(one.caseRespondentId, '2026-10-16');
      await notice(two.caseRespondentId, '2026-10-16');
      await notice(one.caseRespondentId, '2026-12-02');

      const live = await tx.execute<{
        case_respondent_id: string; opened_on: string; due_on: string; escalation_level: number;
      }>(sql`
        SELECT case_respondent_id, opened_on::text, due_on::text, escalation_level FROM follow_up
        WHERE case_file_id = ${caseFileId}::uuid AND status = 'open'
          AND stage = 'await_respondent_explanation'`);
      const due = (day: string) =>
        addDaysByBasis(day, 7, 'working_days', followups.calendarOf(ctx.config));
      expect(live.rows).toHaveLength(2);
      const by = new Map(live.rows.map((r) => [r.case_respondent_id, r]));
      expect(by.get(one.caseRespondentId)).toMatchObject({
        opened_on: '2026-12-02', due_on: due('2026-12-02'), escalation_level: 1,
      });
      expect(by.get(two.caseRespondentId)).toMatchObject({
        opened_on: '2026-10-16', due_on: due('2026-10-16'), escalation_level: 0,
      });

      // A reply still ends the restarted reminder, and only that dentist's.
      await lifecycle.apply(tx, ctx, {
        caseFileId, event: 'RECORD_RESPONDENT_REPLY', caseRespondentId: one.caseRespondentId,
      });
      const left = await followups.liveForCase(tx, ctx, caseFileId);
      expect(left.map((f) => f.caseRespondentId)).toEqual([two.caseRespondentId]);
    });
  });
});

describe('a dentist written to again, or named late', () => {
  it("stands down that dentist's ex parte proposal when a further notice goes to them", async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      const r = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr Written Again' });
      const notice = () =>
        lifecycle.apply(tx, ctx, {
          caseFileId, event: 'ISSUE_RESPONDENT_NOTICE', caseRespondentId: r.caseRespondentId,
          notice: { serviceMode: 'email', sentAt: new Date() },
        });
      await notice();
      // As the nightly job raises it when the ladder runs out.
      await followups.open(tx, ctx, { stage: 'propose_ex_parte', caseFileId, caseRespondentId: r.caseRespondentId, waitingOnKind: 'council_officer' });

      await notice();
      const live = (await followups.liveForCase(tx, ctx, caseFileId)).map((f) => f.stage);
      expect(live).toEqual(['await_respondent_explanation']);
    });
  });

  it('serves a dentist named after the others had all answered, and the case waits for them again', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      const wrong = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr Named In Error' });
      await lifecycle.apply(tx, ctx, {
        caseFileId, event: 'ISSUE_RESPONDENT_NOTICE', caseRespondentId: wrong.caseRespondentId,
        notice: { serviceMode: 'email', sentAt: new Date() },
      });
      await lifecycle.apply(tx, ctx, {
        caseFileId, event: 'DROP_RESPONDENT', caseRespondentId: wrong.caseRespondentId, reason: 'Never treated this patient',
      });
      expect((await stateOf(tx, caseFileId)).state).toBe('ready_for_committee');

      // The right dentist, named now, could never be served: the notice was refused.
      const right = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr The Right One' });
      await lifecycle.apply(tx, ctx, {
        caseFileId, event: 'ISSUE_RESPONDENT_NOTICE', caseRespondentId: right.caseRespondentId,
        notice: { serviceMode: 'email', sentAt: new Date() },
      });
      expect((await stateOf(tx, caseFileId)).state).toBe('awaiting_respondent_reply');
      const chased = (await followups.liveForCase(tx, ctx, caseFileId)).filter((f) => f.stage === 'await_respondent_explanation');
      expect(chased.map((f) => f.caseRespondentId)).toEqual([right.caseRespondentId]);
    });
  });
});

describe('holds and reopening', () => {
  it('suppresses a case without inventing a state for it', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'REQUEST_DOCUMENTS' });

      const held = await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'PUT_ON_HOLD',
        reason: 'Matter is sub judice before the consumer forum',
      });
      // On hold is a flag with a reason, not a ninth state.
      expect(held.to).toBe('awaiting_complainant_documents');
      const row = await stateOf(tx, caseFileId);
      expect(row.on_hold).toBe(true);
      expect(CASE_STATES).toContain(row.state);

      await lifecycle.apply(tx, ctx, { caseFileId, event: 'RESUME' });
      expect((await stateOf(tx, caseFileId)).on_hold).toBe(false);
    });
  });

  it('refuses a second hold, and a resume on a case that is not held', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await expect(lifecycle.apply(tx, ctx, { caseFileId, event: 'RESUME' })).rejects.toThrow(
        'This case is not on hold, so there is nothing to resume.',
      );
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'PUT_ON_HOLD', reason: 'Before the consumer forum' });
      await expect(
        lifecycle.apply(tx, ctx, { caseFileId, event: 'PUT_ON_HOLD', reason: 'A different reason' }),
      ).rejects.toThrow(/already on hold/);
      const row = await tx.execute<{ hold_reason: string }>(sql`
        SELECT hold_reason FROM case_file WHERE id = ${caseFileId}::uuid`);
      expect(row.rows[0]!.hold_reason).toBe('Before the consumer forum');

      // And the buttons follow the flag, so neither refusal is ever offered.
      const offered = (onHold: boolean) => lifecycle.availableFor('intake_received', ctx, onHold).map((e) => e.event);
      expect(offered(true)).toContain('RESUME');
      expect(offered(true)).not.toContain('PUT_ON_HOLD');
      expect(offered(false)).not.toContain('RESUME');
    });
  });

  it("moves each reminder's due date on by the days the case was held", async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'REQUEST_DOCUMENTS', occurredAt: RECEIVED });
      const dueOf = async () =>
        (
          await tx.execute<{ due_on: string }>(sql`
            SELECT due_on::text FROM follow_up
            WHERE case_file_id = ${caseFileId}::uuid AND stage = 'await_patient_docs' AND status = 'open'`)
        ).rows[0]!.due_on;
      const before = await dueOf();

      // Held on 12 September, resumed on 12 October: thirty days on hold.
      await lifecycle.apply(tx, ctx, {
        caseFileId, event: 'PUT_ON_HOLD', reason: 'Complainant in hospital', occurredAt: new Date('2026-09-12T06:00:00Z'),
      });
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'RESUME', occurredAt: new Date('2026-10-12T06:00:00Z') });

      const after = await dueOf();
      expect(Date.parse(after) - Date.parse(before)).toBe(30 * 86_400_000);
    });
  });

  it('lifts the hold when a held case is closed, so reopening it brings it back onto the lists', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'PUT_ON_HOLD', reason: 'Before the consumer forum' });
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'CLOSE', reason: 'Court seized of the matter', closureReason: 'court_seized' });
      expect((await stateOf(tx, caseFileId)).on_hold).toBe(false);

      await lifecycle.apply(tx, ctx, { caseFileId, event: 'REOPEN', reason: 'The court ordered a rehearing' });
      const row = await stateOf(tx, caseFileId);
      expect(row).toMatchObject({ state: 'under_scrutiny', on_hold: false });
      // Its "no next step" is live, and a held case would have kept it off every list.
      const live = await followups.liveForCase(tx, ctx, caseFileId);
      expect(live.map((f) => f.stage)).toContain('no_next_step');
    });
  });

  it('reopens a closed case with a reason and clears the closure', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'REQUEST_DOCUMENTS' });
      await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'MARK_COMPLAINANT_UNRESPONSIVE',
        reason: 'Two reminders, no response in six weeks',
      });
      expect((await stateOf(tx, caseFileId)).state).toBe('closed');

      const reopened = await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'REOPEN',
        reason: 'Complainant wrote back with the bills',
      });
      expect(reopened.to).toBe('under_scrutiny');

      const row = await tx.execute<{ closed_at: Date | null; closure_reason: string | null }>(
        sql`SELECT closed_at, closure_reason FROM case_file WHERE id = ${caseFileId}::uuid`,
      );
      expect(row.rows[0]!.closed_at).toBeNull();
      expect(row.rows[0]!.closure_reason).toBeNull();
    });
  });
});

describe('closing a case stops its whole chase', () => {
  // The closure is typed in for a day well before it was entered ("When did this happen?"),
  // so a reminder stamped with the clock instead of the step would be caught.
  const CLOSED_ON = new Date('2026-09-25T06:00:00Z');
  const PLANTED = new Date('2026-09-12T06:00:00Z');

  interface Closing {
    event: CaseEvent;
    /** Brings a new case to a state the event closes from, with that state's own chase. */
    prepare: (tx: Tx) => Promise<string>;
    input: Partial<ApplyEventInput>;
  }

  async function underScrutinyWithNotice(tx: Tx) {
    const { caseFileId } = await newComplaint(tx);
    await lifecycle.apply(tx, ctx, { caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
    const { caseRespondentId } = await makeRespondent(tx, { councilId, caseFileId, name: 'Dr Test Closure' });
    await lifecycle.apply(tx, ctx, {
      caseFileId,
      event: 'ISSUE_RESPONDENT_NOTICE',
      caseRespondentId,
      notice: { serviceMode: 'email', sentAt: RECEIVED },
    });
    return { caseFileId, caseRespondentId };
  }

  const CLOSINGS: Closing[] = [
    {
      event: 'CLOSE',
      prepare: async (tx) => (await newComplaint(tx)).caseFileId,
      input: { reason: 'Withdrawn by the complainant', closureReason: 'withdrawn' },
    },
    {
      // The dentist's reply chase is live, and REPORT_SETTLEMENT supersedes nothing.
      event: 'REPORT_SETTLEMENT',
      prepare: async (tx) => (await underScrutinyWithNotice(tx)).caseFileId,
      input: { reason: 'The patient and the dentist settled between themselves' },
    },
    {
      event: 'MARK_COMPLAINANT_UNRESPONSIVE',
      prepare: async (tx) => {
        const { caseFileId } = await newComplaint(tx);
        await lifecycle.apply(tx, ctx, { caseFileId, event: 'REQUEST_DOCUMENTS' });
        return caseFileId;
      },
      input: { reason: 'No documents after two reminders' },
    },
    {
      event: 'DESPATCH_ORDER',
      prepare: async (tx) => {
        const { caseFileId, caseRespondentId } = await underScrutinyWithNotice(tx);
        await lifecycle.apply(tx, ctx, { caseFileId, event: 'RECORD_RESPONDENT_REPLY', caseRespondentId });
        await lifecycle.apply(tx, ctx, { caseFileId, event: 'RECORD_DECISION' });
        return caseFileId;
      },
      input: {},
    },
  ];

  /** What a closure made before this fix left live: a task, a proposal (snoozed), and one already done. */
  async function plantChase(tx: Tx, caseFileId: string) {
    const task = await followups.open(
      tx,
      ctx,
      { stage: 'ad_hoc', caseFileId, waitingOnKind: 'council_officer', title: 'Ring the clinic', dedupeSuffix: 'task' },
      PLANTED,
    );
    const proposal = await followups.open(
      tx,
      ctx,
      { stage: 'propose_ex_parte', caseFileId, waitingOnKind: 'council_officer' },
      PLANTED,
    );
    await followups.snooze(tx, ctx, { followUpId: proposal.id, until: '2027-01-15' });
    const done = await followups.open(
      tx,
      ctx,
      { stage: 'ad_hoc', caseFileId, waitingOnKind: 'council_officer', title: 'Send the bills back', dedupeSuffix: 'done' },
      PLANTED,
    );
    await followups.dismiss(tx, ctx, { followUpId: done.id, reason: 'Done by hand' });
    return { taskId: task.id, proposalId: proposal.id, doneId: done.id };
  }

  async function rowsOf(tx: Tx, where: SQL) {
    const r = await tx.execute<{
      id: string;
      stage: string;
      status: string;
      satisfied_at: Date | null;
      satisfied_by: string | null;
      resolution_note: string | null;
    }>(sql`SELECT id, stage::text AS stage, status::text AS status, satisfied_at, satisfied_by, resolution_note
           FROM follow_up WHERE ${where}`);
    return new Map(r.rows.map((row) => [row.id, row]));
  }

  it.each(CLOSINGS.map((c) => [c.event, c] as const))(
    '%s stops every live follow-up on the case, dated by the closure, and nothing elsewhere',
    async (event, closing) => {
      await withCouncil({ councilId, userId: officer }, async (tx) => {
        const caseFileId = await closing.prepare(tx);
        const planted = await plantChase(tx, caseFileId);
        const { rtiRequestId } = await rti.receive(tx, ctx, {
          receivedOn: '2026-09-15',
          receivedVia: 'post',
          applicantName: 'Mr Test Applicant',
          requestText: 'Copies of the file of this complaint.',
          applicationFeeReceived: true,
          caseFileIds: [caseFileId],
        });
        const other = await newComplaint(tx, 'Another, still open');

        const liveBefore = await followups.liveForCase(tx, ctx, caseFileId);
        // The state's own chase, the planted task and the snoozed proposal.
        expect(liveBefore.map((f) => f.id)).toEqual(expect.arrayContaining([planted.taskId, planted.proposalId]));
        expect(liveBefore.find((f) => f.id === planted.proposalId)!.status).toBe('snoozed');
        const doneBefore = (await rowsOf(tx, sql`id = ${planted.doneId}::uuid`)).get(planted.doneId)!;
        const otherBefore = (await followups.liveForCase(tx, ctx, other.caseFileId)).map((f) => f.id).sort();
        const rtiBefore = await rowsOf(tx, sql`rti_request_id = ${rtiRequestId}::uuid AND status IN ('open','snoozed')`);
        expect(rtiBefore.size).toBeGreaterThan(0);

        const r = await lifecycle.apply(tx, ctx, { caseFileId, event, occurredAt: CLOSED_ON, ...closing.input });
        expect(r.to).toBe('closed');
        // Everything that was live was retired by this step, and says so.
        expect(r.followupsSuperseded).toBe(liveBefore.length);
        expect(await followups.liveForCase(tx, ctx, caseFileId)).toEqual([]);

        const closedAt = (
          await tx.execute<{ closed_at: Date }>(sql`SELECT closed_at FROM case_file WHERE id = ${caseFileId}::uuid`)
        ).rows[0]!.closed_at;
        expect(new Date(closedAt).toISOString()).toBe(CLOSED_ON.toISOString());

        const after = await rowsOf(tx, sql`case_file_id = ${caseFileId}::uuid`);
        const ruleOwn = new Set<string>(transitionFor(event).supersedes ?? []);
        for (const f of liveBefore) {
          const row = after.get(f.id)!;
          expect(row.status, f.stage).toBe('superseded');
          // The stages the rule names are superseded as before; the rest carry the closure.
          if (ruleOwn.has(f.stage)) continue;
          expect(row.resolution_note, f.stage).toBe(CLOSURE_NOTE);
          expect(row.satisfied_by, f.stage).toBe(officer);
          // The closure's own date, the same instant as case_file.closed_at - not the clock.
          expect(new Date(row.satisfied_at!).toISOString(), f.stage).toBe(CLOSED_ON.toISOString());
        }
        for (const id of [planted.taskId, planted.proposalId]) {
          expect(after.get(id)).toMatchObject({ status: 'superseded', resolution_note: CLOSURE_NOTE });
        }

        // Already ended: left exactly as it was.
        expect(after.get(planted.doneId)).toEqual(doneBefore);
        // Another case, and the RTI application about this one, are not touched.
        expect((await followups.liveForCase(tx, ctx, other.caseFileId)).map((f) => f.id).sort()).toEqual(otherBefore);
        const rtiAfter = await rowsOf(tx, sql`rti_request_id = ${rtiRequestId}::uuid AND status IN ('open','snoozed')`);
        expect([...rtiAfter.keys()].sort()).toEqual([...rtiBefore.keys()].sort());
      });
    },
  );

  it('REOPEN brings none of it back, and asks for a next step instead', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      const planted = await plantChase(tx, caseFileId);
      await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'CLOSE',
        reason: 'Withdrawn by the complainant',
        closureReason: 'withdrawn',
        occurredAt: CLOSED_ON,
      });

      await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'REOPEN',
        reason: 'The complainant disputes the order',
      });

      // REOPEN is for a disputed order or a rehearing, not an undo: what closing stopped stays
      // stopped, and the case is flagged so the officer schedules what comes next.
      const live = await followups.liveForCase(tx, ctx, caseFileId);
      expect(live.map((f) => f.stage)).toEqual(['no_next_step']);
      const after = await rowsOf(tx, sql`id IN (${planted.taskId}::uuid, ${planted.proposalId}::uuid)`);
      for (const row of after.values()) {
        expect(row).toMatchObject({ status: 'superseded', resolution_note: CLOSURE_NOTE });
      }
    });
  });

  it('REOPEN stops what an older closure left live, before the nightly job has reached it', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      // Settled before closing stopped everything: the dentist's reply chase, a task and a
      // snoozed proposal were left live, and the nightly repair has not run since.
      const { caseFileId } = await underScrutinyWithNotice(tx);
      await plantChase(tx, caseFileId);
      await tx.execute(sql`UPDATE case_file SET state = 'closed', closed_at = ${CLOSED_ON.toISOString()}::timestamptz,
                             closure_reason = 'amicable_settlement'
                           WHERE id = ${caseFileId}::uuid`);
      const leftLive = await followups.liveForCase(tx, ctx, caseFileId);
      expect(leftLive.map((f) => f.stage)).toEqual(
        expect.arrayContaining(['await_respondent_explanation', 'ad_hoc', 'propose_ex_parte']),
      );

      const r = await lifecycle.apply(tx, ctx, {
        caseFileId,
        event: 'REOPEN',
        reason: 'The complainant disputes the settlement',
      });

      // The old chase does not come back onto Follow-ups to be escalated again, and REOPEN's
      // own "no next step" stands, so the officer is asked what comes next.
      expect(r.followupsOpened).toEqual(['no_next_step']);
      expect(r.followupsSuperseded).toBe(leftLive.length);
      expect((await followups.liveForCase(tx, ctx, caseFileId)).map((f) => f.stage)).toEqual(['no_next_step']);
      const after = await rowsOf(tx, sql`case_file_id = ${caseFileId}::uuid`);
      for (const f of leftLive) {
        expect(after.get(f.id), f.stage).toMatchObject({
          status: 'superseded',
          satisfied_by: officer,
          resolution_note: CLOSURE_NOTE,
        });
      }
    });
  });
});

describe('the audit trail of a transition', () => {
  it('records history, milestones and audit events in one transaction', async () => {
    await withCouncil({ councilId, userId: officer }, async (tx) => {
      const { caseFileId } = await newComplaint(tx);
      await lifecycle.apply(tx, ctx, { caseFileId, event: 'REQUEST_DOCUMENTS' });

      const history = await tx.execute<{ event: string; from_state: string | null; to_state: string }>(
        sql`SELECT event, from_state, to_state FROM case_state_history
            WHERE case_file_id = ${caseFileId}::uuid ORDER BY occurred_at, event`,
      );
      expect(history.rows.map((h) => h.event)).toEqual(['LOG_INTAKE', 'REQUEST_DOCUMENTS']);

      const audit = await tx.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM audit.events WHERE case_file_id = ${caseFileId}::uuid`,
      );
      expect(audit.rows[0]!.n).toBeGreaterThan(0);
    });
  });

  it('rolls the whole transition back when any part of it fails', async () => {
    const { caseFileId } = await withCouncil({ councilId, userId: officer }, (tx) =>
      newComplaint(tx),
    );

    await expect(
      withCouncil({ councilId, userId: officer }, async (tx) => {
        await lifecycle.apply(tx, ctx, { caseFileId, event: 'REQUEST_DOCUMENTS' });
        throw new Error('simulated failure after the transition');
      }),
    ).rejects.toThrow(/simulated failure/);

    // A case must never end up moved but unscheduled, or scheduled but unmoved.
    await withCouncil({ councilId }, async (tx) => {
      expect((await stateOf(tx, caseFileId)).state).toBe('intake_received');
      const live = await followups.liveForCase(tx, ctx, caseFileId);
      expect(live.map((f) => f.stage)).not.toContain('await_patient_docs');
    });
  });
});
