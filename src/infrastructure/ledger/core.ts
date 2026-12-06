import { z } from 'zod';
import type {
  BootstrapResult,
  Command,
  LedgerContext,
  OperationResult,
  Scope,
} from '../../application/ledger';
import {
  DEFAULT_CURRENCY_CODE,
  DEFAULT_DISPLAY_LOCALE,
} from '../../domain/currency';
import { civilDate, DEFAULT_PAYMENT_TERM_DAYS } from '../../domain/civil-date';
import { decode, failure, LedgerDatabase, translate } from './database';
import type { DatabaseOptions } from './database';
import {
  businessProfile,
  id,
  instant,
  locale,
  preferences,
  revision,
} from './schema';
import type { Audit, Row, Store } from './schema';

export interface LedgerOptions extends DatabaseOptions {
  clock?: () => Date;
  newId?: () => string;
}

export const scopeSchema = z.strictObject({ businessId: id });
export const commandSchema = scopeSchema.extend({
  generation: id,
  operationId: id,
});
export const expected = { expectedRevision: revision };
export const target = { id };
export const record = z.strictObject({ ...target, ...expected });

export function nextRevision(current: number): number {
  if (current === Number.MAX_SAFE_INTEGER)
    failure('invalid_state', 'revision exhausted');
  return current + 1;
}

export function checkRevision(
  row: { revision: number },
  expectedRevision: number,
): void {
  if (row.revision !== expectedRevision) failure('stale_revision');
}

export function canonicalJson(data: unknown): string {
  if (data === null || typeof data !== 'object') return JSON.stringify(data);
  if (Array.isArray(data)) return `[${data.map(canonicalJson).join(',')}]`;
  const fields = Object.entries(data)
    .filter(([, value]) => value !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${fields.map(([key, value]) => `${JSON.stringify(key)}:${canonicalJson(value)}`).join(',')}}`;
}

export async function sha256(bytes: BufferSource): Promise<string> {
  if (!globalThis.crypto?.subtle) failure('storage_unavailable', 'Web Crypto');
  try {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
  } catch (error) {
    throw translate(error);
  }
}

function businessDate(timestamp: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    calendar: 'iso8601',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(timestamp));
  const field = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return civilDate(
    `${field('year').padStart(4, '0')}-${field('month')}-${field('day')}`,
  );
}

export interface Mutation {
  command: Command;
  business: Row<'businesses'>;
  settings: Row<'settings'>;
  timestamp: string;
  today: string;
  digest: string;
  newId: () => string;
}
interface Outcome {
  result: OperationResult;
  subject: Audit['subjectKind'];
  reason?: string;
  effectiveDate?: string;
  unchanged?: boolean;
}

export class Operations {
  readonly db: LedgerDatabase;
  readonly newId: () => string;
  private readonly clock: () => Date;

  constructor(options: LedgerOptions, db = new LedgerDatabase(options)) {
    this.db = db;
    this.newId = () =>
      decode(
        id,
        (options.newId ?? (() => crypto.randomUUID()))(),
        'generated UUID',
      );
    this.clock = options.clock ?? (() => new Date());
  }

  private timestamp() {
    const time = this.clock();
    if (!(time instanceof Date) || !Number.isFinite(time.valueOf()))
      failure('validation', 'clock');
    return decode(instant, time.toISOString(), 'clock');
  }

  today(timeZone: string) {
    return businessDate(this.timestamp(), timeZone);
  }

  async active(): Promise<Row<'businesses'> | undefined> {
    const row = await this.db
      .rows('businesses')
      .where('activeKey')
      .equals('active')
      .first();
    return row === undefined ? undefined : this.db.read('businesses', row);
  }

  async scoped(
    businessId: string,
  ): Promise<{ business: Row<'businesses'>; settings: Row<'settings'> }> {
    const raw = await this.db.rows('businesses').get(businessId);
    if (!raw) failure('not_found', 'business');
    const business = this.db.read('businesses', raw);
    if (!business.activeKey) failure('invalid_state', 'inactive business');
    return { business, settings: await this.settings(business.id) };
  }

  private async settings(businessId: string) {
    const row = await this.db
      .rows('settings')
      .where('businessId')
      .equals(businessId)
      .first();
    if (!row) failure('corrupt_record', 'missing settings');
    return this.db.owned('settings', row, businessId);
  }

  context(): Promise<LedgerContext | undefined> {
    return this.db.run('r', ['businesses', 'settings'], async () => {
      const business = await this.active();
      return (
        business && { business, settings: await this.settings(business.id) }
      );
    });
  }

  read<T>(
    scope: Scope,
    stores: readonly Store[],
    query: (
      businessId: string,
      context: Awaited<ReturnType<Operations['scoped']>>,
    ) => Promise<T>,
  ) {
    const { businessId } = decode(scopeSchema, scope, 'scope');
    return this.db.run('r', ['businesses', 'settings', ...stores], async () =>
      query(businessId, await this.scoped(businessId)),
    );
  }

  async bootstrap(raw: unknown): Promise<BootstrapResult> {
    const input = decode(
      z.strictObject({
        profile: businessProfile,
        locale: locale.optional(),
        appearance: preferences.shape.appearance.optional(),
        operationId: id.optional(),
      }),
      raw,
      'bootstrap',
    );
    const timestamp = this.timestamp();
    const requestDigest = await sha256(
      new TextEncoder().encode(canonicalJson(input)),
    );
    return this.db.run(
      'rw',
      ['businesses', 'settings', 'audit_events'],
      async () => {
        const previous = await this.active();
        if (previous) {
          const replay =
            input.operationId &&
            (await this.db
              .rows('audit_events')
              .where('[businessId+operationId+phase]')
              .equals([previous.id, input.operationId, 'bootstrap'])
              .first());
          if (
            replay &&
            this.db.owned('audit_events', replay, previous.id).requestDigest !==
              requestDigest
          )
            failure('idempotency_mismatch');
          return {
            business: previous,
            settings: await this.settings(previous.id),
            created: Boolean(replay),
          };
        }
        if (await this.db.rows('businesses').limit(1).count())
          failure('corrupt_record', 'missing active business');
        const business: Row<'businesses'> = {
          ...input.profile,
          id: this.newId(),
          v: 1,
          activeKey: 'active',
          revision: 0,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        const settings: Row<'settings'> = {
          id: this.newId(),
          v: 1,
          businessId: business.id,
          generation: this.newId(),
          ledgerRevision: 1,
          revision: 0,
          createdAt: timestamp,
          updatedAt: timestamp,
          currencyCode: DEFAULT_CURRENCY_CODE,
          locale: input.locale ?? DEFAULT_DISPLAY_LOCALE,
          termDays: DEFAULT_PAYMENT_TERM_DAYS,
          appearance: input.appearance ?? 'system',
        };
        await this.db.add('businesses', business);
        await this.db.add('settings', settings);
        await this.db.add('audit_events', {
          id: this.newId(),
          v: 1,
          businessId: business.id,
          phase: 'bootstrap',
          subjectKind: 'business',
          subjectId: business.id,
          operationId: input.operationId ?? this.newId(),
          timestamp,
          effectiveDate: businessDate(timestamp, business.timezone),
          requestDigest,
          result: { id: business.id },
        });
        return { business, settings, created: true };
      },
    );
  }

  async write<T extends Command>(
    phase: Audit['phase'],
    schema: z.ZodType<T>,
    raw: unknown,
    stores: readonly Store[],
    apply: (input: T, context: Mutation) => Promise<Outcome>,
  ): Promise<OperationResult> {
    const input = decode(schema, raw, phase);
    const timestamp = this.timestamp();
    const digest = await sha256(
      new TextEncoder().encode(canonicalJson({ phase, input })),
    );
    return this.db.run(
      'rw',
      [
        'businesses',
        'settings',
        'audit_events',
        'operation_results',
        ...stores,
      ],
      async () => {
        const { business, settings } = await this.scoped(input.businessId);
        if (settings.generation !== input.generation)
          failure('stale_generation');
        const committed = await this.db
          .rows('operation_results')
          .where('[businessId+operationId+phase]')
          .equals([input.businessId, input.operationId, phase])
          .first();
        if (committed) {
          const event = this.db.owned(
            'operation_results',
            committed,
            input.businessId,
          );
          if (event.generation !== input.generation)
            failure('stale_generation');
          if (event.requestDigest !== digest) failure('idempotency_mismatch');
          return event.result;
        }
        const today = businessDate(timestamp, business.timezone);
        const outcome = await apply(input, {
          command: input,
          business,
          settings,
          timestamp,
          today,
          digest,
          newId: this.newId,
        });
        const result = {
          ...outcome.result,
          relatedIds: outcome.result.relatedIds && [
            ...outcome.result.relatedIds,
          ],
        };
        await this.db.add('operation_results', {
          id: this.newId(),
          v: 1,
          businessId: business.id,
          generation: input.generation,
          operationId: input.operationId,
          phase,
          requestDigest: digest,
          result,
        });
        // Record successful no-op outcomes without advancing the financial ledger or adding audit history.
        if (outcome.unchanged) return result;
        const current =
          phase === 'settings' || phase === 'appearance'
            ? await this.settings(business.id)
            : settings;
        await this.db.put('settings', {
          ...current,
          ledgerRevision: nextRevision(settings.ledgerRevision),
        });
        await this.db.add('audit_events', {
          id: this.newId(),
          v: 1,
          businessId: business.id,
          phase,
          subjectKind: outcome.subject,
          subjectId: result.id,
          operationId: input.operationId,
          timestamp,
          effectiveDate: outcome.effectiveDate ?? today,
          requestDigest: digest,
          reason: outcome.reason,
          result,
        });
        return result;
      },
    );
  }
}

export function edited<T extends { revision: number; updatedAt: string }>(
  row: T,
  timestamp: string,
) {
  return { ...row, revision: nextRevision(row.revision), updatedAt: timestamp };
}

export function created(context: Mutation) {
  return {
    id: context.newId(),
    v: 1 as const,
    businessId: context.business.id,
    createdAt: context.timestamp,
    updatedAt: context.timestamp,
    revision: 0,
  };
}
