import type {
  Command,
  CustomerView,
  DraftTerms,
  FrozenCurrency,
  LedgerPort,
  OperationResult,
  Page,
  ProjectInput,
  Revision,
  Scope,
  Target,
} from './ledger';
import type { NumberedStageInvoice, Stage } from '../domain/staged-project';

export interface ProjectTerms {
  currency: FrozenCurrency;
  agreedTotal: string;
  depositPercent: string;
  deposit: string;
  final: string;
}
export type ProjectState = 'draft' | 'active' | 'cancelled';
export interface ProjectCursor {
  state: ProjectState;
  id: string;
}
export interface ProjectSummary {
  id: string;
  revision: number;
  customerId: string;
  customerName: string;
  description: string;
  terms: ProjectTerms;
  state: ProjectState;
  complete: boolean;
  frozen: boolean;
}
export interface ProjectDetail extends ProjectSummary {
  generation: string;
  today: string;
  customer: CustomerView;
  deposit?: NumberedStageInvoice & { paymentId?: string };
  final?: NumberedStageInvoice & { paymentId?: string };
  depositDraftId?: string;
  finalDraftId?: string;
  reason?: string;
  effectiveDate?: string;
}
export interface ProjectHistoryItem {
  id: string;
  stage: Stage;
  identifier?: string;
  state: 'draft' | 'pending_pdf' | 'issued' | 'cancelled' | 'void';
  amount: string;
  currency: FrozenCurrency;
  issueDate: string;
  paid: boolean;
}
export interface StageDraftRequest extends Command, Revision {
  projectId: string;
  stage: Stage;
  issueDate: string;
  terms?: DraftTerms;
  notes?: string;
  record?: Target & Revision;
}
export interface ProjectLedger extends Pick<
  LedgerPort,
  'createProject' | 'invoiceDetail'
> {
  listProjects(
    scope: Scope,
    query?: { prefix?: string; after?: ProjectCursor; limit?: number },
  ): Promise<{ items: readonly ProjectSummary[]; next?: ProjectCursor }>;
  projectDetail(scope: Scope, id: string): Promise<ProjectDetail>;
  stageHistory(
    scope: Scope,
    id: string,
    page?: Page,
  ): Promise<{ items: readonly ProjectHistoryItem[]; next?: string }>;
  editProject(
    input: Command & Revision & Target & { value: ProjectInput },
  ): Promise<OperationResult>;
  cancelProject(
    input: Command &
      Revision &
      Target & { reason: string; effectiveDate: string },
  ): Promise<OperationResult>;
  saveStageDraft(input: StageDraftRequest): Promise<OperationResult>;
}
