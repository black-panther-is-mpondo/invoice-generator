import Dexie from 'dexie';
import { z } from 'zod';
import type {
  ProjectLedger,
  ProjectSummary,
  ProjectCursor,
  ProjectHistoryItem,
} from '../../application/project-workspace';
import { getCurrency } from '../../domain/currency';
import { invoiceForFrozenCharge } from '../../domain/invoice';
import { calculateStages } from '../../domain/staged-project';
import { checkRevision, commandSchema, edited, expected, target } from './core';
import type { Operations } from './core';
import { decode, failure } from './database';
import { normalizedName } from './directory';
import { draftOperations } from './drafts';
import { invoiceOperations } from './invoices';
import {
  invoiceDocument,
  invoiceLines,
  liveAllocation,
  projectContext,
  obligationStores,
} from './graph';
import { date, decimal, id, rate, supported, text } from './schema';
import type { Row } from './schema';

const stores = [...obligationStores, 'customers', 'invoice_items'] as const;
const state = z.enum(['draft', 'active', 'cancelled']);
const cursor = z.strictObject({ state, id });
const listQuery = z.strictObject({
  prefix: z.string().max(65536).optional(),
  after: cursor.optional(),
  limit: z.int().min(1).max(100).optional(),
});
const pageQuery = z.strictObject({
  after: id.optional(),
  limit: z.int().min(1).max(100).optional(),
});
const input = z.strictObject({
  customerId: id,
  description: text,
  currencyCode: supported,
  agreedTotal: decimal,
  depositPercent: rate,
});

export function connectProjects(ops: Operations): ProjectLedger {
  const { db } = ops;
  const drafts = draftOperations(ops);
  const invoices = invoiceOperations(ops);
  const owned = (rawId: string, businessId: string) =>
    db.getOwned('projects', decode(id, rawId, 'project'), businessId);
  const history = (projectId: string) =>
    db
      .rows('invoices')
      .where('[projectId+id]')
      .between(
        [projectId, Dexie.minKey],
        [projectId, Dexie.maxKey],
        true,
        true,
      );

  async function summary(row: Row<'projects'>) {
    const customer = await db.getOwned(
      'customers',
      row.customerId,
      row.businessId,
    );
    const context = await projectContext(db, row);
    const result: ProjectSummary = {
      id: row.id,
      revision: row.revision,
      customerId: row.customerId,
      customerName: customer.name,
      description: row.description,
      terms: context.terms,
      state: row.state,
      frozen: Boolean(row.firstReservedAt),
      complete: Boolean(
        context.depositInvoices[0]?.settlement &&
        context.finalInvoices[0]?.settlement,
      ),
    };
    return { result, customer, context };
  }
  return {
    createProject: drafts.createProject,
    saveStageDraft: drafts.saveStageDraft,
    invoiceDetail: invoices.invoiceDetail,
    listProjects: (scope, raw = {}) =>
      ops.read(scope, stores, async (businessId) => {
        const {
          prefix = '',
          after,
          limit = 25,
        } = decode(listQuery, raw, 'project list');
        const search = normalizedName(prefix);
        const items: ProjectSummary[] = [];
        let position: ProjectCursor | undefined = after;
        while (items.length <= limit) {
          const boundary = position;
          const batch = await db
            .rows('projects')
            .where('[businessId+state]')
            .between(
              [businessId, boundary?.state ?? Dexie.minKey],
              [businessId, Dexie.maxKey],
              true,
              true,
            )
            .filter(
              (row) =>
                !boundary ||
                row.state !== boundary.state ||
                row.id > boundary.id,
            )
            .limit(64)
            .toArray();
          for (const raw of batch) {
            const row = db.owned('projects', raw, businessId);
            const { result } = await summary(row);
            if (
              ![result.description, result.customerName].some((value) =>
                normalizedName(value).startsWith(search),
              )
            )
              continue;
            items.push(result);
            if (items.length > limit) break;
          }
          if (batch.length < 64) break;
          const last = batch.at(-1)!;
          position = { state: last.state, id: last.id };
        }
        const more = items.length > limit;
        if (more) items.pop();
        const last = items.at(-1);
        return {
          items,
          next: more && last ? { state: last.state, id: last.id } : undefined,
        };
      }),
    projectDetail: (scope, rawId) =>
      ops.read(scope, stores, async (businessId, { business, settings }) => {
        const row = await owned(rawId, businessId);
        const { result, customer, context } = await summary(row);
        async function stage(stage: 'deposit' | 'final') {
          const active =
            stage === 'deposit'
              ? context.depositInvoices[0]
              : context.finalInvoices[0];
          const draft = await db
            .rows('invoices')
            .where('[projectId+stage]')
            .equals([row.id, stage])
            .filter((invoice) => invoice.state === 'draft')
            .first();
          if (draft) db.owned('invoices', draft, businessId);
          const paymentId = active?.settlement
            ? (
                await db.getOwned(
                  'payment_allocations',
                  active.settlement.allocationId,
                  businessId,
                )
              ).paymentId
            : undefined;
          return {
            invoice: active && { ...active, paymentId },
            draftId: draft?.id,
          };
        }
        const deposit = await stage('deposit');
        const final = await stage('final');
        return {
          ...result,
          generation: settings.generation,
          today: ops.today(business.timezone),
          customer,
          deposit: deposit.invoice,
          final: final.invoice,
          depositDraftId: deposit.draftId,
          finalDraftId: final.draftId,
          reason: row.reason,
          effectiveDate: row.effectiveDate,
        };
      }),
    stageHistory: (scope, rawId, raw = {}) =>
      ops.read(scope, stores, async (businessId) => {
        const project = await owned(rawId, businessId);
        const { after, limit = 25 } = decode(pageQuery, raw, 'project history');
        const rows = await db
          .rows('invoices')
          .where('[projectId+id]')
          .between(
            [project.id, after ?? Dexie.minKey],
            [project.id, Dexie.maxKey],
            false,
            true,
          )
          .limit(limit + 1)
          .toArray();
        const more = rows.length > limit;
        if (more) rows.pop();
        const items: ProjectHistoryItem[] = [];
        for (const raw of rows) {
          const row = db.owned('invoices', raw, businessId);
          if (
            !row.stage ||
            row.projectId !== project.id ||
            row.customerId !== project.customerId
          )
            failure('corrupt_record', 'project history relationship');
          await invoiceLines(db, row);
          const doc =
            row.state === 'draft' ? undefined : await invoiceDocument(db, row);
          const paid =
            row.state === 'issued' &&
            Boolean(await liveAllocation(db, row, 'invoice'));
          items.push({
            id: row.id,
            stage: row.stage,
            state: row.state,
            identifier: doc?.identifier,
            amount: row.total,
            currency: row.currency,
            issueDate: row.issueDate,
            paid,
          });
        }
        return { items, next: more ? items.at(-1)?.id : undefined };
      }),
    editProject: (request) =>
      ops.write(
        'editProject',
        commandSchema.extend({ ...target, ...expected, value: input }),
        request,
        stores,
        async (request, cx) => {
          const project = await owned(request.id, cx.business.id);
          checkRevision(project, request.expectedRevision);
          await projectContext(db, project);
          if (
            project.state !== 'draft' ||
            project.firstReservedAt ||
            (await history(project.id)
              .filter((row) => row.state !== 'draft')
              .first())
          )
            failure('invalid_state', 'frozen project');
          const customer = await db.getOwned(
            'customers',
            request.value.customerId,
            cx.business.id,
          );
          if (customer.archivedAt)
            failure('invalid_state', 'archived customer');
          const terms = calculateStages(
            getCurrency(request.value.currencyCode),
            request.value.agreedTotal,
            request.value.depositPercent,
          );
          // Drafts are unnumbered and generated. Update their exact amounts and customer
          // atomically, bumping every affected revision so outstanding reviews become stale.
          const rows = await history(project.id).toArray();
          for (const raw of rows) {
            const row = db.owned('invoices', raw, cx.business.id);
            if (
              !row.stage ||
              row.state !== 'draft' ||
              row.customerId !== project.customerId
            )
              failure('corrupt_record', 'project draft relationship');
            await invoiceLines(db, row);
            const { subtotal, total, discount } = invoiceForFrozenCharge({
              currency: terms.currency,
              amount: terms[row.stage],
            });
            await db.put('invoices', {
              ...edited(row, cx.timestamp),
              customerId: customer.id,
              currency: terms.currency,
              subtotal,
              total,
              discount,
            });
          }
          await db.put('projects', {
            ...edited(project, cx.timestamp),
            customerId: customer.id,
            description: request.value.description,
            terms,
          });
          return { subject: 'project', result: { id: project.id } };
        },
      ),
    cancelProject: (request) =>
      ops.write(
        'cancelProject',
        commandSchema.extend({
          ...target,
          ...expected,
          reason: text,
          effectiveDate: date,
        }),
        request,
        stores,
        async (request, cx) => {
          const project = await owned(request.id, cx.business.id);
          checkRevision(project, request.expectedRevision);
          const context = await projectContext(db, project);
          if (
            project.state === 'cancelled' ||
            context.depositInvoices.length ||
            context.finalInvoices.length
          )
            failure('invalid_state', 'stage_conflict');
          if (request.effectiveDate > cx.today)
            failure('validation', 'project cancellation date');
          const reason = request.reason.trim();
          await db.put('projects', {
            ...edited(project, cx.timestamp),
            state: 'cancelled',
            reason,
            effectiveDate: request.effectiveDate,
          });
          return {
            subject: 'project',
            result: { id: project.id },
            reason,
            effectiveDate: request.effectiveDate,
          };
        },
      ),
  };
}
