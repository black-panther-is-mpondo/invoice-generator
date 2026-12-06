import type { FrozenParties, ReceiptPayload } from '../../application/ledger';
import { exactNumber, invoiceMoney } from '../../application/invoice-editor';
import { PdfLayoutError } from '../../application/invoice-issuance';
import type { InvoicePreview } from '../../application/invoice-issuance';
import { addDays, civilDate } from '../../domain/civil-date';

export const A4 = { width: 595.28, height: 841.89 } as const;
const LEFT = 48;
const RIGHT = 547.28;
const WIDTH = RIGHT - LEFT;
const BOTTOM = 773;
const MAX_PAGES = 400;

const palette = {
  ink: '#141514',
  muted: '#666B68',
  rule: '#DDE0DC',
  total: '#F4F5F3',
  panel: '#F7F8F6',
} as const;

export type Face = 'regular' | 'semibold' | 'bold' | 'black';
export interface TextStyle {
  face: Face;
  size: number;
  color: string;
  wordSpace: number;
}

export type Measure = (text: string, style: TextStyle) => number;
export type Drawing =
  | { kind: 'text'; text: string; x: number; y: number; style: TextStyle }
  | {
      kind: 'rule';
      x: number;
      right: number;
      y: number;
      color: string;
      width: number;
    }
  | {
      kind: 'box';
      x: number;
      y: number;
      w: number;
      h: number;
      radius: number;
      color: string;
    }
  | { kind: 'logo'; x: number; y: number; w: number; h: number };

export interface LogoSize {
  width: number;
  height: number;
}

export type InvoiceContent = InvoicePreview & { identifier: string };

const style = (
  size: number,
  face: Face = 'regular',
  color: string = palette.ink,
  wordSpace = 0,
): TextStyle => ({ face, size, color, wordSpace });

const body = style(9.2, 'regular', palette.ink, 0.5);
const label = style(7.6, 'bold', palette.muted);
const value = style(10.12, 'semibold', palette.ink, 0.5);
const description = style(9.66, 'semibold', palette.ink, 0.5);
const numeric = style(9.2);
const headline = style(9, 'black');

function checkedWidth(measure: Measure, text: string, type: TextStyle) {
  const width = measure(text, type);
  if (!Number.isFinite(width) || width < 0)
    throw new PdfLayoutError('Invalid font measurement.');
  return width;
}

/** Preserve explicit newlines and split overlong tokens without dropping characters.
 * Whitespace used solely for wrapping is not significant.
 */
export function wrapText(
  text: string,
  width: number,
  type: TextStyle,
  measure: Measure,
): string[] {
  if (!(width > 0) || !Number.isFinite(width))
    throw new PdfLayoutError('Invalid text width.');
  const fits = (line: string) =>
    checkedWidth(measure, line, type) <= width + 0.001;
  const result: string[] = [];
  for (const paragraph of text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .split('\n')) {
    const words = paragraph
      .replace(/^[ \t]+|[ \t]+$/g, '')
      .split(/[ \t]+/u)
      .filter(Boolean);
    let line = '';
    for (const word of words) {
      const joined = line ? line + ' ' + word : word;
      if (fits(joined)) {
        line = joined;
        continue;
      }
      if (line) result.push(line);
      line = '';
      if (fits(word)) {
        line = word;
        continue;
      }
      for (const character of word) {
        if (!fits(character))
          throw new PdfLayoutError(
            'A character is wider than its document column.',
          );
        if (line && !fits(line + character)) {
          result.push(line);
          line = '';
        }
        line += character;
      }
    }
    result.push(line);
    if (result.length > 40_000)
      throw new PdfLayoutError('Document text exceeds the rendering limit.');
  }
  return result;
}

export function containLogo(size: LogoSize, w: number, h: number): LogoSize {
  if (
    !Number.isFinite(size.width) ||
    !Number.isFinite(size.height) ||
    size.width <= 0 ||
    size.height <= 0
  )
    throw new PdfLayoutError('Invalid logo dimensions.');
  const scale = Math.min(w / size.width, h / size.height);
  return { width: size.width * scale, height: size.height * scale };
}

function displayDate(date: string, locale: string) {
  const valid = civilDate(date);
  const day = new Date(valid + 'T00:00:00.000Z');
  return new Intl.DateTimeFormat(locale, {
    calendar: 'gregory',
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(day);
}

type Field = { label: string; value: string };

class Layout {
  readonly pages: Drawing[][] = [];
  y = 0;

  constructor(
    private readonly measure: Measure,
    private readonly title: string,
    private readonly identifier: string,
    private readonly preview: boolean,
  ) {
    this.page(false);
  }

  private push(drawing: Drawing) {
    this.pages[this.pages.length - 1]!.push(drawing);
  }

  width(text: string, type: TextStyle) {
    return checkedWidth(this.measure, text, type);
  }

  wrap(text: string, width: number, type: TextStyle) {
    return wrapText(text, width, type, this.measure);
  }

  text(text: string, x: number, y: number, type: TextStyle, right = false) {
    if (!text) return;
    const width = this.width(text, type);
    const left = right ? x - width : x;
    if (left < LEFT - 0.02 || left + width > RIGHT + 0.02 || y > 811 || y < 0)
      throw new PdfLayoutError('Text does not fit its page.');
    this.push({ kind: 'text', text, x: left, y, style: type });
  }

  rule(
    y: number,
    width = 0.8,
    color: string = palette.rule,
    x = LEFT,
    right = RIGHT,
  ) {
    this.push({ kind: 'rule', y, width, color, x, right });
  }

  box(x: number, y: number, w: number, h: number, color: string, radius = 0) {
    if (
      x < LEFT - 0.01 ||
      x + w > RIGHT + 0.01 ||
      y < 0 ||
      y + h > BOTTOM + 0.01
    )
      throw new PdfLayoutError('Document panel does not fit its page.');
    this.push({ kind: 'box', x, y, w, h, color, radius });
  }

  page(continuation = true) {
    if (this.pages.length >= MAX_PAGES)
      throw new PdfLayoutError(
        'Document exceeds the 400-page rendering limit. Reduce its content.',
      );
    this.pages.push([]);
    this.box(LEFT, 47, WIDTH, 2, palette.ink);
    this.y = 76;
    if (continuation) {
      this.text(this.title + ' - CONTINUED', LEFT, this.y, style(12, 'black'));
      this.y += 17;
      for (const line of this.wrap(this.identifier, WIDTH, numeric)) {
        this.text(line, LEFT, this.y, numeric);
        this.y += 13;
      }
      this.rule(this.y);
      this.y += 14;
    }
    if (this.preview)
      this.text(
        'DESIGN PREVIEW / NOT ISSUED',
        RIGHT,
        62,
        style(7.7, 'bold', palette.muted),
        true,
      );
  }

  ensure(height: number, onPage?: () => void) {
    if (this.y + height > BOTTOM) {
      this.page();
      onPage?.();
    }
    if (this.y + height > BOTTOM)
      throw new PdfLayoutError('Document section exceeds the available page.');
  }

  paragraph(
    text: string,
    type = body,
    x = LEFT,
    width = WIDTH,
    gap = 8,
    onPage?: () => void,
  ) {
    if (!text) return;
    const leading = Math.max(13, type.size * 1.4);
    for (const line of this.wrap(text, width, type)) {
      this.ensure(leading + 2, onPage);
      this.text(line, x, this.y + type.size, type);
      this.y += leading;
    }
    this.y += gap;
  }

  field(field: Field) {
    this.ensure(32);
    this.text(field.label, LEFT, this.y + 9, label);
    this.y += 14;
    this.paragraph(field.value, body);
  }

  parties(
    parties: FrozenParties,
    dates: readonly Field[],
    received: boolean,
    logo?: LogoSize,
  ) {
    const brandX = logo ? 136 : LEFT;
    const brandWidth = 312 - brandX;
    const titleType = style(received ? 24 : 29.44, 'black');
    const brand = [
      { text: parties.issuer.name, type: style(15.36, 'black'), y: 90 },
      {
        text: parties.issuer.descriptor ?? '',
        type: style(8.74, 'bold'),
        y: 106,
      },
      {
        text: parties.issuer.email ?? '',
        type: style(9, 'regular', palette.muted),
        y: 124,
      },
      {
        text: parties.issuer.phone ? 'Phone  ' + parties.issuer.phone : '',
        type: style(9, 'regular', palette.muted),
        y: 139,
      },
    ];
    const logoPosition = () => {
      if (!logo) return;
      const fitted = containLogo(logo, 61.6, 52.096);
      this.push({
        kind: 'logo',
        x: LEFT + (61.6 - fitted.width) / 2,
        y: 80.4 + (52.096 - fitted.height) / 2,
        w: fitted.width,
        h: fitted.height,
      });
    };
    const short =
      brand.every(
        ({ text, type }) =>
          !/[\r\n]/.test(text) && this.width(text, type) <= brandWidth,
      ) &&
      this.width(this.identifier, style(9.57, 'bold')) <= RIGHT - 322 &&
      this.width(this.title, titleType) <= RIGHT - 322;
    if (short) {
      logoPosition();
      for (const item of brand) this.text(item.text, brandX, item.y, item.type);
      this.text(this.title, RIGHT, 91, titleType, true);
      this.text(this.identifier, RIGHT, 115, style(9.57, 'bold'), true);
      this.rule(162);
      this.y = 162;
    } else {
      logoPosition();
      this.y = logo ? 144 : 76;
      this.paragraph(this.title, titleType);
      this.paragraph(this.identifier, style(9.57, 'bold'));
      for (const item of brand) this.paragraph(item.text, item.type);
      this.rule(this.y);
    }
    const contacts = [
      parties.customer.email,
      parties.customer.phone,
      parties.customer.address,
    ].filter((text): text is string => Boolean(text));
    const customerType = style(received ? 14 : 17.48, 'bold');
    const contactType = style(9.2, 'regular', palette.muted);
    const normal =
      this.y === 162 &&
      contacts.length <= 2 &&
      !/[\r\n]/.test(parties.customer.name) &&
      this.width(parties.customer.name, customerType) <= 290 &&
      contacts.every(
        (text) => !/[\r\n]/.test(text) && this.width(text, contactType) <= 290,
      ) &&
      dates.length === 2 &&
      dates.every(
        (date) =>
          this.width(date.value, style(9.57, 'semibold')) <= RIGHT - 369,
      );
    if (normal) {
      this.text(
        received ? 'R E C E I V E D  F R O M' : 'B I L L  T O',
        LEFT,
        197,
        label,
      );
      this.text(parties.customer.name, LEFT, 232, customerType);
      contacts.forEach((text, index) =>
        this.text(text, LEFT, 256 + index * 18, contactType),
      );
      this.push({
        kind: 'box',
        x: 351,
        y: 191,
        w: 0.8,
        h: 102,
        radius: 0,
        color: palette.rule,
      });
      dates.forEach((date, index) => {
        this.text(date.label, 369, 195 + 52 * index, label);
        this.text(date.value, 369, 219 + 52 * index, style(9.57, 'semibold'));
      });
      this.y = 293;
    } else {
      this.y += 22;
      this.ensure(35);
      this.text(received ? 'RECEIVED FROM' : 'BILL TO', LEFT, this.y, label);
      this.y += 12;
      this.paragraph(parties.customer.name, customerType);
      for (const text of contacts)
        this.paragraph(text, contactType, LEFT, WIDTH, 3);
      for (const field of dates) this.field(field);
    }
  }

  section(title: string, trailing?: string, following = 75) {
    this.ensure(45 + following);
    this.text(title, LEFT, this.y + 19, headline);
    if (trailing) this.text(trailing, RIGHT, this.y + 19, label, true);
    this.rule(this.y + 32, 1.1, palette.ink);
    this.y += 45;
  }

  tableHeader() {
    this.box(LEFT, this.y, WIDTH, 28, palette.total);
    this.text('DESCRIPTION', 60, this.y + 18, label);
    this.text('QTY', 343, this.y + 18, label, true);
    this.text('RATE', 437, this.y + 18, label, true);
    this.text('AMOUNT', 535.28, this.y + 18, label, true);
    this.y += 28;
  }

  item(
    index: number,
    text: string,
    quantity: string,
    rate: string,
    amount: string,
  ) {
    const numbers = [
      { text: quantity, right: 343, width: 23, type: numeric },
      { text: rate, right: 437, width: 88, type: numeric },
      {
        text: amount,
        right: 535.28,
        width: 92.28,
        type: style(9.2, 'semibold'),
      },
    ];
    if (
      numbers.some(
        (number) => this.width(number.text, number.type) > number.width,
      )
    ) {
      const continued = () => {
        this.tableHeader();
        this.text('Line ' + index + ' (continued)', 60, this.y + 15, label);
        this.y += 24;
      };
      this.ensure(40, () => this.tableHeader());
      this.paragraph(
        'Line ' + index + ': ' + text,
        description,
        60,
        WIDTH - 24,
        8,
        continued,
      );
      for (const [i, name] of ['Quantity', 'Rate', 'Amount'].entries())
        this.paragraph(
          name + ': ' + numbers[i]!.text,
          numeric,
          60,
          WIDTH - 24,
          2,
          continued,
        );
      this.ensure(10, continued);
      this.rule(this.y);
      this.y += 9;
      return;
    }
    const lines = this.wrap(text, 254, description);
    let offset = 0;
    while (offset < lines.length) {
      const continuation = offset > 0;
      const top = continuation ? 32 : 18;
      const minimum = Math.max(47, top + 20);
      if (this.y + minimum > BOTTOM) {
        this.page();
        this.tableHeader();
      }
      const count = Math.min(
        lines.length - offset,
        Math.max(1, Math.floor((BOTTOM - this.y - top - 20) / 14) + 1),
      );
      const height = Math.max(47, top + (count - 1) * 14 + 20);
      if (this.y + height > BOTTOM)
        throw new PdfLayoutError('Invoice row cannot fit on a page.');
      if (continuation)
        this.text('Line ' + index + ' (continued)', 60, this.y + 15, label);
      for (let i = 0; i < count; i++)
        this.text(lines[offset + i]!, 60, this.y + top + i * 14, description);
      if (!continuation)
        for (const number of numbers)
          this.text(number.text, number.right, this.y + 19, number.type, true);
      this.rule(this.y + height - 9, 0.7);
      this.y += height;
      offset += count;
    }
  }

  total(fields: readonly Field[], totalLabel: string, total: string) {
    const type = style(17.85, 'black');
    const small = style(10.12, 'semibold');
    const split = fields.some(
      (field) =>
        this.width(field.value, small) > 110 ||
        this.width(field.label, body) > 350,
    );
    const w = this.width(total, type) <= 195 ? 225.28 : WIDTH;
    const lines = this.wrap(total, w - 30, type);
    const h = 60 + (lines.length - 1) * 24;
    if (split) {
      for (const field of fields) this.field(field);
    } else {
      this.ensure((fields.length ? 38 + (fields.length - 1) * 19 : 0) + h);
      for (const [index, field] of fields.entries()) {
        this.text(
          field.label,
          416.3,
          this.y + 20 + index * 19,
          style(9.2, 'regular', palette.muted),
          true,
        );
        this.text(field.value, 535.28, this.y + 20 + index * 19, small, true);
      }
      this.y += fields.length ? 38 + (fields.length - 1) * 19 : 0;
    }
    this.ensure(h);
    const x = RIGHT - w;
    this.box(x, this.y, w, h, palette.total, 12);
    this.text(totalLabel, x + 15, this.y + 23, style(8, 'bold'));
    lines.forEach((line, index) =>
      this.text(line, RIGHT - 15, this.y + 47 + index * 24, type, true),
    );
    this.y += h;
  }

  /** Two-column payment fields where they fit; long fields remain fully visible. */
  panel(
    rows: readonly (readonly Field[])[],
    heading?: string,
    reference?: string,
    following = 0,
  ) {
    const inset = 17;
    const inner = WIDTH - 2 * inset;
    const left = LEFT + inset;
    const right = RIGHT - inset;
    const header = heading ? 39 : 0;
    const secondColumn = 299;
    const widths = rows.map((row) =>
      row.length === 2
        ? [secondColumn - left - 12, right - secondColumn]
        : [inner],
    );
    const lines = rows.map((row, i) =>
      row.map((field, j) => this.wrap(field.value, widths[i]![j]!, value)),
    );
    const heights = rows.map((row, i) =>
      Math.max(
        43,
        29 + Math.max(...row.map((_, j) => lines[i]![j]!.length)) * 14,
      ),
    );
    const h = header + heights.reduce((sum, item) => sum + item, 0) + 13;
    const refType = style(8.9, 'semibold');
    const fits =
      (!heading ||
        !reference ||
        this.width(heading, headline) + this.width(reference, refType) + 12 <=
          inner) &&
      rows.every((row, i) =>
        row.every(
          (field, j) => this.width(field.label, label) <= widths[i]![j]!,
        ),
      );
    // Keep the original 138-point invoice panel when its two rows fit.
    if (fits && h <= 500 && (heading || this.y + h <= BOTTOM)) {
      this.ensure(h + following);
      this.box(LEFT, this.y, WIDTH, h, palette.panel, 12);
      let y = this.y + 14;
      if (heading) {
        this.text(heading, left, this.y + 27.01, headline);
        if (reference)
          this.text(reference, right, this.y + 27.01, refType, true);
        this.rule(this.y + 39, 0.8, palette.rule, left, right);
        y = this.y + header + 9;
      }
      rows.forEach((row, i) => {
        row.forEach((field, j) => {
          const x = j === 0 ? left : secondColumn;
          this.text(field.label, x, y + 14, label);
          lines[i]![j]!.forEach((line, k) =>
            this.text(line, x, y + 35 + k * 14, value),
          );
        });
        y += heights[i]!;
      });
      this.y += h;
      return;
    }
    // Long free-form fields use a flowing panel per page rather than clipped cells.
    const textLines: {
      text: string;
      type: TextStyle;
      startsField?: boolean;
    }[] = [
      ...(heading
        ? [{ text: heading, type: headline, startsField: true }]
        : []),
      ...(reference
        ? this.wrap(reference, inner, numeric).map((text) => ({
            text,
            type: numeric,
          }))
        : []),
      ...rows.flatMap((row) =>
        row.flatMap((field) => [
          { text: field.label, type: label, startsField: true },
          ...this.wrap(field.value, inner, body).map((text) => ({
            text,
            type: body,
          })),
        ]),
      ),
    ];
    let offset = 0;
    while (offset < textLines.length) {
      this.ensure(textLines[offset]!.startsField ? 55 : 41);
      let count = Math.min(
        textLines.length - offset,
        Math.floor((BOTTOM - this.y - 27) / 14),
      );
      if (
        textLines[offset + count - 1]?.startsField &&
        offset + count < textLines.length
      )
        count--;
      if (count < 1)
        throw new PdfLayoutError('Payment information cannot fit.');
      const height = 27 + count * 14;
      this.box(LEFT, this.y, WIDTH, height, palette.panel, 12);
      for (let i = 0; i < count; i++) {
        const { text, type } = textLines[offset + i]!;
        this.text(text, left, this.y + 19 + i * 14, type);
      }
      this.y += height;
      offset += count;
      if (offset < textLines.length) this.page();
    }
  }

  terms(text: string) {
    const type = style(8.56, 'regular', palette.ink, 0.5);
    if (
      !/[\r\n]/.test(text) &&
      this.width(text, type) <= WIDTH &&
      this.y + 48 <= BOTTOM
    ) {
      this.text(
        'PAYMENT TERMS',
        LEFT,
        this.y + 23.01,
        style(7.5, 'bold', palette.muted),
      );
      this.text(text, LEFT, this.y + 44.01, type);
      this.y += 48;
    } else {
      this.y += 13;
      this.field({ label: 'PAYMENT TERMS', value: text });
    }
  }

  finish(footer?: string) {
    const footerStyle = style(8.74, 'semibold');
    const short =
      !footer ||
      (!/[\r\n]/.test(footer) && this.width(footer, footerStyle) <= WIDTH - 90);
    if (footer && !short)
      this.field({ label: 'FOOTER MESSAGE', value: footer });
    const count = this.pages.length;
    for (const [index, page] of this.pages.entries()) {
      page.push({
        kind: 'rule',
        x: LEFT,
        right: RIGHT,
        y: 777.89,
        color: palette.rule,
        width: 0.8,
      });
      if (footer && short)
        page.push({
          kind: 'text',
          text: footer,
          x: LEFT,
          y: 797.9,
          style: footerStyle,
        });
      if (count > 1 || this.preview) {
        const type = style(8, 'bold', palette.muted);
        const text = 'Page ' + (index + 1) + ' of ' + count;
        page.push({
          kind: 'text',
          text,
          x: RIGHT - this.width(text, type),
          y: 797.9,
          style: type,
        });
      }
    }
    return this.pages;
  }
}

function bankingRows(banking: string): Field[][] {
  const expected = [
    'BANK NAME',
    'ACCOUNT HOLDER',
    'ACCOUNT NUMBER',
    'BRANCH CODE',
  ];
  const values = new Map<string, string>();
  const lines = banking.split(/\r?\n/).filter((line) => line.trim());
  for (const line of lines) {
    const match =
      /^\s*(bank(?: name)?|account holder|account number|branch code)\s*:\s*(.+)$/i.exec(
        line,
      );
    if (!match) return [[{ label: 'BANKING INSTRUCTIONS', value: banking }]];
    const key =
      match[1]!.toUpperCase() === 'BANK'
        ? 'BANK NAME'
        : match[1]!.toUpperCase();
    if (values.has(key))
      return [[{ label: 'BANKING INSTRUCTIONS', value: banking }]];
    values.set(key, match[2]!);
  }
  if (!expected.every((key) => values.has(key)))
    return [[{ label: 'BANKING INSTRUCTIONS', value: banking }]];
  const fields = expected.map((key) => ({
    label: key,
    value: values.get(key)!,
  }));
  return [fields.slice(0, 2), fields.slice(2)];
}

export function planInvoice(
  invoice: InvoiceContent,
  measure: Measure,
  options: { preview?: boolean; logo?: LogoSize } = {},
): Drawing[][] {
  const { currency, locale, stage, period } = invoice;
  const money = (amount: string) => invoiceMoney(amount, currency, locale);
  const date = (value: string) => displayDate(value, locale);
  const layout = new Layout(
    measure,
    'INVOICE',
    invoice.identifier,
    options.preview === true,
  );
  layout.parties(
    invoice,
    [
      { label: 'I S S U E  D A T E', value: date(invoice.issueDate) },
      { label: 'D U E  D A T E', value: date(invoice.dueDate) },
    ],
    false,
    options.logo,
  );
  if (period)
    layout.field({
      label: 'BILLING PERIOD',
      value:
        date(period.start) + ' to ' + date(addDays(period.endExclusive, -1)),
    });
  layout.section(
    'S E R V I C E S  &  F E E S',
    String(invoice.lines.length).padStart(2, '0') + ' LINE ITEMS',
  );
  layout.ensure(75);
  layout.tableHeader();
  invoice.lines.forEach((line, index) =>
    layout.item(
      index + 1,
      line.description,
      exactNumber(line.quantity, locale),
      money(line.unitRate),
      money(line.total),
    ),
  );
  if (stage) {
    layout.field({
      label:
        stage.stage === 'deposit' ? 'PROJECT DEPOSIT' : 'PROJECT FINAL BALANCE',
      value:
        stage.description +
        '\nAgreed total: ' +
        money(stage.agreedTotal) +
        '\nDeposit (' +
        exactNumber(stage.depositPercent, locale) +
        '%): ' +
        money(stage.deposit) +
        '\nFinal balance: ' +
        money(stage.final) +
        (stage.depositIdentifier
          ? '\nDeposit invoice: ' + stage.depositIdentifier
          : ''),
    });
  }
  if (invoice.notes) layout.field({ label: 'NOTES', value: invoice.notes });
  const totals: Field[] = [
    { label: 'Subtotal', value: money(invoice.subtotal) },
  ];
  if (!/^0(?:\.0+)?$/.test(invoice.discount))
    totals.push({ label: 'Discount', value: money(invoice.discount) });
  if (invoice.applied !== undefined && invoice.stillDue !== undefined) {
    totals.push({ label: 'Invoice total', value: money(invoice.total) });
    totals.push({
      label: 'Applied at issuance',
      value: money(invoice.applied),
    });
  }
  layout.total(totals, 'TOTAL DUE', money(invoice.stillDue ?? invoice.total));
  if (invoice.issuer.banking) {
    layout.y += 24.89;
    layout.panel(
      bankingRows(invoice.issuer.banking),
      'P A Y M E N T  D E T A I L S',
      'Reference: ' + invoice.identifier,
      invoice.termsLine ? 48 : 0,
    );
  }
  if (invoice.termsLine) layout.terms(invoice.termsLine);
  return layout.finish(invoice.footer);
}

export function planReceipt(
  receipt: ReceiptPayload,
  measure: Measure,
  options: { preview?: boolean; logo?: LogoSize } = {},
): Drawing[][] {
  const money = (amount: string) =>
    invoiceMoney(amount, receipt.currency, receipt.locale);
  const date = (value: string) => displayDate(value, receipt.locale);
  const layout = new Layout(
    measure,
    'PAYMENT RECEIPT',
    receipt.identifier,
    options.preview === true,
  );
  layout.parties(
    receipt,
    [
      { label: 'R E C E I V E D  D A T E', value: date(receipt.receivedDate) },
      { label: 'R E C E I P T  D A T E', value: date(receipt.receiptDate) },
    ],
    true,
    options.logo,
  );
  layout.y += 20;
  layout.section('P A Y M E N T  R E C E I V E D', undefined, 65);
  layout.y += 8;
  const rows: Field[][] = [];
  if (receipt.purpose)
    rows.push([{ label: 'PAYMENT FOR', value: receipt.purpose }]);
  rows.push([
    { label: 'PAYMENT STATUS', value: 'PAYMENT RECEIVED' },
    { label: 'PAYMENT METHOD', value: receipt.method },
  ]);
  if (receipt.reference)
    rows.push([{ label: 'PAYMENT REFERENCE', value: receipt.reference }]);
  for (const allocation of receipt.allocations) {
    const period = allocation.period;
    const stage = allocation.stage;
    const context = [
      ...(allocation.identifier ? ['Invoice: ' + allocation.identifier] : []),
      ...(period
        ? [
            period.description,
            'Billing period: ' +
              date(period.start) +
              ' to ' +
              date(addDays(period.endExclusive, -1)),
          ]
        : []),
      ...(stage
        ? [
            stage.description,
            stage.stage === 'deposit'
              ? 'Deposit received'
              : 'Final balance received',
          ]
        : []),
      'Amount: ' + money(allocation.amount),
    ];
    rows.push([
      {
        label: period
          ? 'PERIOD PAYMENT'
          : stage
            ? 'PROJECT PAYMENT'
            : 'INVOICE PAYMENT',
        value: context.join('\n'),
      },
    ]);
    if (stage) {
      rows.push([
        { label: 'FULL AGREED PROJECT VALUE', value: money(stage.agreedTotal) },
        {
          label:
            stage.stage === 'deposit' ? 'DEPOSIT PAID' : 'FINAL BALANCE PAID',
          value: money(allocation.amount),
        },
      ]);
      if (allocation.remainingProjectBalance !== undefined)
        rows.push([
          {
            label: 'REMAINING PROJECT BALANCE',
            value: money(allocation.remainingProjectBalance),
          },
        ]);
    }
  }
  layout.panel(rows);
  layout.y += 18;
  layout.total([], 'AMOUNT RECEIVED', money(receipt.amount));
  return layout.finish(receipt.footer);
}
