import type { ReviewedInvoiceTerms } from '../../application/ledger';
import { invoiceDueDate } from '../../domain/civil-date';
import { requireSameCurrency } from '../../domain/currency';
import { assertInvoiceTransition } from '../../domain/document-lifecycle';
import { invoiceForFrozenCharge } from '../../domain/invoice';
import { recurringInvoiceCharge } from '../../domain/settlement';
import { failure } from './database';
import type { LedgerDatabase } from './database';
import {
  currencyOf,
  invoiceLines,
  obligationStores,
  periodObligation,
  projectContext,
} from './graph';
import { selectPeriod } from './recurrence';
import { parties } from './profiles';
import type { Row } from './schema';

export const invoiceReviewStores = [
  ...obligationStores,
  'invoice_items',
  'customers',
  'services',
  'document_blobs',
] as const;

export async function prepareInvoiceReview(
  db: LedgerDatabase,
  invoice: Row<'invoices'>,
  context: { business: Row<'businesses'>; settings: Row<'settings'> },
) {
  const { settings } = context;
  const { origin, businessId, issueDate } = invoice;
  assertInvoiceTransition(invoice.state, 'pending_pdf', {
    obligationKind: origin.kind === 'recurring' ? 'period' : 'invoice',
  });
  const customer = await db.getOwned(
    'customers',
    invoice.customerId,
    businessId,
  );
  if (customer.archivedAt) failure('invalid_state', 'archived customer');
  const { rows, calculation: draftCalculation } = await invoiceLines(
    db,
    invoice,
  );
  const currency = currencyOf(invoice);
  const revisions: ReviewedInvoiceTerms['revisions'] = {};
  let terms: ReviewedInvoiceTerms['terms'];
  let calculation = draftCalculation;
  let stage: ReviewedInvoiceTerms['stage'];
  let period: ReviewedInvoiceTerms['period'];
  let applied: string | undefined;
  let stillDue: string | undefined;
  let selection: Awaited<ReturnType<typeof selectPeriod>> | undefined;
  let project: Row<'projects'> | undefined;
  let stagedProject: Awaited<ReturnType<typeof projectContext>> | undefined;

  if (origin.kind === 'recurring') {
    const plan = await db.getOwned(
      'recurring_plans',
      origin.planId,
      businessId,
    );
    if (plan.customerId !== invoice.customerId)
      failure('scope_mismatch', 'period customer');
    requireSameCurrency(currency, currencyOf(plan.schedule));
    selection = await selectPeriod(db, plan, origin.periodIndex);
    const {
      planId,
      cadence,
      index,
      start,
      endExclusive,
      dueDate,
      description,
      priceEffectiveFrom,
      amount,
    } = selection;
    period = {
      planId,
      cadence,
      index,
      start,
      endExclusive,
      dueDate,
      description,
      priceEffectiveFrom,
      amount,
    };
    terms = { kind: 'recurring', periodDueDate: dueDate };
    if ('state' in selection) {
      revisions.period = { id: selection.id, revision: selection.revision };
      ({ calculation, applied, stillDue } = recurringInvoiceCharge(
        await periodObligation(db, selection),
      ));
    } else {
      revisions.plan = plan.revision;
      calculation = invoiceForFrozenCharge({ currency, amount });
      applied = calculation.discount;
      stillDue = calculation.total;
    }
  } else {
    if (invoice.terms?.kind === 'explicit') terms = invoice.terms;
    else {
      if (invoice.terms?.days === undefined)
        revisions.settings = settings.revision;
      terms = {
        kind: 'calendar_days',
        days: invoice.terms?.days ?? settings.termDays,
      };
    }
    if (origin.kind === 'deposit' || origin.kind === 'final') {
      project = await db.getOwned('projects', origin.projectId, businessId);
      if (project.customerId !== invoice.customerId)
        failure('scope_mismatch', 'stage customer');
      requireSameCurrency(currency, currencyOf(project.terms));
      stagedProject = await projectContext(db, project);
      if (project.state === 'cancelled')
        failure('invalid_state', 'cancelled project');
      if (
        (origin.kind === 'deposit'
          ? stagedProject.depositInvoices
          : stagedProject.finalInvoices
        ).length
      )
        failure('invalid_state', 'stage_conflict');
      if (
        origin.kind === 'final' &&
        !stagedProject.depositInvoices[0]?.settlement
      )
        failure('invalid_state', 'deposit_required');
      const { agreedTotal, depositPercent, deposit, final } =
        stagedProject.terms;
      const depositInvoice =
        origin.kind === 'final' ? stagedProject.depositInvoices[0] : undefined;
      stage = {
        projectId: project.id,
        stage: origin.kind,
        description: project.description,
        agreedTotal,
        depositPercent,
        deposit,
        final,
        depositInvoiceId: depositInvoice?.invoiceId,
        depositIdentifier: depositInvoice?.identifier,
      };
      revisions.project = project.revision;
      calculation = invoiceForFrozenCharge({
        currency,
        amount: stagedProject.terms[origin.kind],
      });
    } else {
      for (const row of rows) {
        if (row.serviceId)
          await db.getOwned('services', row.serviceId, businessId);
      }
    }
  }

  const chargeDescription = stage
    ? `${stage.description} — ${stage.stage === 'deposit' ? 'Deposit' : 'Final balance'}`
    : period?.description;
  const lines = calculation.lines.map((line, index) => ({
    ...line,
    description: chargeDescription ?? rows[index]!.description,
    serviceId: rows[index]?.serviceId,
  }));
  const { subtotal, discount, total } = calculation;
  const review: ReviewedInvoiceTerms = {
    content: {
      ...(await parties(db, context, customer)),
      notes: invoice.notes ?? settings.notes,
    },
    issueDate,
    dueDate: invoiceDueDate(issueDate, terms),
    terms,
    currency,
    subtotal,
    discount,
    total,
    lines,
    termsLine: settings.termsLine,
    stage,
    period,
    applied,
    stillDue,
    revisions,
  };
  return { review, customer, rows, project, stagedProject, selection };
}
