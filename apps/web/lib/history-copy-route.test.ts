import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COPY_MESSAGES, toErrorResponse } from '@ksdc/core';
import { ISSUE_FORM_NOT_UNDERSTOOD, issueRequestOf } from './history-copy-request';

/**
 * The numbered-copy routes (step 4): GET and POST /v1/cases/[id]/history/copies and
 * GET /v1/history-copies/[id]. What each reads from the request and which service call it
 * makes. withAuth() is reduced to the handler itself; who may call them is routes.test.ts's
 * and officer-only.test.ts's, and what issuing writes is case-history-copy.db.test.ts's.
 */

vi.mock('@/lib/route', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./route')>()),
  withAuth: (handler: unknown) => handler,
}));

type Handler = (c: Record<string, unknown>) => Promise<unknown>;
const CASE = '0b6c3f6e-2222-4222-8222-222222222222';
const COPY = '0b6c3f6e-3333-4333-8333-333333333333';
const MEMBER_A = '0b6c3f6e-4444-4444-8444-444444444441';
const MEMBER_B = '0b6c3f6e-4444-4444-8444-444444444442';

const historyCopies = {
  list: vi.fn(async (..._a: unknown[]) => [{ copyNo: 'KSDC/CH/2026-27/0001' }]),
  members: vi.fn(async (..._a: unknown[]) => [{ userId: MEMBER_A, name: 'Dr. Asha Rao' }]),
  issue: vi.fn(async (..._a: unknown[]) => ({ id: COPY, copyNo: 'KSDC/CH/2026-27/0002', recipient: 'File', reference: 9 })),
  issueForMembers: vi.fn(async (..._a: unknown[]) => [{ id: COPY, copyNo: 'KSDC/CH/2026-27/0003', recipient: 'Dr. Asha Rao', reference: 10 }]),
  open: vi.fn(async (..._a: unknown[]) => ({ copyNo: 'KSDC/CH/2026-27/0001', intact: true })),
};

const ctx = { councilId: 'c', userId: 'u', config: { calendar: { timezone: 'Asia/Kolkata' } } };

async function copiesRoute(): Promise<{ GET: Handler; POST: Handler }> {
  return (await import('../app/v1/cases/[id]/history/copies/route')) as unknown as { GET: Handler; POST: Handler };
}
async function copyRoute(): Promise<{ GET: Handler }> {
  return (await import('../app/v1/history-copies/[id]/route')) as unknown as { GET: Handler };
}

async function run(handler: Handler, url: string, id: string, body?: unknown): Promise<{ status: number; message?: string; result?: unknown }> {
  try {
    const result = await handler({
      req: new NextRequest(url, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
      params: { id },
      tx: {},
      ctx,
      services: { historyCopies },
    });
    return { status: 200, result };
  } catch (err) {
    const res = toErrorResponse(err);
    return { status: res.status, message: (res.body as { message?: string }).message };
  }
}

/** The reference of the copy the page drew, which every issue from the form carries. */
const DRAWN = 77;

/** POST a body as the form sends it: with the page's reference, unless the body says otherwise. */
const post = async (body: Record<string, unknown>, id = CASE) => {
  const sent = Object.keys(body).length === 0 || 'drawnAt' in body ? body : { ...body, drawnAt: DRAWN };
  return run((await copiesRoute()).POST, `http://localhost/v1/cases/${id}/history/copies`, id, sent);
};

beforeEach(() => {
  for (const fn of Object.values(historyCopies)) fn.mockClear();
});

describe('GET /v1/cases/[id]/history/copies', () => {
  it('lists the copies and the members who may be issued one', async () => {
    const r = await run((await copiesRoute()).GET, `http://localhost/v1/cases/${CASE}/history/copies`, CASE);
    expect(r.result).toEqual({ copies: [{ copyNo: 'KSDC/CH/2026-27/0001' }], members: [{ userId: MEMBER_A, name: 'Dr. Asha Rao' }] });
    expect(historyCopies.list.mock.calls[0]![2]).toBe(CASE);
  });

  it('refuses an address that is not a case, before the register is asked', async () => {
    const r = await run((await copiesRoute()).GET, 'http://localhost/v1/cases/x/history/copies', 'not-a-case');
    expect(r).toEqual({ status: 400, message: 'That is not a case in this register.' });
    expect(historyCopies.list).not.toHaveBeenCalled();
  });
});

describe('POST /v1/cases/[id]/history/copies', () => {
  it('issues one copy to one recipient, with what was ticked and typed', async () => {
    const r = await post({ copy: 'office', purpose: 'office_record', recipient: 'The office file', complaint: true });
    expect(r.result).toEqual({ copies: [expect.objectContaining({ copyNo: 'KSDC/CH/2026-27/0002' })] });
    expect(historyCopies.issue.mock.calls[0]!.slice(2)).toEqual([
      CASE,
      {
        copy: 'office',
        purpose: 'office_record',
        recipient: 'The office file',
        recipientUserId: null,
        question: null,
        complaint: true,
        letters: false,
        replacesCopyId: null,
        replacementReason: null,
        outsideOfficeCopyConfirmed: false,
        drawnAt: DRAWN,
      },
    ]);
    expect(historyCopies.issueForMembers).not.toHaveBeenCalled();
  });

  it("passes on the officer's tick to send the office copy outside, and nothing else does it", async () => {
    await post({ copy: 'office', purpose: 'outside', recipient: 'Dr. S. Kumar, expert', outsideOfficeCopyConfirmed: true });
    expect(historyCopies.issue.mock.calls[0]![3]).toMatchObject({ copy: 'office', purpose: 'outside', outsideOfficeCopyConfirmed: true });
    await post({ copy: 'office', purpose: 'outside', recipient: 'Dr. S. Kumar, expert' });
    expect(historyCopies.issue.mock.calls[1]![3]).toMatchObject({ outsideOfficeCopyConfirmed: false });
    expect((await post({ copy: 'office', purpose: 'outside', recipient: 'x', outsideOfficeCopyConfirmed: 'yes' })).message).toBe(
      ISSUE_FORM_NOT_UNDERSTOOD,
    );
  });

  it('issues one copy per member ticked, with the question', async () => {
    await post({ copy: 'committee', purpose: 'committee', memberIds: [MEMBER_A, MEMBER_B], question: 'Whether the crown was fitted with due care.' });
    expect(historyCopies.issueForMembers.mock.calls[0]!.slice(2)).toEqual([
      CASE,
      { memberIds: [MEMBER_A, MEMBER_B], question: 'Whether the crown was fitted with due care.', drawnAt: DRAWN },
    ]);
    expect(historyCopies.issue).not.toHaveBeenCalled();
  });

  it("refuses an issue that does not say which copy the page drew, so the register can check it is still the record's", async () => {
    for (const drawnAt of [undefined, null, 0, 1.5, '77']) {
      const body: Record<string, unknown> = { copy: 'office', purpose: 'office_record', recipient: 'The office file', drawnAt };
      if (drawnAt === undefined) delete body.drawnAt;
      expect((await run((await copiesRoute()).POST, `http://localhost/v1/cases/${CASE}/history/copies`, CASE, body)).message, String(drawnAt)).toBe(
        ISSUE_FORM_NOT_UNDERSTOOD,
      );
    }
    expect(historyCopies.issue).not.toHaveBeenCalled();
  });

  it('issues a replacement for one member as one copy, naming what it replaces and why', async () => {
    await post({ copy: 'committee', purpose: 'committee', recipientUserId: MEMBER_A, replacesCopyId: COPY, replacementReason: 'Wrong question' });
    expect(historyCopies.issue.mock.calls[0]![3]).toMatchObject({ recipientUserId: MEMBER_A, replacesCopyId: COPY, replacementReason: 'Wrong question' });
  });

  it('refuses in plain words what it cannot issue, before the register is asked', async () => {
    expect(await post({})).toEqual({ status: 400, message: ISSUE_FORM_NOT_UNDERSTOOD });
    expect((await post({ copy: 'office', purpose: 'office_record', recipient: 'x', sentTo: 'y' })).message).toBe(ISSUE_FORM_NOT_UNDERSTOOD);
    expect((await post({ copy: 'office', purpose: 'committee', memberIds: [MEMBER_A] })).message).toBe(COPY_MESSAGES.memberCopyIsCommittee);
    expect(
      (await post({ copy: 'committee', purpose: 'committee', memberIds: [MEMBER_A, MEMBER_B], replacesCopyId: COPY, replacementReason: 'x' })).message,
    ).toBe(COPY_MESSAGES.replacementOneAtATime);
    expect(await post({ copy: 'office', purpose: 'office_record', recipient: 'x' }, 'not-a-case')).toEqual({
      status: 400,
      message: 'That is not a case in this register.',
    });
    expect(historyCopies.issue).not.toHaveBeenCalled();
    expect(historyCopies.issueForMembers).not.toHaveBeenCalled();
  });

  it('reads an empty member list as one copy, not as a copy for nobody', () => {
    expect(issueRequestOf({ copy: 'committee', purpose: 'committee', recipient: 'Dr. No Account', memberIds: [], drawnAt: DRAWN })).toMatchObject({
      kind: 'one',
      input: { recipient: 'Dr. No Account' },
    });
  });
});

describe('GET /v1/history-copies/[id]', () => {
  it('opens the copy', async () => {
    const r = await run((await copyRoute()).GET, `http://localhost/v1/history-copies/${COPY}`, COPY);
    expect(r.result).toEqual({ copyNo: 'KSDC/CH/2026-27/0001', intact: true });
    expect(historyCopies.open.mock.calls[0]!.slice(2)).toEqual([COPY, null]);
  });

  it('opens it under the case in the address, so the register can refuse a copy of another case', async () => {
    await run((await copyRoute()).GET, `http://localhost/v1/history-copies/${COPY}?case=${CASE}`, COPY);
    expect(historyCopies.open.mock.calls[0]!.slice(2)).toEqual([COPY, CASE]);
    const r = await run((await copyRoute()).GET, `http://localhost/v1/history-copies/${COPY}?case=nope`, COPY);
    expect(r).toEqual({ status: 400, message: 'That is not a case in this register.' });
    expect(historyCopies.open).toHaveBeenCalledTimes(1);
  });

  it('answers 400 for an id that is not a uuid, rather than 404', async () => {
    const r = await run((await copyRoute()).GET, 'http://localhost/v1/history-copies/abc', 'abc');
    expect(r).toEqual({ status: 400, message: 'That is not an issued copy in this register.' });
    expect(historyCopies.open).not.toHaveBeenCalled();
  });

  it('is at the segment [id], which officer-only.test.ts can call, and no other', () => {
    const v1 = join(process.cwd(), 'app', 'v1');
    expect(existsSync(join(v1, 'history-copies', '[id]', 'route.ts'))).toBe(true);
    expect(readdirSync(join(v1, 'history-copies')).filter((e) => statSync(join(v1, 'history-copies', e)).isDirectory())).toEqual(['[id]']);
  });
});
