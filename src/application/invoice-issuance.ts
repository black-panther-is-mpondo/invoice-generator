import { LedgerError } from './ledger';
import type {
  Command,
  FrozenPeriod,
  InvoiceDetail,
  InvoicePayload,
  InvoiceReview,
  LedgerPort,
  OriginalDocument,
  PreparedPdf,
  ReviewedInvoiceTerms,
} from './ledger';

export type InvoicePreview = Omit<
  InvoicePayload,
  'version' | 'renderer' | 'identifier' | 'period'
> & { period?: Pick<FrozenPeriod, 'start' | 'endExclusive'> };

export function invoicePreview(review: ReviewedInvoiceTerms): InvoicePreview {
  return {
    ...review.content,
    issueDate: review.issueDate,
    dueDate: review.dueDate,
    currency: review.currency,
    subtotal: review.subtotal,
    discount: review.discount,
    total: review.total,
    lines: review.lines,
    termsLine: review.termsLine,
    stage: review.stage,
    period: review.period,
    applied: review.applied,
    stillDue: review.stillDue,
  };
}

export class PdfLayoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfLayoutError';
  }
}

export interface InvoiceRenderer {
  render(payload: InvoicePayload, logo?: Blob): Promise<PreparedPdf>;
}

type IssuanceLedger = Pick<
  LedgerPort,
  'reserveInvoice' | 'invoiceDetail' | 'logoOriginal' | 'finalise' | 'original'
>;

export type InvoiceIssuanceResult =
  | { state: 'issued'; invoice: InvoiceDetail; original: OriginalDocument }
  | { state: 'issued'; invoice: InvoiceDetail; error: unknown }
  | { state: 'pending_pdf'; invoice: InvoiceDetail; error: unknown }
  | {
      state: 'reservation_unverified';
      id: string;
      documentId: string;
      error: unknown;
    }
  | { state: 'cancelled' | 'void'; invoice: InvoiceDetail };

/** Keep this session and the confirmed request while a response is uncertain.
 * After reload, resume from the persisted invoice with a fresh operation UUID.
 */
export function invoiceIssuance(
  ledger: IssuanceLedger,
  renderer: InvoiceRenderer,
) {
  let prepared:
    | {
        documentId: string;
        generation: string;
        revision: number;
        operationId: string;
        pdf: PreparedPdf;
      }
    | undefined;
  let running = false;

  async function current(command: Command, id: string, documentId?: string) {
    const invoice = await ledger.invoiceDetail(
      { businessId: command.businessId },
      id,
    );
    if (invoice.generation !== command.generation)
      throw new LedgerError('stale_generation');
    if (
      invoice.state === 'draft' ||
      !invoice.document ||
      !invoice.payload ||
      (documentId && invoice.document.id !== documentId)
    )
      throw new LedgerError('invalid_state', false, 'invoice reservation');
    return { invoice, document: invoice.document, payload: invoice.payload };
  }

  async function terminal(
    { invoice, document }: Awaited<ReturnType<typeof current>>,
    committed?: OriginalDocument,
  ): Promise<InvoiceIssuanceResult | undefined> {
    if (invoice.state === 'void' || invoice.state === 'cancelled') {
      return { state: invoice.state, invoice };
    }
    if (invoice.state === 'issued') {
      try {
        const original =
          committed ??
          (await ledger.original(
            { businessId: invoice.businessId },
            document.id,
          ));
        if (
          original.metadata.id !== document.id ||
          original.metadata.sha256 !== document.sha256
        )
          throw new LedgerError('corrupt_record', false, 'invoice original');
        return { state: 'issued', invoice, original };
      } catch (error) {
        return { state: 'issued', invoice, error };
      }
    }
  }

  async function recover(
    command: Command,
    id: string,
    documentId?: string,
  ): Promise<InvoiceIssuanceResult> {
    let reservation: Awaited<ReturnType<typeof current>>;
    try {
      reservation = await current(command, id, documentId);
    } catch (error) {
      if (!documentId || (error instanceof LedgerError && !error.retryable))
        throw error;
      return { state: 'reservation_unverified', id, documentId, error };
    }
    const { invoice, document, payload } = reservation;
    const existing = await terminal(reservation);
    if (existing) {
      prepared = undefined;
      return existing;
    }
    let committed: OriginalDocument | undefined;
    try {
      if (
        prepared?.documentId !== document.id ||
        prepared.generation !== command.generation ||
        prepared.revision !== document.revision ||
        prepared.operationId !== command.operationId
      ) {
        const logo = payload.issuer.logoId
          ? await ledger.logoOriginal(
              { businessId: command.businessId },
              payload.issuer.logoId,
            )
          : undefined;
        const pdf = await renderer.render(payload, logo?.blob);
        if (pdf.payloadVersion !== payload.version)
          throw new LedgerError(
            'validation',
            false,
            'renderer payload version',
          );
        prepared = {
          documentId: document.id,
          generation: command.generation,
          revision: document.revision,
          operationId: command.operationId,
          pdf,
        };
      }
      ({ original: committed } = await ledger.finalise({
        ...command,
        id: document.id,
        expectedRevision: document.revision,
        ...prepared.pdf,
      }));
      prepared = undefined;
    } catch (error) {
      try {
        const observed = await current(command, id, document.id);
        const recovered = await terminal(observed);
        if (recovered) {
          prepared = undefined;
          return recovered;
        }
      } catch (recoveryError) {
        if (
          recoveryError instanceof LedgerError &&
          recoveryError.code === 'stale_generation'
        )
          throw recoveryError;
        // The known reservation remains the recovery point if storage is unavailable.
      }
      return { state: 'pending_pdf', invoice, error };
    }
    try {
      const observed = await current(command, id, document.id);
      const complete = await terminal(observed, committed);
      if (complete) return complete;
      throw new LedgerError(
        'corrupt_record',
        false,
        'invoice finalisation state',
      );
    } catch (error) {
      if (error instanceof LedgerError && !error.retryable) throw error;
      // Finalise returned verified stored bytes, so a later metadata read failure
      // cannot turn a confirmed commit back into a pending reservation.
      return {
        state: 'issued',
        invoice: {
          ...invoice,
          state: 'issued',
          revision: invoice.revision + 1,
          document: committed.metadata,
        },
        original: committed,
      };
    }
  }

  async function exclusive<T>(action: () => Promise<T>) {
    if (running)
      throw new LedgerError('conflict', false, 'issuance in progress');
    running = true;
    try {
      return await action();
    } finally {
      running = false;
    }
  }

  return {
    issue(
      confirmed: Command & InvoiceReview & { confirmed: true },
      finaliseOperationId: string,
    ) {
      return exclusive(async () => {
        const { confirmed: accepted, ...request } = confirmed;
        if (accepted !== true)
          throw new LedgerError(
            'validation',
            false,
            'explicit confirmation required',
          );
        const reservation = await ledger.reserveInvoice(request);
        if (!reservation.documentId || reservation.id !== request.id)
          throw new LedgerError(
            'corrupt_record',
            false,
            'invoice reservation result',
          );
        return recover(
          {
            businessId: request.businessId,
            generation: request.generation,
            operationId: finaliseOperationId,
          },
          reservation.id,
          reservation.documentId,
        );
      });
    },
    retryPending(command: Command, id: string) {
      return exclusive(() => recover(command, id));
    },
  };
}
