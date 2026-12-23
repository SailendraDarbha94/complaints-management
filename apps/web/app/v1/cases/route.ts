import { z } from 'zod';
import { DATE_SOURCES, INTAKE_SOURCES } from '@ksdc/contracts';
import { workingCaseList, type IntakeInput } from '@ksdc/core';
import { jsonBody, withAuth } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The working list: one row per case, the columns proposed in the build plan. It is also
 * what the tray's "Add to a case" picker offers. A case cancelled as opened in error is on
 * neither - the query is in core (workingCaseList) so that rule has a test; the register
 * still lists it.
 */
export const GET = withAuth(async ({ tx, ctx }) => {
  return { cases: await workingCaseList(tx, ctx) };
});

/**
 * Opening a case.
 *
 * This endpoint writes the first row of a legal register, and it had no input validation
 * at all - the body was cast and handed to the service. A missing receivedAt therefore
 * became `new Date(undefined)`, an Invalid Date, and the case number formatter produced
 * "NaN-NaN" for the fiscal year. The officer saw "Something went wrong at our end" and had
 * no way to know they had simply left out the date.
 *
 * Every field the service accepts is declared here, so a malformed body is refused with a
 * message naming the field rather than a 500.
 */
const PARTY = z.object({
  fullName: z.string().trim().min(1, 'A name.'),
  mobile: z.string().trim().max(32).nullish(),
  email: z.string().email().nullish(),
});

const intakeSchema = z.object({
  summary: z.string().trim().min(1, 'A one-line summary of the grievance.'),
  // Accepts an ISO timestamp or a plain date; refuses anything that is not a real moment,
  // because this value decides the case number, the fiscal year and every deadline after.
  receivedAt: z.coerce
    .date()
    .refine((d) => !Number.isNaN(d.getTime()), 'When the complaint actually arrived.'),
  // Every case is a patient complaint. Still accepted, so a caller that names the kind is
  // not refused, but anything else is: an ethics notice is not a case and is entered under
  // /v1/ethics.
  caseKind: z.literal('patient_complaint').optional(),
  intakeSource: z.enum(INTAKE_SOURCES).optional(),
  dateSource: z.enum(DATE_SOURCES).optional(),
  externalRefNo: z.string().trim().nullish(),
  externalAuthorityName: z.string().trim().nullish(),
  externalDueAt: z.string().trim().nullish(),
  legacyRegisterRef: z.string().trim().nullish(),
  isBackfilled: z.boolean().optional(),
  complainant: PARTY.optional(),
  patient: z
    .object({
      fullName: z.string().trim().min(1, 'A name.'),
      ageYears: z.number().int().min(0).max(130).nullish(),
      sex: z.string().trim().max(16).nullish(),
    })
    .optional(),
});

export const POST = withAuth(async ({ req, tx, ctx, services }) => {
  // The kind is checked above and not passed on: intake opens patient complaints only.
  const { caseKind: _kind, ...input } = intakeSchema.parse(await jsonBody(req));
  return services.intake.create(tx, ctx, input as IntakeInput);
});
