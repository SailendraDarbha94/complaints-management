import { describe, expect, it } from 'vitest';
import { FOLLOWUP_STAGES, RETIRED_FOLLOWUP_STAGES } from '@ksdc/contracts';
import { councilConfigSchema, followupRuleFor } from './council-config.js';
import { KSDC_CONFIG, KSDC_COUNCIL } from './ksdc.seed.js';

describe('the KSDC seed', () => {
  it('validates against the config schema', () => {
    expect(() => councilConfigSchema.parse(KSDC_CONFIG)).not.toThrow();
  });

  it('has a rule for every follow-up stage in use — a stage with no rule cannot be scheduled', () => {
    for (const stage of FOLLOWUP_STAGES) {
      if (RETIRED_FOLLOWUP_STAGES.includes(stage)) continue;
      expect(() => followupRuleFor(KSDC_CONFIG, stage), stage).not.toThrow();
    }
  });

  it('has no rule for a retired stage, and still reads a stored configuration that has one', () => {
    for (const stage of RETIRED_FOLLOWUP_STAGES) {
      expect(KSDC_CONFIG.followupRules.some((r) => r.stage === stage), stage).toBe(false);
    }
    // The live council's configuration was stored before the stage was retired, and still
    // carries its rule. It must go on parsing: every request reads it.
    const stored = {
      ...KSDC_CONFIG,
      followupRules: [
        ...KSDC_CONFIG.followupRules,
        {
          stage: 'await_ev_explanation',
          dueInDays: 7,
          basis: 'working_days',
          maxEscalations: 2,
          escalationGapDays: 7,
          terminalAction: 'propose_closure',
          isStatutory: false,
          label: 'Dentist to reply to an ethical-violation notice',
        },
      ],
    };
    expect(() => councilConfigSchema.parse(stored)).not.toThrow();
  });

  it('ships AI disabled', () => {
    expect(KSDC_CONFIG.aiEnabled).toBe(false);
  });

  it("takes complaints only from the Registrar's address", () => {
    expect(KSDC_CONFIG.intakeSenders).toEqual([KSDC_COUNCIL.officialEmail]);
  });

  it('has no sender rule unless one is configured, and lower-cases the one that is', () => {
    const { intakeSenders: _unused, ...withoutRule } = KSDC_CONFIG;
    expect(councilConfigSchema.parse(withoutRule).intakeSenders).toEqual([]);
    expect(
      councilConfigSchema.parse({ ...KSDC_CONFIG, intakeSenders: [' Registrar@KSDC.in '] }).intakeSenders,
    ).toEqual(['registrar@ksdc.in']);
    expect(() => councilConfigSchema.parse({ ...KSDC_CONFIG, intakeSenders: ['registrar'] })).toThrow();
  });

  it('never lets the software mint an outward despatch number', () => {
    expect(KSDC_CONFIG.numbering.despatchNumberIsExternal).toBe(true);
  });

  it('stops the respondent ladder at a proposal, never at an automatic finding', () => {
    const rule = followupRuleFor(KSDC_CONFIG, 'await_respondent_explanation');
    // First notice + maxEscalations = the configured notice count.
    expect(1 + rule.maxEscalations).toBe(KSDC_CONFIG.respondents.noticesBeforeExParte);
    expect(rule.terminalAction).toBe('propose_ex_parte');
  });

  it('carries the two GDCRI questions verbatim from the scanned letter', () => {
    expect(KSDC_CONFIG.expertBody.referralQuestions).toHaveLength(2);
    expect(KSDC_CONFIG.expertBody.referralQuestions[0]).toMatch(/Negligence/i);
    expect(KSDC_CONFIG.expertBody.referralQuestions[1]).toMatch(/ethical guidelines/i);
  });

  it('sends the digest at 09:00 Asia/Kolkata', () => {
    expect(KSDC_CONFIG.calendar.digestHourLocal).toBe(9);
    expect(KSDC_CONFIG.calendar.timezone).toBe('Asia/Kolkata');
  });
});
