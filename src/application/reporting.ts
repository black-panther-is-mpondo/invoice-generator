import type { FrozenCurrency, Scope } from './ledger';

export interface ReportCursor {
  date: string;
  key: string;
}
export interface ReportQuery {
  from?: string;
  through?: string;
  currencyCode?: string;
  customerId?: string;
  overdueAfter?: ReportCursor;
  upcomingAfter?: ReportCursor;
}
export interface CurrencyReport {
  currency: FrozenCurrency;
  invoiced: string;
  netPayments: string;
  outstanding: string;
  overdue: string;
}
export interface ObligationReportRow {
  key: string;
  kind: 'invoice' | 'period';
  customerId: string;
  customerName: string;
  description: string;
  currency: FrozenCurrency;
  amount: string;
  dueDate: string;
  start?: string;
  endExclusive?: string;
  planId?: string;
  invoiceId?: string;
  state: 'open' | 'overdue' | 'upcoming' | 'prepaid';
  projected?: boolean;
}
export interface ActivityRow {
  id: string;
  timestamp: string;
  date: string;
  label: string;
  customerName: string;
  currency: FrozenCurrency;
  amount?: string;
  target: { kind: 'invoice' | 'payment' | 'plan'; id: string };
}
export interface ReportPage {
  items: readonly ObligationReportRow[];
  next?: ReportCursor;
  count: number;
}
export interface FinancialReport {
  generation: string;
  ledgerRevision: number;
  today: string;
  from: string;
  through: string;
  balanceDate: string;
  customerName?: string;
  currencies: readonly CurrencyReport[];
  overdue: ReportPage;
  upcoming: ReportPage;
  activity: readonly ActivityRow[];
  projectedCurrentCount: number;
}
export interface ReportingLedger {
  report(scope: Scope, query?: ReportQuery): Promise<FinancialReport>;
}
