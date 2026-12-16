/** The pure helpers of the recovery pages: the export period (Colombo days) and detail corrections (Decision 093). */
import { describe, expect, it } from 'vitest';
import {
  colomboDay,
  defaultExportPeriod,
  exportFileName,
  exportPeriodProblem,
} from '../src/recovery/export.js';
import { correctionIssues, withChanges } from '../src/recovery/corrections.js';

describe('export period', () => {
  it('days are Colombo days (+05:30)', () => {
    expect(colomboDay(new Date('2026-12-14T18:29:59Z'))).toBe('2026-12-14');
    expect(colomboDay(new Date('2026-12-14T18:30:00Z'))).toBe('2026-12-15');
  });

  it('defaults to the first of this month up to today', () => {
    expect(defaultExportPeriod(new Date('2026-12-31T20:00:00Z'))).toEqual({
      from: '2027-01-01',
      to: '2027-01-01',
    });
    expect(defaultExportPeriod(new Date('2026-12-14T04:00:00Z'))).toEqual({
      from: '2026-12-01',
      to: '2026-12-14',
    });
  });

  it.each([
    ['', '2026-12-14', 'missing'],
    ['2026-12-14', 'yesterday', 'missing'],
    ['2026-02-30', '2026-12-14', 'missing'],
    ['2026-12-14', '2026-12-13', 'order'],
    ['2026-01-01', '2027-01-02', 'tooLong'],
    ['2026-01-01', '2027-01-01', null],
    ['2026-01-01', '2026-12-31', null],
    ['2026-12-14', '2026-12-14', null],
  ] as const)('%s – %s: %s', (from, to, problem) => {
    expect(exportPeriodProblem(from, to)).toBe(problem);
  });

  it('names the file after the period', () => {
    expect(exportFileName('2026-12-01', '2026-12-14')).toBe(
      'recovery-cases-2026-12-01-2026-12-14.csv',
    );
  });
});

describe('corrections', () => {
  it('applies changes, null removes a claim', () => {
    expect(
      withChanges(
        { full_name: 'A', work_phone: '+94771234567' },
        { full_name: 'B', work_phone: null },
      ),
    ).toEqual({ full_name: 'B' });
  });

  it('maps CORRECTION_INVALID details per credential, with the form’s paths; junk ignored', () => {
    expect(
      correctionIssues([
        { credentialId: 'c1', path: 'claims.designation', code: 'maxLength', message: 'long' },
        { credentialId: 'c1', path: 'holder.claims.full_name' },
        { credentialId: 'c2', path: 'employee_id', code: 'reference', message: 'fixed' },
        { credentialId: 3, path: 'x' },
        null,
        'junk',
      ]),
    ).toEqual({
      c1: [
        { path: 'designation', code: 'maxLength', message: 'long' },
        { path: 'full_name', code: 'invalid', message: '' },
      ],
      c2: [{ path: 'employee_id', code: 'reference', message: 'fixed' }],
    });
    expect(correctionIssues({ not: 'a list' })).toEqual({});
  });
});
