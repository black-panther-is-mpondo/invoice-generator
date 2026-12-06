import { MAX_CIVIL_DAY_OFFSET } from '@/domain/civil-date';
import { SUPPORTED_CURRENCIES } from '@/domain/currency';
import { editableDecimal } from '@/domain/money';
import type {
  BusinessProfile,
  Profile,
  ServiceInput,
} from '@/application/ledger';
import type { Field, Values } from './FormEditor';

const currencyNames = new Intl.DisplayNames('en', {
  type: 'currency',
  fallback: 'none',
});
const currencies = SUPPORTED_CURRENCIES.map(({ code }) => {
  const name = currencyNames.of(code);
  return {
    value: code,
    label: name && name !== code ? code + ' – ' + name : code,
  };
});
export const currencyField: Field = {
  name: 'currencyCode',
  label: 'Currency',
  required: true,
  kind: 'select',
  options: currencies,
};
const profileName: Field = {
  name: 'name',
  label: 'Name',
  required: true,
  maxLength: 65536,
};
export const contactFields: readonly Field[] = [
  {
    name: 'email',
    label: 'Email',
    kind: 'email',
    maxLength: 4096,
    validate: (value) =>
      !value ||
      /^(?:[^\s@"<>]+|"(?:[^"\\\r\n]|\\[^\r\n])*")@[^\s@"<>]+$/u.test(value) ||
      'Enter an email address such as name@example.com.',
  },
  { name: 'phone', label: 'Phone', kind: 'tel', maxLength: 4096 },
  {
    name: 'address',
    label: 'Address',
    kind: 'area',
    maxLength: 4096,
    full: true,
  },
];
const timezone: Field = {
  name: 'timezone',
  label: 'Time zone',
  required: true,
  maxLength: 128,
  hint: 'Use an IANA time zone such as Africa/Johannesburg or UTC.',
  validate: (value) => {
    try {
      if (/^[A-Za-z]/.test(value)) {
        new Intl.DateTimeFormat('en', { timeZone: value });
        return true;
      }
    } catch {
      // An unrecognised zone is a field error.
    }
    return 'Enter a supported IANA time zone.';
  },
};
export const customerFields = [
  { ...profileName, label: 'Customer name', full: true },
  ...contactFields,
];
export const setupFields = [
  { ...profileName, label: 'Business name' },
  timezone,
];
export const businessFields: readonly Field[] = [
  ...setupFields,
  { name: 'descriptor', label: 'Descriptor', maxLength: 4096, full: true },
  ...contactFields,
  {
    name: 'banking',
    label: 'Banking details',
    kind: 'area',
    full: true,
    maxLength: 4096,
    hint: 'Include the bank name, account holder, account number and any applicable branch or routing information.',
  },
];
export const serviceFields: readonly Field[] = [
  { ...profileName, label: 'Service name', full: true },
  {
    name: 'description',
    label: 'Description',
    kind: 'area',
    required: true,
    maxLength: 4096,
    full: true,
  },
  {
    name: 'unitRate',
    label: 'Unit price',
    required: true,
    mode: 'decimal',
    hint: 'Use a decimal point and up to six decimal places.',
    validate: (value) => {
      try {
        editableDecimal(value, 'nonnegative', 'unitRate');
        return true;
      } catch {
        return 'Enter a nonnegative decimal with up to 18 whole digits and six decimal places.';
      }
    },
  },
  currencyField,
];
export const preferenceFields: readonly Field[] = [
  { ...currencyField, label: 'Default currency' },
  {
    name: 'locale',
    label: 'Display locale',
    required: true,
    maxLength: 128,
    hint: 'For example, en-ZA, en-GB or fr-FR.',
    validate: (value) => {
      try {
        new Intl.Locale(value);
        return true;
      } catch {
        return 'Enter a valid language tag.';
      }
    },
  },
  {
    name: 'termDays',
    label: 'Payment term days',
    required: true,
    mode: 'numeric',
    hint: 'Calendar days from the invoice date.',
    validate: (value) =>
      (/^\d+$/.test(value) && Number(value) <= MAX_CIVIL_DAY_OFFSET) ||
      'Enter a whole number from 0 to 3652058.',
  },
  {
    name: 'notes',
    label: 'Default notes',
    kind: 'area',
    full: true,
    maxLength: 4096,
  },
  {
    name: 'termsLine',
    label: 'Default terms line',
    maxLength: 4096,
    full: true,
  },
  {
    name: 'footer',
    label: 'Default footer',
    kind: 'area',
    full: true,
    maxLength: 4096,
  },
];

export function optional(value: string | undefined) {
  return value?.trim() || undefined;
}
export function profile(values: Values): Profile {
  return {
    name: values.name!.trim(),
    email: optional(values.email),
    phone: optional(values.phone),
    address: optional(values.address),
  };
}
export function businessProfile(values: Values): BusinessProfile {
  return {
    ...profile(values),
    timezone: values.timezone!.trim(),
    descriptor: optional(values.descriptor),
    banking: optional(values.banking),
  };
}
export function serviceInput(values: Values): ServiceInput {
  return {
    name: values.name!.trim(),
    description: values.description!.trim(),
    unitRate: values.unitRate!.trim(),
    currencyCode: values.currencyCode!,
  };
}
export function fieldValues(fields: readonly Field[], record?: object): Values {
  return Object.fromEntries(
    fields.map(({ name }) => {
      const value: unknown = record && Reflect.get(record, name);
      return [
        name,
        typeof value === 'string' || typeof value === 'number'
          ? String(value)
          : '',
      ];
    }),
  );
}
