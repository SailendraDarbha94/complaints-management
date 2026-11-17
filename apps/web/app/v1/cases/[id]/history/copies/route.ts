import { DomainError } from '@ksdc/core';
import { isUuid, issueRequestOf } from '@/lib/history-copy-request';
import { jsonBody, withAuth } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function caseIdOf(id: string): string {
  if (!isUuid(id)) throw new DomainError('That is not a case in this register.');
  return id;
}

/**
 * The numbered copies of a case's history.
 *
 *   GET  /v1/cases/{id}/history/copies   the copies issued (no contents), and the current
 *                                        committee members who may be issued one each
 *   POST /v1/cases/{id}/history/copies   issue one copy, or one per member ticked
 *
 * The officer's alone, as every route is unless it says otherwise (ADR-0003): an issued
 * office copy carries every phone number, and committee members are given their copies on
 * paper, by the officer. What a copy holds and how it is numbered and frozen is
 * CaseHistoryCopyService's (@ksdc/core); the body is read by lib/history-copy-request.ts.
 */
export const GET = withAuth<{ id: string }>(async ({ params, tx, ctx, services }) => {
  const caseFileId = caseIdOf(params.id);
  const copies = await services.historyCopies.list(tx, ctx, caseFileId);
  const members = await services.historyCopies.members(tx, ctx);
  return { copies, members };
});

export const POST = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const caseFileId = caseIdOf(params.id);
  const request = issueRequestOf(await jsonBody(req));
  const copies =
    request.kind === 'members'
      ? await services.historyCopies.issueForMembers(tx, ctx, caseFileId, request.input)
      : [await services.historyCopies.issue(tx, ctx, caseFileId, request.input)];
  return { copies };
});
