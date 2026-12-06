import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  Command,
  LedgerContext,
  ProjectInput,
} from '../../application/ledger';
import { connectLedger } from './index';
import { connectProjects } from './project-workspace';
import { connectPayments } from './payment-workspace';
import { workspaceOperations } from './workspace';

describe('staged project workspace', () => {
  let ops: ReturnType<typeof workspaceOperations>;
  let ledger: ReturnType<typeof connectLedger>;
  let projects: ReturnType<typeof connectProjects>;
  let payments: ReturnType<typeof connectPayments>;
  let data: LedgerContext;
  let customerId: string;
  const scope = () => ({ businessId: data.business.id });
  const command = (): Command => ({
    ...scope(),
    generation: data.settings.generation,
    operationId: crypto.randomUUID(),
  });
  const terms = (patch: Partial<ProjectInput> = {}): ProjectInput => ({
    customerId,
    description: 'Fictional commission',
    currencyCode: 'ZAR',
    agreedTotal: '400.01',
    depositPercent: '30',
    ...patch,
  });
  const create = async () =>
    (await projects.createProject({ ...command(), value: terms() })).id;
  const detail = (id: string) => projects.projectDetail(scope(), id);
  const draft = async (projectId: string, stage: 'deposit' | 'final') => {
    const project = await detail(projectId);
    return projects.saveStageDraft({
      ...command(),
      projectId,
      stage,
      expectedRevision: project.revision,
      issueDate: '2026-12-05',
    });
  };
  async function issue(id: string) {
    const review = await ledger.reviewInvoice(scope(), id);
    const reservation = await ledger.reserveInvoice({
      ...command(),
      ...review,
    });
    const doc = await ledger.document(scope(), reservation.documentId!);
    await ledger.finalise({
      ...command(),
      id: doc.id,
      expectedRevision: doc.revision,
      payloadVersion: 1,
      blob: new Blob(['%PDF-1.7\nFictional stage fixture'], {
        type: 'application/pdf',
      }),
    });
    return reservation;
  }
  async function pay(invoiceId: string, date = '2026-12-06') {
    const invoice = await ledger.invoiceDetail(scope(), invoiceId);
    return ledger.confirmPayment({
      ...command(),
      confirmed: true,
      customerId,
      currencyCode: 'ZAR',
      amount: invoice.total,
      receivedDate: date,
      method: 'Bank transfer',
      allocation: {
        kind: 'allocated',
        targets: [
          {
            kind: 'invoice',
            invoiceId,
            expectedRevision: invoice.revision,
            amount: invoice.total,
          },
        ],
      },
    });
  }
  beforeEach(async () => {
    ops = workspaceOperations({
      name: 'staged-fixture',
      indexedDB: new IDBFactory(),
      IDBKeyRange,
      clock: () => new Date('2026-12-06T10:00:00Z'),
    });
    ledger = connectLedger(ops);
    projects = connectProjects(ops);
    payments = connectPayments(ops);
    await ledger.open();
    data = await ledger.bootstrap({
      profile: { name: 'Example Studio', timezone: 'Africa/Johannesburg' },
    });
    customerId = (
      await ledger.saveCustomer({
        ...command(),
        value: { name: 'Example Client' },
      })
    ).id;
  });
  afterEach(() => ledger.close());

  it('edits unnumbered terms and generated drafts atomically, invalidating previous review', async () => {
    const id = await create();
    const { id: invoiceId } = await draft(id, 'deposit');
    const before = await ledger.reviewInvoice(scope(), invoiceId);
    expect(before.review.total).toBe('120.00');
    const edit = {
      ...command(),
      id,
      expectedRevision: (await detail(id)).revision,
      value: terms({ agreedTotal: '500.01', depositPercent: '40' }),
    };
    await projects.editProject(edit);
    await expect(projects.editProject(edit)).resolves.toMatchObject({ id });
    const project = await detail(id);
    expect(project.terms).toMatchObject({ deposit: '200.00', final: '300.01' });
    expect((await ledger.invoiceDetail(scope(), invoiceId)).total).toBe(
      '200.00',
    );
    await expect(
      ledger.reserveInvoice({ ...command(), ...before }),
    ).rejects.toMatchObject({ code: 'stale_revision' });
    await issue(invoiceId);
    await expect(
      projects.editProject({
        ...command(),
        id,
        expectedRevision: (await detail(id)).revision,
        value: terms(),
      }),
    ).rejects.toMatchObject({
      code: 'invalid_state',
      detail: 'frozen project',
    });
  });

  it('gates final creation, links settled payments and preserves project history through reversal', async () => {
    const id = await create();
    await expect(draft(id, 'final')).rejects.toMatchObject({
      detail: 'deposit_required',
    });
    const depositCommand = {
      ...command(),
      projectId: id,
      stage: 'deposit' as const,
      expectedRevision: (await detail(id)).revision,
      issueDate: '2026-12-05',
    };
    const { id: deposit } = await projects.saveStageDraft(depositCommand);
    await expect(draft(id, 'deposit')).rejects.toMatchObject({
      code: 'conflict',
    });
    await issue(deposit);
    await expect(projects.saveStageDraft(depositCommand)).resolves.toEqual({
      id: deposit,
      relatedIds: undefined,
    });
    await expect(
      projects.saveStageDraft({ ...depositCommand, notes: 'Changed retry' }),
    ).rejects.toMatchObject({ code: 'idempotency_mismatch' });
    await expect(draft(id, 'final')).rejects.toMatchObject({
      detail: 'deposit_required',
    });
    const paid = await pay(deposit);
    expect((await detail(id)).deposit?.paymentId).toBe(paid.id);
    const { id: final } = await draft(id, 'final');
    await issue(final);
    const finalPayment = await pay(final);
    expect((await detail(id)).complete).toBe(true);
    expect(
      (await ledger.invoiceDetail(scope(), final)).payload?.stage
        ?.depositInvoiceId,
    ).toBe(deposit);
    const history = await projects.stageHistory(scope(), id, { limit: 1 });
    expect(history.items).toHaveLength(1);
    expect(history.next).toBeDefined();
    expect(
      (await projects.stageHistory(scope(), id, { after: history.next })).items,
    ).toHaveLength(1);
    expect(
      (await payments.listPayments(scope(), { projectId: id })).items,
    ).toHaveLength(2);
    await ledger.reversePayment({
      ...command(),
      paymentId: finalPayment.id,
      today: '2026-12-06',
      effectiveDate: '2026-12-06',
      reason: 'Fictional correction',
    });
    expect((await detail(id)).complete).toBe(false);
    expect(
      (await payments.listPayments(scope(), { projectId: id })).items.find(
        (row) => row.id === finalPayment.id,
      )?.reversed,
    ).toBe(true);
  });

  it('cancels an unnumbered project without deleting history or permitting issuance', async () => {
    const id = await create();
    const { id: invoiceId } = await draft(id, 'deposit');
    const review = await ledger.reviewInvoice(scope(), invoiceId);
    await projects.cancelProject({
      ...command(),
      id,
      expectedRevision: (await detail(id)).revision,
      reason: 'Fictional cancellation',
      effectiveDate: '2026-12-06',
    });
    expect((await detail(id)).state).toBe('cancelled');
    expect((await projects.stageHistory(scope(), id)).items).toHaveLength(1);
    await expect(
      ledger.reserveInvoice({ ...command(), ...review }),
    ).rejects.toMatchObject({ code: 'invalid_state' });
    expect(
      (await projects.listProjects(scope(), { prefix: 'fictional' })).items[0]
        ?.id,
    ).toBe(id);
  });
});
