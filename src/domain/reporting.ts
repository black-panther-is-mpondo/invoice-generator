import { civilDate } from './civil-date';
import { aggregateMoney } from './money';
import type { Money } from './money';
import { readFrozenCurrency } from './currency';
import type { Currency } from './currency';
import { currentObligationBalance } from './settlement';
import type { Obligation } from './settlement';

export function reportDates(today: string, from: string, through: string) {
  const current = civilDate(today);
  const first = civilDate(from);
  const last = civilDate(through);
  if (first > last)
    throw new RangeError('Report start must not follow its end.');
  return {
    today: current,
    from: first,
    through: last,
    balanceDate: last < current ? last : current,
  };
}

/** Use accounting dates, not current status alone, when reconstructing history. */
export function issuedAtCutoff(
  row: { state: string; issueDate: string; effectiveDate?: string },
  cutoff: string,
) {
  return (
    row.issueDate <= cutoff &&
    (row.state === 'issued' ||
      (row.state === 'cancelled' &&
        row.effectiveDate !== undefined &&
        row.effectiveDate > cutoff))
  );
}

export function settlementAtCutoff(
  received: string,
  reversal: string | undefined,
  cutoff: string,
) {
  return received <= cutoff && (reversal === undefined || reversal > cutoff);
}

export function balanceAtCutoff(
  obligation: Obligation,
  cutoff: string,
  settledAllocationId?: string,
  cancelledOn?: string,
) {
  const restored =
    obligation.state === 'cancelled' &&
    cancelledOn !== undefined &&
    cancelledOn > cutoff;
  if (obligation.kind === 'invoice') {
    return currentObligationBalance(
      {
        ...obligation,
        state: restored ? 'issued' : obligation.state,
        activeAllocationId: settledAllocationId,
      },
      cutoff,
    );
  }
  return currentObligationBalance(
    {
      ...obligation,
      state: restored ? 'open' : obligation.state,
      activeAllocationId: settledAllocationId,
    },
    cutoff,
  );
}

export type ReportMetric =
  'invoiced' | 'netPayments' | 'outstanding' | 'overdue';

/** Aggregate posted entries without imposing a posted amount limit on the result. */
export function reportTotals() {
  const groups = new Map<
    string,
    { currency: Currency; entries: Record<ReportMetric, Money[]> }
  >();
  function include(currency: Currency) {
    const unit = readFrozenCurrency(currency);
    const key = `${unit.code}:${unit.scale}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        currency: unit,
        entries: {
          invoiced: [],
          netPayments: [],
          outstanding: [],
          overdue: [],
        },
      };
      groups.set(key, group);
    }
    return group;
  }
  return {
    include,
    add(metric: ReportMetric, currency: Currency, amount: string) {
      const group = include(currency);
      group.entries[metric].push({ currency: group.currency, amount });
    },
    result() {
      return [...groups.values()]
        .sort(
          (a, b) =>
            a.currency.code.localeCompare(b.currency.code) ||
            a.currency.scale - b.currency.scale,
        )
        .map(({ currency, entries }) => ({
          currency,
          invoiced: aggregateMoney(currency, entries.invoiced).amount,
          netPayments: aggregateMoney(currency, entries.netPayments).amount,
          outstanding: aggregateMoney(currency, entries.outstanding).amount,
          overdue: aggregateMoney(currency, entries.overdue).amount,
        }));
    },
  };
}
