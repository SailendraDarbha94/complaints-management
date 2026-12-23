import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, activeHref, initials, isBarePath, sectionTitle } from './nav';

/**
 * The sidebar: its eight items in the officer's order, which of them carry a count, which
 * one is lit for an address, and where no sidebar is drawn at all.
 */

describe('NAV_ITEMS', () => {
  it('lists the eight pages in order, each with its address', () => {
    expect(NAV_ITEMS.map((i) => [i.label, i.href])).toEqual([
      ['Dashboard', '/'],
      ['Cases', '/cases'],
      ['Inward mail', '/intake'],
      ['RTI', '/rti'],
      ['Ethics notices', '/ethics'],
      ['Register', '/register'],
      ['Archive', '/archive'],
      ['Follow-ups', '/today'],
    ]);
  });

  it('gives every item its own icon', () => {
    const icons = NAV_ITEMS.map((i) => i.icon);
    expect(new Set(icons).size).toBe(icons.length);
  });

  it('puts a count on six of them, and none on the Dashboard or the Register', () => {
    expect(NAV_ITEMS.map((i) => [i.label, i.count ?? null])).toEqual([
      ['Dashboard', null],
      ['Cases', 'cases'],
      ['Inward mail', 'inwardMail'],
      ['RTI', 'rti'],
      ['Ethics notices', 'ethics'],
      ['Register', null],
      ['Archive', 'archive'],
      ['Follow-ups', 'followUps'],
    ]);
  });
});

describe('activeHref', () => {
  it.each([
    ['/', '/'],
    ['/cases', '/cases'],
    ['/cases/abc', '/cases'],
    ['/cases/abc/compose', '/cases'],
    ['/intake', '/intake'],
    ['/intake?status=filed', '/intake'],
    ['/intake/msg-1', '/intake'],
    ['/intake/assistant', '/intake'],
    ['/rti', '/rti'],
    ['/rti/new', '/rti'],
    ['/rti/r-1', '/rti'],
    ['/register', '/register'],
    ['/archive', '/archive'],
    ['/today', '/today'],
    ['/today#overdue', '/today'],
    ['/cases/', '/cases'],
  ])('lights %s as %s', (path, href) => {
    expect(activeHref(path)).toBe(href);
  });

  it('lights the Dashboard for / alone, not for every address', () => {
    expect(activeHref('/signin')).toBeNull();
    expect(activeHref('/nowhere')).toBeNull();
  });

  it('does not take an address that only begins with the same letters', () => {
    expect(activeHref('/casesx')).toBeNull();
    expect(activeHref('/rtis')).toBeNull();
    expect(activeHref('/archived')).toBeNull();
  });
});

describe('isBarePath', () => {
  it.each(['/signin', '/cases/x/history', '/cases/x/history/', '/cases/x/history/copies/y', '/cases/x/history?copy=committee'])(
    'draws %s without the sidebar',
    (path) => {
      expect(isBarePath(path)).toBe(true);
    },
  );

  it.each(['/', '/cases', '/cases/x', '/cases/x/compose', '/cases/history-something', '/archive', '/today'])(
    'draws %s with the sidebar',
    (path) => {
      expect(isBarePath(path)).toBe(false);
    },
  );
});

describe('sectionTitle', () => {
  it.each([
    ['/', 'Dashboard'],
    ['/cases/abc', 'Cases'],
    ['/intake?status=filed', 'Inward mail'],
    ['/rti/new', 'RTI'],
    ['/register', 'Register'],
    ['/archive', 'Archive'],
    ['/today', 'Follow-ups'],
  ])('names %s as %s', (path, title) => {
    expect(sectionTitle(path)).toBe(title);
  });

  it('falls back to the register’s name where no item is current', () => {
    expect(sectionTitle('/nowhere')).toBe('Complaints Register');
  });
});

describe('initials (the circle beside the name at the sidebar’s foot)', () => {
  it.each([
    ['Dr. Asha Rao', 'AR'],
    ['Asha Rao', 'AR'],
    ['Dr. A. K. Rao', 'AR'],
    ['asha', 'A'],
    ['Dr.', 'D'],
    ['officer@ksdc.in', 'O'],
    ['a.rao@ksdc.in', 'A'],
    ['  ', '?'],
  ])('gives %s as %s', (name, letters) => {
    expect(initials(name)).toBe(letters);
  });
});
