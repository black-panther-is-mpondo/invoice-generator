import { readFrozenCurrency } from './currency';
import type { Currency } from './currency';
import { isLiveInvoice, requireInvoiceState } from './document-lifecycle';
import type { NumberedInvoiceState } from './document-lifecycle';
import { fail, requireRecord, requireText } from './errors';
import { invoiceForFrozenCharge } from './invoice';
import {
  editableDecimal,
  percentageOf,
  postedAmount,
  postedDecimal,
  roundedAmount,
} from './money';

export type Stage = 'deposit' | 'final';

export interface StageTerms {
  readonly currency: Currency;
  readonly agreedTotal: string;
  readonly depositPercent: string;
  readonly deposit: string;
  readonly final: string;
}

export function calculateStages(
  currency: Currency,
  agreedTotal: string,
  depositPercent: string,
): StageTerms {
  const frozen = readFrozenCurrency(currency);
  const agreed = postedDecimal(agreedTotal, frozen, 'positive', 'agreedTotal');
  const percent = editableDecimal(depositPercent, 'positive', 'depositPercent');
  if (percent.gte('100')) {
    fail(
      'invalid_stage',
      'depositPercent',
      'Deposit percentage must be less than 100.',
    );
  }
  const deposit = roundedAmount(
    percentageOf(agreed, percent),
    frozen,
    'deposit',
  );
  const final = agreed.minus(deposit);
  if (
    postedDecimal(deposit, frozen, 'nonnegative', 'deposit').isZero() ||
    final.lte('0')
  ) {
    fail(
      'invalid_stage',
      'agreedTotal',
      'Both rounded stages must be positive.',
    );
  }
  return Object.freeze({
    currency: frozen,
    agreedTotal: agreed.toFixed(frozen.scale),
    depositPercent: percent.toFixed(),
    deposit,
    final: roundedAmount(final, frozen, 'final'),
  });
}

export interface NumberedStageInvoice {
  readonly invoiceId: string;
  readonly identifier: string;
  readonly state: NumberedInvoiceState;
  readonly settlement?: Readonly<{ allocationId: string; amount: string }>;
}

export interface StagedProject {
  readonly projectId: string;
  readonly businessId: string;
  readonly customerId: string;
  readonly state: 'draft' | 'active' | 'cancelled';
  readonly terms: StageTerms;
  readonly depositInvoices: readonly NumberedStageInvoice[];
  readonly finalInvoices: readonly NumberedStageInvoice[];
}

function readProjectTerms(
  project: StagedProject,
  hasNumberedHistory: boolean,
): StageTerms {
  requireRecord(project.terms, 'project.terms');
  const currency = readFrozenCurrency(project.terms.currency);
  if (!hasNumberedHistory) {
    return calculateStages(
      currency,
      project.terms.agreedTotal,
      project.terms.depositPercent,
    );
  }
  const agreed = postedDecimal(
    project.terms.agreedTotal,
    currency,
    'positive',
    'agreedTotal',
  );
  const deposit = postedDecimal(
    project.terms.deposit,
    currency,
    'positive',
    'deposit',
  );
  const final = postedDecimal(
    project.terms.final,
    currency,
    'positive',
    'final',
  );
  const percent = editableDecimal(
    project.terms.depositPercent,
    'positive',
    'depositPercent',
  );
  if (percent.gte('100') || !deposit.plus(final).eq(agreed)) {
    fail(
      'invalid_stage',
      'project.terms',
      'Frozen stages must conserve the agreed amount and have a valid deposit percentage.',
    );
  }
  return Object.freeze({
    currency,
    agreedTotal: agreed.toFixed(currency.scale),
    depositPercent: percent.toFixed(),
    deposit: deposit.toFixed(currency.scale),
    final: final.toFixed(currency.scale),
  });
}

function projectInvoices(project: StagedProject) {
  requireRecord(project, 'project');
  requireText(project.projectId, 'projectId');
  const live: Partial<Record<Stage, NumberedStageInvoice>> = {};
  const ids = new Set<string>();
  const identifiers = new Set<string>();
  for (const stage of ['deposit', 'final'] as const) {
    const history =
      stage === 'deposit' ? project.depositInvoices : project.finalInvoices;
    if (!Array.isArray(history)) {
      fail(
        'invalid_stage',
        stage,
        'Expected the numbered invoice history for this stage.',
      );
    }
    for (const invoice of history) {
      requireRecord(invoice, 'stage.invoice');
      const id = requireText(invoice.invoiceId, 'invoiceId');
      const identifier = requireText(
        invoice.identifier,
        'identifier',
      ).toLowerCase();
      if (ids.has(id) || identifiers.has(identifier)) {
        fail(
          'stage_conflict',
          stage,
          'Stage invoice identities and identifiers must be distinct.',
        );
      }
      ids.add(id);
      identifiers.add(identifier);
      const state = requireInvoiceState(invoice.state);
      if (
        state === 'draft' ||
        (state !== 'issued' && invoice.settlement !== undefined)
      ) {
        fail(
          'invalid_stage',
          stage,
          'Only a numbered issued invoice can have an active stage settlement.',
        );
      }
      if (isLiveInvoice(state)) {
        if (live[stage]) {
          fail(
            'stage_conflict',
            stage,
            'Only one live numbered invoice can represent a stage.',
          );
        }
        live[stage] = invoice;
      }
    }
  }
  return { live, ids, identifiers };
}

/** Use the returned frozen invoice charge and project associations for the reservation. */
export function stageInvoiceReservation(
  project: StagedProject,
  stage: Stage,
  invoiceId: string,
  identifier: string,
) {
  const { live, ids, identifiers } = projectInvoices(project);
  if (stage !== 'deposit' && stage !== 'final') {
    fail('invalid_stage', 'stage', 'Expected a deposit or final stage.');
  }
  if (project.state !== 'draft' && project.state !== 'active') {
    fail(
      'ineligible_obligation',
      'project.state',
      'Only draft or active projects can reserve a stage invoice.',
    );
  }
  if (
    live[stage] ||
    ids.has(requireText(invoiceId, 'invoiceId')) ||
    identifiers.has(requireText(identifier, 'identifier').toLowerCase())
  ) {
    fail(
      'stage_conflict',
      stage,
      'This stage needs an unused invoice identity and no live invoice.',
    );
  }
  const terms = readProjectTerms(project, ids.size > 0);
  const { currency } = terms;
  const deposit = live.deposit;
  if (stage === 'final') {
    if (deposit?.state !== 'issued' || deposit.settlement === undefined) {
      fail(
        'deposit_required',
        'deposit',
        'The deposit must be issued and fully settled.',
      );
    }
    requireRecord(deposit.settlement, 'deposit.settlement');
    requireText(
      deposit.settlement.allocationId,
      'deposit.settlement.allocationId',
    );
    if (
      postedAmount(
        deposit.settlement.amount,
        currency,
        'positive',
        'deposit.settlement.amount',
      ) !== terms.deposit
    ) {
      fail(
        'deposit_required',
        'deposit',
        'The active deposit settlement must equal the frozen deposit.',
      );
    }
  }
  return Object.freeze({
    projectId: project.projectId,
    businessId: requireText(project.businessId, 'businessId'),
    customerId: requireText(project.customerId, 'customerId'),
    stage,
    terms,
    calculation: invoiceForFrozenCharge({ currency, amount: terms[stage] }),
    depositInvoiceId: stage === 'final' ? deposit?.invoiceId : undefined,
  });
}

export function assertDepositReversible(
  project: StagedProject,
  projectId: string,
  invoiceId: string,
  allocationId: string,
): void {
  const { live } = projectInvoices(project);
  if (
    project.projectId !== projectId ||
    live.deposit?.invoiceId !== invoiceId ||
    live.deposit.settlement?.allocationId !== allocationId
  ) {
    fail(
      'settlement_conflict',
      'deposit',
      'Expected the project and active deposit settlement being reversed.',
    );
  }
  if (live.final) {
    fail(
      'stage_conflict',
      'final',
      'Resolve the live final invoice before reversing the deposit.',
    );
  }
}
