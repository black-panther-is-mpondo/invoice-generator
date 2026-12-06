import type {
  Command,
  ConfirmPayment,
  DocumentView,
  LedgerPort,
  OriginalDocument,
  PaymentView,
  PreparedPdf,
  ReceiptPayload,
  Scope,
} from './ledger';
import { LedgerError } from './ledger';

export type PaymentDetail = Awaited<ReturnType<LedgerPort['payment']>> & {
  generation: string;
  receipt?: { id: string; payload: ReceiptPayload; document: DocumentView };
  reversal?: {
    id: string;
    amount: string;
    effectiveDate: string;
    reason: string;
  };
};

export interface PaymentCursor {
  currencyCode: string;
  effectiveDate: string;
  id: string;
}

export interface PaymentQuery {
  customerId?: string;
  projectId?: string;
  planId?: string;
  currencyCode?: string;
  prefix?: string;
  from?: string;
  through?: string;
  after?: PaymentCursor;
  limit?: number;
}

export interface PaymentListItem {
  id: string;
  customerName: string;
  amount: string;
  currency: PaymentView['currency'];
  effectiveDate: string;
  kind: 'allocated' | 'standalone';
  reversed: boolean;
  receipt?: { identifier: string; state: DocumentView['state'] };
  reference?: string;
}

export interface ReceiptLedger extends Pick<
  LedgerPort,
  'reserveReceipt' | 'finalise' | 'original' | 'logoOriginal'
> {
  paymentDetail(scope: Scope, id: string): Promise<PaymentDetail>;
}

export interface PaymentLedger
  extends
    ReceiptLedger,
    Pick<
      LedgerPort,
      | 'confirmPayment'
      | 'duplicateCandidates'
      | 'reversePayment'
      | 'invoiceDetail'
      | 'invoiceToday'
    > {
  listPayments(
    scope: Scope,
    query?: PaymentQuery,
  ): Promise<{ items: readonly PaymentListItem[]; next?: PaymentCursor }>;
}

export interface ReceiptRenderer {
  renderReceipt(payload: ReceiptPayload, logo?: Blob): Promise<PreparedPdf>;
}

export type ReceiptResult =
  | { state: 'issued'; detail: PaymentDetail; original: OriginalDocument }
  | { state: 'issued'; detail: PaymentDetail; error: unknown }
  | { state: 'pending_pdf'; detail: PaymentDetail; error: unknown }
  | { state: 'void' | 'reversed'; detail: PaymentDetail };

function currentGeneration(detail: PaymentDetail, command: Command) {
  if (detail.generation !== command.generation)
    throw new LedgerError('stale_generation');
}

/** The payment commits separately. This use case never confirms a payment. */
export function receiptIssuance(
  ledger: ReceiptLedger,
  renderer: ReceiptRenderer,
) {
  let running = false;
  let prepared:
    | {
        documentId: string;
        generation: string;
        revision: number;
        operationId: string;
        pdf: PreparedPdf;
      }
    | undefined;
  async function read(command: Command, paymentId: string) {
    const detail = await ledger.paymentDetail(
      { businessId: command.businessId },
      paymentId,
    );
    currentGeneration(detail, command);
    return detail;
  }

  async function terminal(
    detail: PaymentDetail,
  ): Promise<ReceiptResult | undefined> {
    const receipt = detail.receipt;
    if (receipt?.document.state === 'issued') {
      try {
        const original = await ledger.original(
          { businessId: detail.payment.businessId },
          receipt.document.id,
        );
        if (
          original.metadata.id !== receipt.document.id ||
          original.metadata.sha256 !== receipt.document.sha256
        )
          throw new LedgerError('corrupt_record', false, 'receipt original');
        return { state: 'issued', detail, original };
      } catch (error) {
        return { state: 'issued', detail, error };
      }
    }
    if (receipt?.document.state === 'void') return { state: 'void', detail };
    if (detail.reversalId || detail.payment.kind === 'reversal')
      return { state: 'reversed', detail };
  }

  async function recover(
    command: Command,
    paymentId: string,
  ): Promise<ReceiptResult> {
    const detail = await read(command, paymentId);
    const finished = await terminal(detail);
    if (finished) {
      prepared = undefined;
      return finished;
    }
    const receipt = detail.receipt;
    if (!receipt || receipt.document.state !== 'pending_pdf')
      throw new LedgerError('invalid_state', false, 'receipt reservation');
    const doc = receipt.document;
    try {
      if (
        prepared?.documentId !== doc.id ||
        prepared.generation !== command.generation ||
        prepared.revision !== doc.revision ||
        prepared.operationId !== command.operationId
      ) {
        const logo = receipt.payload.issuer.logoId
          ? await ledger.logoOriginal(
              { businessId: command.businessId },
              receipt.payload.issuer.logoId,
            )
          : undefined;
        const pdf = await renderer.renderReceipt(receipt.payload, logo?.blob);
        if (pdf.payloadVersion !== receipt.payload.version)
          throw new LedgerError(
            'validation',
            false,
            'receipt renderer version',
          );
        prepared = {
          documentId: doc.id,
          generation: command.generation,
          revision: doc.revision,
          operationId: command.operationId,
          pdf,
        };
      }
      await ledger.finalise({
        ...command,
        id: doc.id,
        expectedRevision: doc.revision,
        ...prepared.pdf,
      });
      prepared = undefined;
    } catch (error) {
      try {
        const observed = await read(command, paymentId);
        const settled = await terminal(observed);
        if (settled) {
          prepared = undefined;
          return settled;
        }
      } catch (recoveryError) {
        if (
          recoveryError instanceof LedgerError &&
          recoveryError.code === 'stale_generation'
        )
          throw recoveryError;
      }
      return { state: 'pending_pdf', detail, error };
    }
    const observed = await read(command, paymentId);
    const settled = await terminal(observed);
    if (settled) return settled;
    throw new LedgerError(
      'corrupt_record',
      false,
      'receipt finalisation state',
    );
  }

  async function exclusive<T>(action: () => Promise<T>) {
    if (running)
      throw new LedgerError('conflict', false, 'receipt issuance in progress');
    running = true;
    try {
      return await action();
    } finally {
      running = false;
    }
  }

  return {
    issue(
      command: Command & { paymentId: string },
      finaliseOperationId: string,
    ) {
      return exclusive(async () => {
        const before = await read(command, command.paymentId);
        const finished = await terminal(before);
        if (finished) return finished;
        const result = await ledger.reserveReceipt(command);
        if (!result.documentId)
          throw new LedgerError(
            'corrupt_record',
            false,
            'receipt reservation result',
          );
        return recover(
          {
            businessId: command.businessId,
            generation: command.generation,
            operationId: finaliseOperationId,
          },
          command.paymentId,
        );
      });
    },
    retryPending(command: Command, paymentId: string) {
      return exclusive(() => recover(command, paymentId));
    },
  };
}

export function duplicateInput(request: ConfirmPayment) {
  return {
    customerId: request.customerId,
    currencyCode: request.currencyCode,
    frozenScale: request.frozenScale,
    amount: request.amount,
    receivedDate: request.receivedDate,
    reference: request.reference,
  };
}
