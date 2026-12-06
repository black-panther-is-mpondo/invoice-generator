import type {
  Command,
  CustomerView,
  FrozenCurrency,
  LedgerPort,
  OperationResult,
  PaymentSelection,
  Revision,
  Scope,
  Target,
} from './ledger';
import type { PlanState, ScheduleRecord } from '../domain/recurring';

export interface PlanCursor {
  state: PlanState;
  id: string;
}
export interface PlanSummary {
  id: string;
  revision: number;
  state: PlanState;
  schedule: ScheduleRecord;
  nextIndex: number;
  customerName: string;
}
export interface PlanDetail extends PlanSummary {
  generation: string;
  today: string;
  customer: CustomerView;
  needsReconcile: boolean;
}
export interface PeriodItem {
  index: number;
  start: string;
  endExclusive: string;
  dueDate: string;
  amount: string;
  currency: FrozenCurrency;
  record?: Target & Revision;
  state: 'upcoming' | 'open' | 'overdue' | 'paid' | 'cancelled';
  invoice?: { id: string; identifier: string; state: 'pending_pdf' | 'issued' };
  draftId?: string;
  paymentId?: string;
  reason?: string;
}
export interface PeriodPaymentReview {
  planId: string;
  planRevision: number;
  generation: string;
  customerId: string;
  customerName: string;
  description: string;
  currency: FrozenCurrency;
  amount: string;
  periods: readonly PeriodItem[];
  targets: readonly Extract<PaymentSelection, { kind: 'period' }>[];
}
export const MAX_SELECTED_PERIODS = 100;
export interface PeriodDraftRequest extends Command, Revision {
  planId: string;
  index: number;
  issueDate: string;
  notes?: string;
  period?: Target & Revision;
  record?: Target & Revision;
}
export interface RecurringLedger extends Pick<
  LedgerPort,
  | 'createPlan'
  | 'changePlanState'
  | 'changePlanPrice'
  | 'cancelPeriod'
  | 'invoiceDetail'
> {
  listPlans(
    scope: Scope,
    query?: {
      customerId?: string;
      prefix?: string;
      after?: PlanCursor;
      limit?: number;
    },
  ): Promise<{ items: readonly PlanSummary[]; next?: PlanCursor }>;
  planDetail(scope: Scope, id: string): Promise<PlanDetail>;
  periodPage(
    scope: Scope,
    id: string,
    fromIndex?: number,
  ): Promise<{ items: readonly PeriodItem[]; nextIndex?: number }>;
  periodDetail(scope: Scope, id: string, index: number): Promise<PeriodItem>;
  reviewPeriodPayment(
    scope: Scope,
    id: string,
    indices: readonly number[],
  ): Promise<PeriodPaymentReview>;
  savePeriodDraft(input: PeriodDraftRequest): Promise<OperationResult>;
  reconcilePlan(
    scope: Scope,
    id: string,
    generation: string,
    continueWork?: () => boolean,
  ): Promise<void>;
  reconcileAll(
    scope: Scope,
    generation: string,
    continueWork?: () => boolean,
  ): Promise<void>;
}
