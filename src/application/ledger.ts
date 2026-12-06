import type { Discount, InvoiceCalculation } from '../domain/invoice';
import type { Cadence, DueRule, PlanState } from '../domain/recurring';
import type { Stage } from '../domain/staged-project';
import type { DocumentKind } from '../domain/document-identity';
import type { InvoiceState, ReceiptState } from '../domain/document-lifecycle';

export type LedgerErrorCode =
  | 'validation'
  | 'corrupt_record'
  | 'not_found'
  | 'scope_mismatch'
  | 'stale_revision'
  | 'stale_review'
  | 'stale_generation'
  | 'conflict'
  | 'duplicate_payment'
  | 'idempotency_mismatch'
  | 'sequence_exhausted'
  | 'invalid_state'
  | 'storage_unavailable'
  | 'quota'
  | 'transaction'
  | 'upgrade'
  | 'reload_required'
  | 'blocked';

export class LedgerError extends Error {
  constructor(
    readonly code: LedgerErrorCode,
    readonly retryable = false,
    readonly detail?: string,
    readonly candidateIds?: readonly string[],
  ) {
    super(detail ? `${code} (${detail})` : code);
    this.name = 'LedgerError';
  }
}

export interface Scope {
  businessId: string;
}
export interface Command extends Scope {
  generation: string;
  operationId: string;
}
export interface Revision {
  expectedRevision: number;
}
export interface Target {
  id: string;
}
export interface Dated {
  effectiveDate: string;
}
export interface Reason {
  reason: string;
}
export interface FrozenCurrency {
  code: string;
  scale: number;
}
export interface Profile {
  name: string;
  email?: string;
  phone?: string;
  address?: string;
}
export interface BusinessProfile extends Profile {
  timezone: string;
  descriptor?: string;
  banking?: string;
}
export interface Preferences {
  currencyCode: string;
  locale: string;
  termDays: number;
  appearance: 'system' | 'light' | 'dark';
  notes?: string;
  termsLine?: string;
  footer?: string;
}
export type AppearancePreference = Preferences['appearance'];
export interface Bootstrap {
  operationId?: string;
  appearance?: AppearancePreference;
  profile: BusinessProfile;
  locale?: string;
}
export interface ServiceInput {
  name: string;
  description: string;
  unitRate: string;
  currencyCode: string;
}
export type Edit<T> = Command & { value: T; record?: Target & Revision };
export type DraftOrigin =
  | { kind: 'standard' | 'ad_hoc' }
  | { kind: Stage; projectId: string }
  | { kind: 'recurring'; planId: string; periodIndex: number };
export type DraftTerms =
  | { kind: 'calendar_days'; days?: number }
  | { kind: 'explicit'; dueDate: string };
export interface DraftLine {
  description: string;
  quantity: string;
  unitRate: string;
  serviceId?: string;
}
export interface DraftInput {
  customerId: string;
  currencyCode: string;
  origin: DraftOrigin;
  lines: (DraftLine & { id?: string })[];
  discount: Discount;
  issueDate: string;
  terms?: DraftTerms;
  notes?: string;
}
export interface ProjectInput {
  customerId: string;
  description: string;
  currencyCode: string;
  agreedTotal: string;
  depositPercent: string;
}
export interface PlanInput {
  customerId: string;
  description: string;
  currencyCode: string;
  start: string;
  end?: string;
  cadence: Cadence;
  due: DueRule;
  initialCharge: string;
}
export type PaymentSelection =
  | {
      kind: 'invoice';
      invoiceId: string;
      amount: string;
      expectedRevision: number;
    }
  | {
      kind: 'period';
      planId: string;
      index: number;
      amount: string;
      expectedPlanRevision: number;
      period?: Target & Revision;
    };
export interface DuplicateInput {
  customerId: string;
  currencyCode: string;
  amount: string;
  receivedDate: string;
  reference?: string;
  frozenScale?: number;
}
export interface ConfirmPayment extends Command, DuplicateInput {
  confirmed: true;
  method: string;
  reviewedCandidateIds?: string[];
  allocation:
    | { kind: 'standalone'; purpose: string }
    | { kind: 'allocated'; targets: PaymentSelection[] };
}
export interface PreparedPdf {
  blob: Blob;
  sha256?: string;
  payloadVersion: 1;
}
export interface OperationResult {
  id: string;
  documentId?: string;
  more?: boolean;
  relatedIds?: readonly string[];
}
export interface RecordView extends Scope, Target {}
export interface SettingsView extends RecordView, Preferences, RevisionView {
  generation: string;
  ledgerRevision: number;
  numberingLocked?: boolean;
}
export interface RevisionView {
  revision: number;
}
export interface LedgerContext {
  business: BusinessProfile & Target & RevisionView & { logoId?: string };
  settings: SettingsView;
}
export interface FrozenParties {
  issuer: BusinessProfile & Target & { logoId?: string };
  customer: Profile & Target;
  locale: string;
  footer?: string;
}
export interface FrozenPeriod {
  id: string;
  planId: string;
  cadence: Cadence;
  index: number;
  start: string;
  endExclusive: string;
  dueDate: string;
  description: string;
  priceEffectiveFrom: string;
  amount: string;
}
export interface FrozenStage {
  projectId: string;
  stage: Stage;
  description: string;
  agreedTotal: string;
  depositPercent: string;
  deposit: string;
  final: string;
  depositInvoiceId?: string;
  depositIdentifier?: string;
}
export interface InvoicePayload extends FrozenParties {
  version: 1;
  renderer: 'a4-monochrome-v1';
  identifier: string;
  issueDate: string;
  dueDate: string;
  currency: FrozenCurrency;
  subtotal: string;
  discount: string;
  total: string;
  lines: readonly (DraftLine & { total: string })[];
  notes?: string;
  termsLine?: string;
  period?: FrozenPeriod;
  stage?: FrozenStage;
  applied?: string;
  stillDue?: string;
}

export interface ReviewedInvoiceTerms {
  content: FrozenParties & { notes?: string };
  issueDate: string;
  dueDate: string;
  terms:
    | { kind: 'calendar_days'; days: number }
    | { kind: 'explicit'; dueDate: string }
    | { kind: 'recurring'; periodDueDate: string };
  currency: FrozenCurrency;
  subtotal: string;
  discount: string;
  total: string;
  lines: readonly (DraftLine & { total: string })[];
  termsLine?: string;
  stage?: FrozenStage;
  period?: Omit<FrozenPeriod, 'id'>;
  applied?: string;
  stillDue?: string;
  revisions: {
    settings?: number;
    project?: number;
    plan?: number;
    period?: { id: string; revision: number };
  };
}

export interface InvoiceReview extends Target, Revision {
  review: ReviewedInvoiceTerms;
}
export interface ReceiptInputs extends FrozenParties {
  version: 1;
  currency: FrozenCurrency;
  amount: string;
  receivedDate: string;
  method: string;
  reference?: string;
  purpose?: string;
  allocations: readonly {
    id: string;
    targetKind: 'invoice' | 'period';
    targetId: string;
    amount: string;
    identifier?: string;
    period?: FrozenPeriod;
    stage?: FrozenStage;
    remainingProjectBalance?: string;
    invoiceOrigin?: 'standard' | 'ad_hoc' | Stage;
  }[];
}
export interface ReceiptPayload extends ReceiptInputs {
  renderer: 'a4-monochrome-v1';
  identifier: string;
  receiptDate: string;
}
export interface DocumentView extends RecordView {
  kind: DocumentKind | 'logo';
  state: 'pending_pdf' | 'issued' | 'void' | 'cancelled' | 'asset';
  mime: string;
  identifier?: string;
  filename?: string;
  sha256?: string;
  byteLength?: number;
  ownerId?: string;
  revision: number;
  artifact?: 'original' | 'missing_original';
}
export interface OriginalDocument {
  metadata: DocumentView;
  blob: Blob;
}
export interface InvoiceView extends RecordView, RevisionView {
  state: InvoiceState;
  customerId: string;
  origin: DraftOrigin;
  currency: FrozenCurrency;
  issueDate: string;
  documentId?: string;
  payload?: InvoicePayload;
  activeAllocationId?: string;
}
export type InvoiceSettlement =
  'open' | 'overdue' | 'paid' | 'zero' | 'period_cancelled';
export interface InvoiceListItem extends RecordView {
  state: InvoiceState;
  origin: DraftOrigin['kind'];
  customerName: string;
  identifier?: string;
  issueDate: string;
  dueDate?: string;
  currency: FrozenCurrency;
  total: string;
  settlement?: InvoiceSettlement;
}
export interface InvoiceCursor extends Target {
  issueDate: string;
}
export interface InvoiceQuery {
  customerId?: string;
  planId?: string;
  prefix?: string;
  state?: InvoiceState | InvoiceSettlement;
  currencyCode?: string;
  from?: string;
  through?: string;
  order?: 'newest' | 'oldest';
  after?: InvoiceCursor;
  limit?: number;
}
export interface InvoiceDraftView {
  generation: string;
  input: Omit<DraftInput, 'lines'> & { lines: (DraftLine & Target)[] };
  customer: CustomerView;
  calculation: Omit<InvoiceCalculation, 'currency'>;
  dueDate?: string;
}
export interface InvoiceDetail extends InvoiceListItem, RevisionView {
  generation: string;
  draft?: InvoiceDraftView;
  payload?: InvoicePayload;
  document?: DocumentView;
  reason?: string;
  effectiveDate?: string;
}
export interface PaymentView extends RecordView {
  kind: 'allocated' | 'standalone' | 'reversal';
  customerId: string;
  currency: FrozenCurrency;
  amount: string;
  effectiveDate: string;
  receiptInputs?: ReceiptInputs;
  reversesPaymentId?: string;
}
export interface Page {
  after?: string;
  limit?: number;
}

export type CustomerView = Profile &
  RecordView &
  RevisionView & { archivedAt?: string };
export type ServiceView = ServiceInput &
  RecordView &
  RevisionView & { archivedAt?: string };
export interface DirectoryCursor {
  nameKey: string;
  id: string;
}
export interface DirectoryQuery {
  prefix?: string;
  visibility?: 'active' | 'archived';
  after?: DirectoryCursor;
  limit?: number;
}
export interface ServiceQuery extends DirectoryQuery {
  currencyCode?: string;
}
export interface DirectoryPage<T> {
  items: readonly T[];
  next?: DirectoryCursor;
}
export interface BootstrapResult extends LedgerContext {
  created: boolean;
}

export type WorkspaceLedger = Pick<
  LedgerPort,
  | 'open'
  | 'close'
  | 'bootstrap'
  | 'context'
  | 'updateBusiness'
  | 'updateSettings'
  | 'updateAppearance'
  | 'replaceLogo'
  | 'removeLogo'
  | 'logoOriginal'
  | 'saveCustomer'
  | 'saveService'
  | 'archiveCustomer'
  | 'archiveService'
  | 'listCustomers'
  | 'listServices'
  | 'customer'
  | 'service'
  | 'sequence'
  | 'setSequenceFloor'
>;

export interface LedgerPort {
  open(): Promise<void>;
  close(): void;
  bootstrap(input: Bootstrap): Promise<BootstrapResult>;
  context(): Promise<LedgerContext | undefined>;
  updateBusiness(
    input: Command & Revision & { value: BusinessProfile },
  ): Promise<OperationResult>;
  updateSettings(
    input: Command & Revision & { value: Preferences },
  ): Promise<OperationResult>;
  updateAppearance(
    input: Command & Revision & { appearance: AppearancePreference },
  ): Promise<OperationResult>;
  removeLogo(input: Command & Revision): Promise<OperationResult>;
  listCustomers(
    scope: Scope,
    query?: DirectoryQuery,
  ): Promise<DirectoryPage<CustomerView>>;
  listServices(
    scope: Scope,
    query?: ServiceQuery,
  ): Promise<DirectoryPage<ServiceView>>;
  replaceLogo(
    input: Command & Revision & { blob: Blob; sourceName: string },
  ): Promise<OperationResult>;
  saveCustomer(input: Edit<Profile>): Promise<OperationResult>;
  saveService(input: Edit<ServiceInput>): Promise<OperationResult>;
  archiveCustomer(input: Command & Revision & Target): Promise<OperationResult>;
  archiveService(input: Command & Revision & Target): Promise<OperationResult>;
  saveDraft(input: Edit<DraftInput>): Promise<OperationResult>;
  duplicateDraft(input: Command & Revision & Target): Promise<OperationResult>;
  createProject(
    input: Command & { value: ProjectInput },
  ): Promise<OperationResult>;
  createPlan(input: Command & { value: PlanInput }): Promise<OperationResult>;
  reconcile(
    input: Command & Revision & Target & { through: string },
  ): Promise<OperationResult>;
  changePlanState(
    input: Command &
      Revision &
      Target & { today: string; state: PlanState; reason?: string },
  ): Promise<OperationResult>;
  changePlanPrice(
    input: Command &
      Revision &
      Target & { today: string; effectiveFrom: string; amount: string },
  ): Promise<OperationResult>;
  setSequenceFloor(
    input: Command & {
      kind: DocumentKind;
      year: number;
      floor: number;
      expectedRevision?: number;
    },
  ): Promise<OperationResult>;
  reviewInvoice(scope: Scope, id: string): Promise<InvoiceReview>;
  listInvoices(
    scope: Scope,
    query?: InvoiceQuery,
  ): Promise<{
    items: readonly InvoiceListItem[];
    next?: InvoiceCursor;
  }>;
  invoiceDetail(scope: Scope, id: string): Promise<InvoiceDetail>;
  invoiceToday(scope: Scope): Promise<string>;
  reserveInvoice(input: Command & InvoiceReview): Promise<OperationResult>;
  reserveReceipt(
    input: Command & { paymentId: string },
  ): Promise<OperationResult>;
  finalise(
    input: Command & Revision & Target & PreparedPdf,
  ): Promise<OperationResult & { original: OriginalDocument }>;
  voidInvoice(
    input: Command & Revision & Target & Reason,
  ): Promise<OperationResult>;
  cancelInvoice(
    input: Command & Revision & Target & Reason & Dated,
  ): Promise<OperationResult>;
  cancelPeriod(
    input: Command & Revision & Target & Reason & Dated,
  ): Promise<OperationResult>;
  confirmPayment(input: ConfirmPayment): Promise<OperationResult>;
  reversePayment(
    input: Command & { paymentId: string; today: string } & Reason & Dated,
  ): Promise<OperationResult>;
  duplicateCandidates(
    scope: Scope,
    input: DuplicateInput,
  ): Promise<readonly PaymentView[]>;
  customer(
    scope: Scope,
    id: string,
  ): Promise<Profile & RecordView & RevisionView & { archivedAt?: string }>;
  service(
    scope: Scope,
    id: string,
  ): Promise<
    ServiceInput & RecordView & RevisionView & { archivedAt?: string }
  >;
  invoice(
    scope: Scope,
    id: string,
  ): Promise<{
    invoice: InvoiceView;
    lines: readonly DraftLine[];
    calculation: Omit<InvoiceCalculation, 'currency'>;
  }>;
  payment(
    scope: Scope,
    id: string,
  ): Promise<{
    payment: PaymentView;
    reversalId?: string;
    allocations: readonly (RecordView & {
      targetKind: 'invoice' | 'period';
      targetId: string;
      amount: string;
      reversedAllocationId?: string;
    })[];
  }>;
  receipt(
    scope: Scope,
    id: string,
  ): Promise<
    RecordView & {
      state: ReceiptState;
      documentId: string;
      payload: ReceiptPayload;
    }
  >;
  project(
    scope: Scope,
    id: string,
  ): Promise<
    RecordView &
      RevisionView & {
        state: string;
        depositInvoiceId?: string;
        finalInvoiceId?: string;
      }
  >;
  projectHistory(
    scope: Scope,
    id: string,
    page?: Page,
  ): Promise<readonly InvoiceView[]>;
  plan(
    scope: Scope,
    id: string,
  ): Promise<
    RecordView & RevisionView & { state: PlanState; nextIndex: number }
  >;
  periods(
    scope: Scope,
    planId: string,
    page?: Page,
  ): Promise<
    readonly (FrozenPeriod &
      RecordView &
      RevisionView & {
        state: string;
        activeAllocationId?: string;
        invoiceId?: string;
      })[]
  >;
  document(scope: Scope, id: string): Promise<DocumentView>;
  original(scope: Scope, id: string): Promise<OriginalDocument>;
  logoOriginal(scope: Scope, id: string): Promise<OriginalDocument>;
  pending(scope: Scope, page?: Page): Promise<readonly DocumentView[]>;
  sequence(
    scope: Scope,
    kind: DocumentKind,
    year: number,
  ): Promise<
    | (RecordView & {
        floor: number;
        next?: number;
        exhausted: boolean;
        revision: number;
      })
    | undefined
  >;
  audit(
    scope: Scope,
    operationId: string,
  ): Promise<
    readonly (RecordView & {
      phase: string;
      subjectId: string;
      timestamp: string;
      effectiveDate: string;
      reason?: string;
      requestDigest: string;
    })[]
  >;
}

export type InvoiceWorkspace = Pick<
  LedgerPort,
  | 'listInvoices'
  | 'invoiceDetail'
  | 'invoiceToday'
  | 'saveDraft'
  | 'duplicateDraft'
  | 'reviewInvoice'
  | 'voidInvoice'
  | 'cancelInvoice'
  | 'original'
>;
