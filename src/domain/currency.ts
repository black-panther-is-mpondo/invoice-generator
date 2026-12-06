import { fail, requireInteger, requireRecord } from './errors';

export const DEFAULT_CURRENCY_CODE = 'ZAR';
export const DEFAULT_DISPLAY_LOCALE = 'en-ZA';

// SIX List One, published 2026-09-17. See the financial domain guide for the review procedure.
const codesByScale = {
  0: 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF',
  2: 'AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CNY COP CRC CUP CVE CZK DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GTQ GYD HKD HNL HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD KZT LAK LBP LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TOP TRY TTD TWD TZS UAH USD UYU UZS VES WST XCD XCG YER ZAR ZMW ZWG',
  3: 'BHD IQD JOD KWD LYD OMR TND',
  4: 'CLF UYW',
} as const;

declare const currencyBrand: unique symbol;
export interface Currency {
  readonly code: string;
  readonly scale: number;
  readonly [currencyBrand]: true;
}

const catalogue = new Map<string, Currency>();
for (const scale of [0, 2, 3, 4] as const) {
  for (const code of codesByScale[scale].split(' ')) {
    catalogue.set(code, Object.freeze({ code, scale }) as Currency);
  }
}

export const SUPPORTED_CURRENCIES: readonly Currency[] = Object.freeze(
  [...catalogue.values()].sort((left, right) =>
    left.code < right.code ? -1 : 1,
  ),
);

export function getCurrency(code: unknown): Currency {
  const currency = typeof code === 'string' ? catalogue.get(code) : undefined;
  if (!currency) {
    fail(
      'unsupported_currency',
      'currency.code',
      'Expected a supported uppercase currency code.',
    );
  }
  return currency;
}

/** Decode metadata from a trusted ledger record without consulting today's catalogue. */
export function readFrozenCurrency(value: unknown): Currency {
  requireRecord(value, 'currency');
  const { code, scale } = value as Partial<Currency>;
  if (
    typeof code !== 'string' ||
    code.length !== 3 ||
    !/^[A-Z]{3}$/.test(code)
  ) {
    fail(
      'unsupported_currency',
      'currency.code',
      'Expected a frozen uppercase currency code.',
    );
  }
  const frozenScale = requireInteger(
    scale,
    0,
    4,
    'unsupported_currency',
    'currency.scale',
  );
  return Object.freeze({ code, scale: frozenScale }) as Currency;
}

export function requireSameCurrency(
  expected: Currency,
  actual: Currency,
): void {
  const reference = readFrozenCurrency(expected);
  const checked = readFrozenCurrency(actual);
  if (reference.code !== checked.code || reference.scale !== checked.scale) {
    fail(
      'currency_mismatch',
      'currency',
      'Currency code and frozen scale must match.',
    );
  }
}
