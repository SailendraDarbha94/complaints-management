import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { respondentContactInput } from './respondent-contact';
import {
  addressLinesOf,
  contactFormFrom,
  fromRegisterOf,
  otherCasesNote,
  respondentContactRequestBody,
  type ContactSources,
} from './respondent-contact-request';

/**
 * What the case page's "Edit contact details" form opens with and sends.
 *
 * The rule worth holding: the form saves what each box shows, a value from the register of
 * dentists included. Only the case page falls back to the register; notices, letters and
 * the matching of a dentist's emails read the person's own record alone, so a register
 * value left in the box and sent back empty would leave the next notice with no address,
 * though the panel and the form both showed one. And whatever the form builds, the route's
 * own check takes, so the two cannot drift apart.
 */

const CASE = '0b6c3f6e-2222-4222-8222-222222222222';
const RESPONDENT = '0b6c3f6e-5555-4555-8555-555555555555';

const sources = (over: Partial<ContactSources> = {}): ContactSources => ({
  own_mobile: null,
  own_email: null,
  own_address_lines: [],
  register_mobile: null,
  register_email: null,
  register_address_lines: null,
  ...over,
});

const REGISTER = sources({
  register_mobile: '080 2222 3333',
  register_email: 'register@ksdc.in',
  register_address_lines: ['Register Road', 'Mysuru'],
});

describe('the form as it opens', () => {
  it('shows what the panel shows: their own value, else the register’s', () => {
    expect(contactFormFrom(REGISTER)).toEqual({
      phone: '080 2222 3333',
      email: 'register@ksdc.in',
      address: 'Register Road\nMysuru',
    });
    expect(fromRegisterOf(REGISTER)).toEqual({ phone: true, email: true, address: true });

    const own = sources({ ...REGISTER, own_mobile: '98450 12345', own_address_lines: ['Own Street'] });
    expect(contactFormFrom(own)).toEqual({ phone: '98450 12345', email: 'register@ksdc.in', address: 'Own Street' });
    expect(fromRegisterOf(own)).toEqual({ phone: false, email: true, address: false });
  });

  it('is empty, and from nowhere, when nothing is recorded', () => {
    expect(contactFormFrom(sources())).toEqual({ phone: '', email: '', address: '' });
    expect(fromRegisterOf(sources({ own_address_lines: null }))).toEqual({ phone: false, email: false, address: false });
  });
});

describe('what it sends', () => {
  it('saves a box left as the register has it onto the person’s own record, as shown', () => {
    // Sent empty, the next notice would carry no address though the form showed one.
    const body = respondentContactRequestBody(RESPONDENT, contactFormFrom(REGISTER));
    expect(body).toEqual({
      caseRespondentId: RESPONDENT,
      mobile: '080 2222 3333',
      email: 'register@ksdc.in',
      addressLines: ['Register Road', 'Mysuru'],
    });
  });

  it('sends what was typed over the register’s, as the person’s own', () => {
    const body = respondentContactRequestBody(RESPONDENT, {
      phone: ' 98450 12345 ',
      email: 'Own@Example.in',
      address: '  12, 3rd Cross \n\n Jayanagar  \r\n',
    });
    expect(body).toEqual({
      caseRespondentId: RESPONDENT,
      mobile: '98450 12345',
      email: 'Own@Example.in',
      addressLines: ['12, 3rd Cross', 'Jayanagar'],
    });
  });

  it('keeps a value of their own even when it happens to match the register', () => {
    const same = sources({ ...REGISTER, own_mobile: '080 2222 3333' });
    expect(respondentContactRequestBody(RESPONDENT, contactFormFrom(same)).mobile).toBe('080 2222 3333');
  });

  it('sends an emptied box as empty, which clears their own value', () => {
    expect(respondentContactRequestBody(RESPONDENT, { phone: '  ', email: '', address: '\n \n' })).toEqual({
      caseRespondentId: RESPONDENT,
      mobile: null,
      email: null,
      addressLines: [],
    });
  });

  it('builds a body the route takes, every field every time', () => {
    for (const form of [
      contactFormFrom(REGISTER),
      { phone: '98450 12345', email: 'a@b.in', address: 'One\nTwo' },
      { phone: '', email: '', address: '' },
    ]) {
      const body = JSON.parse(JSON.stringify(respondentContactRequestBody(RESPONDENT, form))) as unknown;
      expect(respondentContactInput(CASE, body)).toMatchObject({ caseFileId: CASE, caseRespondentId: RESPONDENT });
    }
  });
});

describe('the address box', () => {
  it('is one line per line, each trimmed, blank lines dropped', () => {
    expect(addressLinesOf('  a \r\n\r\n b\n   \nc  ')).toEqual(['a', 'b', 'c']);
    expect(addressLinesOf('')).toEqual([]);
  });
});

describe('the note about other cases', () => {
  it('says the change shows on every case that names them, only when there are others', () => {
    expect(otherCasesNote('Dr N. Bhat', 0)).toBeNull();
    expect(otherCasesNote('Dr N. Bhat', 1)).toBe(
      'Dr N. Bhat is also named on one other case. The change will show on every case they are named on, not only this one.',
    );
    expect(otherCasesNote('Dr N. Bhat', 3)).toMatch(/^Dr N\. Bhat is also named on 3 other cases\./);
  });
});

describe('the form on the page', () => {
  const app = join(process.cwd(), 'app');

  it('sends what the boxes show, and never says emptying a box brings back the register’s', () => {
    // Only the case page falls back to the register; a notice would go out with nothing.
    const form = readFileSync(join(app, 'cases', '[id]', 'edit-contact.tsx'), 'utf8');
    expect(form).not.toMatch(/empty the box/i);
    expect(form).toMatch(/respondentContactRequestBody\(respondent\.id, form\)/);
  });

  it('lets a hint break inside a long email address rather than clip it at the panel’s edge', () => {
    const css = readFileSync(join(app, 'screens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/\.contact-form \.rti-hint \{[^}]*overflow-wrap: anywhere;[^}]*\}/);
  });
});
