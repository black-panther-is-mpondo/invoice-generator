export type DomainErrorCode =
  | 'invalid_input'
  | 'unsupported_currency'
  | 'currency_mismatch'
  | 'invalid_decimal'
  | 'decimal_limit'
  | 'amount_sign'
  | 'excess_precision'
  | 'amount_overflow'
  | 'line_count'
  | 'invalid_discount'
  | 'invalid_stage'
  | 'stage_conflict'
  | 'deposit_required'
  | 'invalid_date'
  | 'date_range'
  | 'date_order'
  | 'invalid_schedule'
  | 'invalid_price_boundary'
  | 'frozen_period'
  | 'invalid_transition'
  | 'document_conflict'
  | 'pending_invoice'
  | 'ineligible_obligation'
  | 'settlement_conflict'
  | 'allocation_mismatch'
  | 'invalid_payment'
  | 'invalid_sequence'
  | 'sequence_exhausted'
  | 'invalid_document';

export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export function fail(
  code: DomainErrorCode,
  field: string,
  message: string,
): never {
  throw new DomainError(code, field, message);
}

export function requireRecord(value: unknown, field: string): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail('invalid_input', field, 'Expected an object.');
  }
}

export function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    fail('invalid_input', field, 'Expected nonblank text.');
  }
  return value;
}

export function requireInteger(
  value: unknown,
  minimum: number,
  maximum: number,
  code: DomainErrorCode,
  field: string,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    fail(
      code,
      field,
      `Expected a safe integer from ${minimum} through ${maximum}.`,
    );
  }
  return value;
}
