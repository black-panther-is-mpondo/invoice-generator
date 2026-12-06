import { civilDate } from './civil-date';
import type { CivilDate } from './civil-date';
import { fail, requireInteger, requireRecord } from './errors';
import { MAX_RECURRING_PERIODS, requireCadence } from './recurring';
import type { Cadence } from './recurring';

export type DocumentKind = 'invoice' | 'receipt';

interface DocumentNumberInput {
  readonly kind: DocumentKind;
  readonly documentDate: string;
  readonly sequence: number;
  readonly customerName: string;
}

interface PeriodLabel {
  readonly cadence: Cadence;
  readonly start: string;
}

type FilenameContext =
  | Readonly<{
      obligation: 'standard' | 'ad_hoc' | 'deposit' | 'final' | 'standalone';
      periods?: never;
    }>
  | Readonly<{ obligation: 'recurring'; periods: readonly PeriodLabel[] }>;

export const FIRST_SEQUENCE = 1;
const MAX_NAME_LENGTH = 65_536;

export function documentNamespace(kind: DocumentKind, documentDate: string) {
  if (kind !== 'invoice' && kind !== 'receipt') {
    fail('invalid_document', 'kind', 'Expected an invoice or receipt.');
  }
  const date = civilDate(documentDate, 'documentDate');
  return Object.freeze({ kind, year: date.slice(0, 4) });
}

export function validateSequence(value: unknown): number {
  return requireInteger(
    value,
    FIRST_SEQUENCE,
    Number.MAX_SAFE_INTEGER,
    'invalid_sequence',
    'sequence',
  );
}

export function sequenceAtFloor(
  next: number = FIRST_SEQUENCE,
  floor: number = FIRST_SEQUENCE,
): number {
  return Math.max(validateSequence(next), validateSequence(floor));
}

export function nextSequence(used: number): number {
  if (validateSequence(used) === Number.MAX_SAFE_INTEGER) {
    fail(
      'sequence_exhausted',
      'sequence',
      'This document namespace has exhausted its safe integers.',
    );
  }
  return used + 1;
}

export function customerSlug(name: unknown): string {
  if (typeof name !== 'string' || name.length > MAX_NAME_LENGTH) {
    fail(
      'invalid_document',
      'customerName',
      'Expected a customer name of at most 65,536 code units.',
    );
  }
  return (
    name
      .trim()
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48)
      .replace(/_+$/g, '') || 'client'
  );
}

export function documentIdentifier(input: DocumentNumberInput): string {
  requireRecord(input, 'document');
  const { kind, year } = documentNamespace(input.kind, input.documentDate);
  const prefix = kind === 'invoice' ? 'inv' : 'rct';
  const sequence = String(validateSequence(input.sequence)).padStart(3, '0');
  return `${prefix}_${year}_${sequence}_${customerSlug(input.customerName)}`;
}

function formatLabel(date: CivilDate, cadence: Cadence): string {
  return (cadence === 'monthly' ? date.slice(0, 7) : date).replaceAll('-', '_');
}

function periodSuffix(
  periods: readonly PeriodLabel[],
  kind: DocumentKind,
): string {
  if (
    !Array.isArray(periods) ||
    periods.length < 1 ||
    periods.length > MAX_RECURRING_PERIODS ||
    (kind === 'invoice' && periods.length !== 1)
  ) {
    fail(
      'invalid_document',
      'periods',
      'An invoice has one period; a recurring receipt needs at least one period.',
    );
  }
  const starts = new Set<CivilDate>();
  let earliest: CivilDate | undefined;
  let latest: CivilDate | undefined;
  let cadence: Cadence | undefined;
  for (const period of periods as readonly PeriodLabel[]) {
    requireRecord(period, 'period');
    const currentCadence = requireCadence(period.cadence);
    cadence ??= currentCadence;
    const start = civilDate(period.start, 'period.start');
    if (cadence !== currentCadence || starts.has(start)) {
      fail(
        'invalid_document',
        'periods',
        'Covered period dates must be distinct and share one cadence.',
      );
    }
    starts.add(start);
    if (earliest === undefined || start < earliest) earliest = start;
    if (latest === undefined || start > latest) latest = start;
  }
  const first = formatLabel(earliest!, cadence!);
  return periods.length === 1
    ? `_${first}`
    : `_${first}_to_${formatLabel(latest!, cadence!)}`;
}

export function documentIdentity(
  input: DocumentNumberInput,
  context: FilenameContext,
) {
  const identifier = documentIdentifier(input);
  requireRecord(context, 'filename');
  let suffix = '';
  switch (context.obligation) {
    case 'recurring':
      suffix = periodSuffix(context.periods, input.kind);
      break;
    case 'standalone':
      if (input.kind !== 'receipt') {
        fail(
          'invalid_document',
          'obligation',
          'Standalone payments can only produce receipts.',
        );
      }
      break;
    case 'standard':
    case 'ad_hoc':
    case 'deposit':
    case 'final':
      break;
    default:
      fail(
        'invalid_document',
        'obligation',
        'Expected a supported document obligation.',
      );
  }
  if (context.obligation !== 'recurring' && context.periods !== undefined) {
    fail(
      'invalid_document',
      'periods',
      'Period labels require a recurring obligation.',
    );
  }
  return Object.freeze({ identifier, filename: `${identifier}${suffix}.pdf` });
}
