import { describe, expect, it } from 'vitest';
import {
  customerSlug,
  documentIdentifier,
  documentIdentity,
  documentNamespace,
  nextSequence,
  sequenceAtFloor,
  validateSequence,
} from './document-identity';
import type { DocumentKind } from './document-identity';

const invoice = {
  kind: 'invoice',
  documentDate: '2026-12-31',
  sequence: 1,
  customerName: ' Example Company ',
} as const;
const receipt = {
  ...invoice,
  kind: 'receipt',
  documentDate: '2027-01-01',
  sequence: 2,
} as const;

describe('document identifiers and counters', () => {
  it('uses independent document kind and date namespaces including annual rollover', () => {
    expect(documentNamespace('invoice', '2026-12-31')).toEqual({
      kind: 'invoice',
      year: '2026',
    });
    expect(documentNamespace('receipt', '2027-01-01')).toEqual({
      kind: 'receipt',
      year: '2027',
    });
    expect(documentIdentifier(invoice)).toBe('inv_2026_001_example_company');
    expect(documentIdentifier(receipt)).toBe('rct_2027_002_example_company');
    expect(
      documentIdentifier({
        ...invoice,
        documentDate: '0001-01-01',
        sequence: 999,
      }),
    ).toBe('inv_0001_999_example_company');
    expect(documentIdentifier({ ...invoice, sequence: 1000 })).toBe(
      'inv_2026_1000_example_company',
    );
  });

  it.each([null, '1', 0, -1, 1.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid sequence %s',
    (value) => {
      expect(() => validateSequence(value)).toThrow(
        expect.objectContaining({ code: 'invalid_sequence' }),
      );
    },
  );

  it('computes upward floors and detects exhaustion after the last safe value', () => {
    expect(sequenceAtFloor()).toBe(1);
    expect(sequenceAtFloor(1, 1200)).toBe(1200);
    expect(sequenceAtFloor(1200, 1)).toBe(1200);
    expect(nextSequence(999)).toBe(1000);
    expect(nextSequence(Number.MAX_SAFE_INTEGER - 1)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(() => nextSequence(Number.MAX_SAFE_INTEGER)).toThrow(
      expect.objectContaining({ code: 'sequence_exhausted' }),
    );
    expect(() =>
      documentIdentifier({ ...invoice, kind: 'memo' as DocumentKind }),
    ).toThrow(expect.objectContaining({ code: 'invalid_document' }));
  });

  it.each([
    ['  Électricité Ångström  ', 'electricite_angstrom'],
    ['e\u0301 / café', 'e_cafe'],
    ['ＦＩＣＴＩＯＮＡＬ ①', 'fictional_1'],
    ['工事 会社', 'client'],
    ['../..\\CON:*? ', 'con'],
    ['..//..\\', 'client'],
    ['', 'client'],
    [' # & ! ? ', 'client'],
    ['a'.repeat(100), 'a'.repeat(48)],
    ['a'.repeat(47) + '  b', 'a'.repeat(47)],
  ])('converts customer name %s to a safe slug', (name, expected) => {
    expect(customerSlug(name)).toBe(expected);
  });

  it('keeps number-based uniqueness when slugs collide and bounds raw normalisation input', () => {
    expect(customerSlug('Å&B')).toBe('a_b');
    expect(customerSlug('A/B')).toBe('a_b');
    expect(documentIdentifier({ ...invoice, customerName: 'Å&B' })).not.toBe(
      documentIdentifier({ ...invoice, customerName: 'A/B', sequence: 2 }),
    );
    expect(() => customerSlug('b'.repeat(65_537))).toThrow(
      expect.objectContaining({ field: 'customerName' }),
    );
    expect(() => customerSlug(42)).toThrow(
      expect.objectContaining({ field: 'customerName' }),
    );
  });
});

describe('safe PDF filenames', () => {
  it.each(['standard', 'ad_hoc', 'deposit', 'final'] as const)(
    'adds no period label for %s',
    (obligation) => {
      expect(documentIdentity(invoice, { obligation })).toEqual({
        identifier: 'inv_2026_001_example_company',
        filename: 'inv_2026_001_example_company.pdf',
      });
    },
  );

  it.each(['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'LPT9'])(
    'safely prefixes the Windows device name %s',
    (customerName) => {
      const { filename } = documentIdentity(
        { ...receipt, customerName },
        { obligation: 'standalone' },
      );
      expect(filename).toBe(`rct_2027_002_${customerName.toLowerCase()}.pdf`);
      expect(filename).toMatch(/^[a-z0-9_]+\.pdf$/);
    },
  );

  it.each([
    ['monthly', '2026_12'],
    ['weekly', '2026_12_07'],
    ['quarterly', '2026_12_07'],
    ['annual', '2026_12_07'],
  ] as const)('labels one %s period', (cadence, label) => {
    expect(
      documentIdentity(
        { ...receipt, documentDate: '2026-12-31' },
        {
          obligation: 'recurring',
          periods: [{ cadence, start: '2026-12-07' }],
        },
      ).filename,
    ).toBe(`rct_2026_002_example_company_${label}.pdf`);
  });

  it('uses ordered endpoints even when selected periods have gaps and are out of order', () => {
    const periods = Object.freeze([
      { cadence: 'monthly', start: '2026-12-31' },
      { cadence: 'monthly', start: '2026-10-31' },
      { cadence: 'monthly', start: '2027-01-31' },
    ] as const);
    expect(
      documentIdentity(receipt, { obligation: 'recurring', periods }).filename,
    ).toBe('rct_2027_002_example_company_2026_10_to_2027_01.pdf');
    expect(periods[0].start).toBe('2026-12-31');
  });

  it('uses 103 ASCII bytes at the longest combination', () => {
    const { filename } = documentIdentity(
      {
        ...receipt,
        sequence: Number.MAX_SAFE_INTEGER,
        customerName: 'a'.repeat(48),
      },
      {
        obligation: 'recurring',
        periods: [
          { cadence: 'weekly', start: '9999-12-20' },
          { cadence: 'weekly', start: '9999-12-13' },
        ],
      },
    );
    expect(filename).toMatch(
      /^rct_2027_9007199254740991_a{48}_9999_12_13_to_9999_12_20\.pdf$/,
    );
    expect(new TextEncoder().encode(filename)).toHaveLength(103);
  });

  it.each([
    { obligation: 'recurring', periods: [] },
    { obligation: 'recurring', periods: null },
    {
      obligation: 'recurring',
      periods: [
        { cadence: 'weekly', start: '2026-12-07' },
        { cadence: 'monthly', start: '2026-12-14' },
      ],
    },
    {
      obligation: 'recurring',
      periods: [
        { cadence: 'weekly', start: '2026-12-07' },
        { cadence: 'weekly', start: '2026-12-07' },
      ],
    },
    {
      obligation: 'recurring',
      periods: [{ cadence: 'daily', start: '2026-12-31' }],
    },
    {
      obligation: 'recurring',
      periods: [{ cadence: 'monthly', start: '2026-02-29' }],
    },
    { obligation: 'deposit', periods: [] },
    { obligation: 'unknown' },
  ])('rejects malformed or inapplicable period labels %j', (context) => {
    expect(() => documentIdentity(receipt, context as never)).toThrow();
  });

  it('rejects a multi-period invoice and standalone invoice', () => {
    expect(() =>
      documentIdentity(invoice, {
        obligation: 'recurring',
        periods: [
          { cadence: 'monthly', start: '2026-10-31' },
          { cadence: 'monthly', start: '2026-11-30' },
        ],
      }),
    ).toThrow(expect.objectContaining({ code: 'invalid_document' }));
    expect(() =>
      documentIdentity(invoice, { obligation: 'standalone' }),
    ).toThrow(expect.objectContaining({ code: 'invalid_document' }));
    expect(
      documentIdentity(invoice, {
        obligation: 'recurring',
        periods: [{ cadence: 'monthly', start: '2026-11-30' }],
      }).filename,
    ).toBe('inv_2026_001_example_company_2026_11.pdf');
  });
});
