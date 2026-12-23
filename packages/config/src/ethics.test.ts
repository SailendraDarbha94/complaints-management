import { describe, expect, it } from 'vitest';
import { ETHICS_OTHER_VIOLATION } from '@ksdc/contracts';
import { councilConfigSchema, ethicsConfigFor } from './council-config.js';
import {
  DEFAULT_ETHICS,
  ETHICS_VIOLATIONS,
  ETHICS_WORDING,
  assertNoReservedCode,
  ethicsConfigSchema,
} from './ethics.js';
import { KSDC_CONFIG } from './ksdc.seed.js';

describe('the list an ethics notice is ticked from', () => {
  it('validates, with every code its own and none of them the reserved one', () => {
    expect(() => ethicsConfigSchema.parse(DEFAULT_ETHICS)).not.toThrow();
    const codes = ETHICS_VIOLATIONS.map((v) => v.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).not.toContain(ETHICS_OTHER_VIOLATION);
    expect(() => assertNoReservedCode(ETHICS_VIOLATIONS)).not.toThrow();
    expect(() => assertNoReservedCode([{ code: 'other', label: 'x y z', clauses: [] }])).toThrow(/reserved/);
  });

  it('cites a clause of the Regulations for every entry', () => {
    for (const v of ETHICS_VIOLATIONS) {
      expect(v.clauses.length, v.code).toBeGreaterThan(0);
      for (const c of v.clauses) expect(c, v.code).toMatch(/^\d+(\.\d+){0,3}$/);
    }
  });

  it('covers what the Council named in its notice of 2 January 2025', () => {
    const codes = ETHICS_VIOLATIONS.map((v) => v.code);
    for (const code of [
      'advert_false_promises',
      'advert_corporate_or_camps',
      'unrecognised_degree',
      'open_shop_dispensing',
      'facial_aesthetics',
      'unregistered_courses',
    ]) {
      expect(codes, code).toContain(code);
    }
  });
});

describe('the wording of a notice', () => {
  it('says the days where the dentist is given days, in all three forms of the ask', () => {
    for (const ask of [ETHICS_WORDING.stop, ETHICS_WORDING.explain, ETHICS_WORDING.stopAndExplain]) {
      expect(ask).toContain('{days}');
    }
    expect(ETHICS_WORDING.opening).toContain('{council}');
  });

  it('rests on the Regulations alone, and names no Act', () => {
    const all = Object.values(ETHICS_WORDING).join(' ');
    expect(all).toContain('Revised Dentists (Code of Ethics) Regulations, 2014');
    // Which Act the notice names is the Registrar's to settle - see ethics.ts.
    expect(all).not.toMatch(/Dentists Act|National Dental Commission Act/);
  });
});

describe('a council without its own ethics settings', () => {
  it('is every configuration stored before the register existed, and gets the shipped list', () => {
    expect(KSDC_CONFIG.ethics).toBeUndefined();
    expect(() => councilConfigSchema.parse(KSDC_CONFIG)).not.toThrow();
    expect(ethicsConfigFor(KSDC_CONFIG)).toBe(DEFAULT_ETHICS);
  });

  it('can set its own', () => {
    const own = { ...DEFAULT_ETHICS, replyDays: 15 };
    const config = councilConfigSchema.parse({ ...KSDC_CONFIG, ethics: own });
    expect(ethicsConfigFor(config).replyDays).toBe(15);
  });
});
