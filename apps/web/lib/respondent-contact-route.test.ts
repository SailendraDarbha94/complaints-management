import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTACT_MESSAGES, toErrorResponse } from '@ksdc/core';
import { CONTACT_FORM_NOT_UNDERSTOOD } from './respondent-contact';

/**
 * PATCH /v1/cases/[id]/respondents: "Edit contact details". What the route reads from the
 * request and which service call it makes. withAuth() is reduced to the handler itself; who
 * may call it is routes.test.ts's and officer-only.test.ts's, and what the change writes is
 * respondent-contact.db.test.ts's.
 */

vi.mock('@/lib/route', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./route')>()),
  withAuth: (handler: unknown) => handler,
}));

type Handler = (c: Record<string, unknown>) => Promise<unknown>;
const CASE = '0b6c3f6e-2222-4222-8222-222222222222';
const RESPONDENT = '0b6c3f6e-5555-4555-8555-555555555555';

const answer = {
  mobile: '98450 12345',
  email: null,
  addressLines: [],
  fromRegister: { mobile: false, email: false, addressLines: false },
  otherCases: 2,
};
const respondents = { updateContact: vi.fn(async (..._a: unknown[]) => answer) };
const ctx = { councilId: 'c', userId: 'u', config: { calendar: { timezone: 'Asia/Kolkata' } } };

async function patch(body: unknown, id = CASE): Promise<{ status: number; message?: string; result?: unknown }> {
  const { PATCH } = (await import('../app/v1/cases/[id]/respondents/route')) as unknown as { PATCH: Handler };
  try {
    const result = await PATCH({
      req: new NextRequest(`http://localhost/v1/cases/${id}/respondents`, {
        method: 'PATCH',
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
      params: { id },
      tx: {},
      ctx,
      services: { respondents },
    });
    return { status: 200, result };
  } catch (err) {
    const res = toErrorResponse(err);
    return { status: res.status, message: (res.body as { message?: string }).message };
  }
}

const full = { caseRespondentId: RESPONDENT, mobile: '98450 12345', email: null, addressLines: ['Own Street'] };

beforeEach(() => respondents.updateContact.mockClear());

describe('PATCH /v1/cases/[id]/respondents', () => {
  it('passes the case, the respondent and the three fields to the service, and returns its answer', async () => {
    const r = await patch(full);
    expect(r).toEqual({ status: 200, result: answer });
    expect(respondents.updateContact.mock.calls[0]!.slice(2)).toEqual([
      { caseFileId: CASE, caseRespondentId: RESPONDENT, mobile: '98450 12345', email: null, addressLines: ['Own Street'] },
    ]);
  });

  it('refuses a body missing a field, rather than clearing what is on the record', async () => {
    for (const key of ['mobile', 'email', 'addressLines'] as const) {
      const { [key]: _dropped, ...rest } = full;
      expect(await patch(rest), key).toEqual({ status: 400, message: CONTACT_FORM_NOT_UNDERSTOOD });
    }
    expect(respondents.updateContact).not.toHaveBeenCalled();
  });

  it('refuses a field it does not know, and the wrong kind of value, in words', async () => {
    for (const body of [
      { ...full, phone: '98450 12345' },
      { ...full, mobile: 98450 },
      { ...full, addressLines: 'Own Street' },
      { ...full, addressLines: [1, 2] },
      {},
    ]) {
      expect(await patch(body), JSON.stringify(body)).toEqual({ status: 400, message: CONTACT_FORM_NOT_UNDERSTOOD });
    }
    expect(await patch('{not json')).toEqual({ status: 400, message: 'That request body is not valid JSON.' });
    expect(respondents.updateContact).not.toHaveBeenCalled();
  });

  it('refuses a respondent or a case that is not an id, before the register is asked', async () => {
    expect(await patch({ ...full, caseRespondentId: 'dr-bhat' })).toEqual({
      status: 404,
      message: CONTACT_MESSAGES.notOnCase,
    });
    expect(await patch(full, 'not-a-case')).toEqual({ status: 400, message: 'That is not a case in this register.' });
    expect(respondents.updateContact).not.toHaveBeenCalled();
  });

  it('leaves the phone, email and address rules to the service, so the officer reads its words', async () => {
    await patch({ ...full, mobile: 'call the clinic', email: 'not an email', addressLines: ['1', '2', '3', '4', '5', '6', '7'] });
    expect(respondents.updateContact).toHaveBeenCalledTimes(1);
  });
});
