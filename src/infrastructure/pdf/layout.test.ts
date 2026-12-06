/// <reference types="node" />

import { readFile } from 'node:fs/promises';
import { jsPDF } from 'jspdf';
import { describe, expect, it } from 'vitest';
import type { InvoicePayload, ReceiptPayload } from '../../application/ledger';
import {
  A4,
  containLogo,
  planInvoice,
  planReceipt,
  wrapText,
  type Measure,
  type Drawing,
} from './layout';
import { createProfessionalPdfRenderer } from './jspdf-renderer';

const measure: Measure = (text, style) =>
  [...text].length * style.size * 0.48 +
  (text.match(/ /g)?.length ?? 0) * style.wordSpace;
const invoice: InvoicePayload = {
  version: 1,
  renderer: 'a4-monochrome-v1',
  identifier: 'inv_2026_001_example',
  issuer: {
    id: 'issuer',
    name: 'Example Studio',
    timezone: 'Africa/Johannesburg',
    banking:
      'Bank name: Example Bank\nAccount holder: Example Studio\nAccount number: 0000000000\nBranch code: 000000',
  },
  customer: {
    id: 'customer',
    name: 'Example Company',
    email: 'client@example.test',
  },
  locale: 'en-ZA',
  currency: { code: 'ZAR', scale: 2 },
  issueDate: '2026-12-06',
  dueDate: '2026-12-08',
  subtotal: '3500.00',
  discount: '0.00',
  total: '3500.00',
  lines: [
    {
      description: 'Website development',
      quantity: '1',
      unitRate: '3000',
      total: '3000.00',
    },
    {
      description: 'Domain configuration',
      quantity: '1',
      unitRate: '500',
      total: '500.00',
    },
  ],
  termsLine: 'Pay by the due date shown.',
  footer: 'Thank you for your business.',
};

describe('jsPDF with the bundled fonts', () => {
  const read = (face: string) =>
    readFile(
      new URL(`../../../public/fonts/SourceSans3-${face}.ttf`, import.meta.url),
    );
  const renderer = createProfessionalPdfRenderer(
    () => new jsPDF({ unit: 'pt', format: 'a4', putOnlyUsedFonts: true }),
    async () => {
      const [regular, semibold, bold, black] = await Promise.all([
        read('Regular'),
        read('Semibold'),
        read('Bold'),
        read('Black'),
      ]);
      return { regular, semibold, bold, black };
    },
  );

  it('embeds the four faces and distinct Unicode mappings for shared glyphs', async () => {
    const { blob } = await renderer.render({
      ...invoice,
      notes: 'Café — Καλή μέρα — Москва — one‑two - three 1 234 €',
    });
    const pdf = await blob.text();
    expect(pdf.slice(0, 5)).toBe('%PDF-');
    const [, width, height] = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf)!;
    expect(Number(width)).toBeCloseTo(A4.width, 2);
    expect(Number(height)).toBeCloseTo(A4.height, 2);
    for (const face of ['regular', 'semibold', 'bold', 'black'])
      expect(pdf.includes('/BaseFont /SourceSans3-' + face)).toBe(true);
    for (const code of ['0020', '00a0', '202f', '002d', '2011', '041c', '039a'])
      expect(new RegExp('<[a-f0-9]{4}><' + code + '>').test(pdf), code).toBe(
        true,
      );
    expect(pdf.includes('/BaseFont /SourceSans3-regular-1')).toBe(true);
  });

  it('blocks unsupported characters before producing draft bytes', async () => {
    await expect(
      renderer.preview({ ...invoice, notes: 'Unsupported 🧪' }),
    ).rejects.toThrow('Unsupported document character U+1F9EA');
  });
});

function textOf(pages: Drawing[][]) {
  return pages
    .flat()
    .flatMap((drawing) => (drawing.kind === 'text' ? [drawing.text] : []))
    .join('\n');
}

function assertBounds(pages: Drawing[][]) {
  for (const page of pages) {
    for (const item of page) {
      if (item.kind === 'text') {
        expect(item.x).toBeGreaterThanOrEqual(47.98);
        expect(item.x + measure(item.text, item.style)).toBeLessThanOrEqual(
          547.3,
        );
        expect(item.y).toBeLessThan(A4.height);
      } else if (item.kind === 'box' || item.kind === 'logo') {
        expect(item.x + item.w).toBeLessThanOrEqual(547.3);
        expect(item.y + item.h).toBeLessThanOrEqual(773.01);
      }
    }
  }
}

describe('reference PDF layout with injected measurements', () => {
  it('preserves the two-line header, item, total and banking anchors', () => {
    const pages = planInvoice(invoice, measure);
    expect(pages[0]).toContainEqual(
      expect.objectContaining({ kind: 'rule', y: 162 }),
    );
    expect(pages[0]).toContainEqual(
      expect.objectContaining({ kind: 'box', y: 338, h: 28 }),
    );
    expect(pages[0]).toContainEqual(
      expect.objectContaining({
        kind: 'text',
        text: 'Website development',
        y: 384,
      }),
    );
    expect(pages[0]).toContainEqual(
      expect.objectContaining({ kind: 'box', y: 498, h: 60 }),
    );
    expect(pages[0]).toContainEqual(
      expect.objectContaining({ kind: 'box', y: 582.89 }),
    );
    expect(pages[0]).toContainEqual(
      expect.objectContaining({
        kind: 'text',
        text: 'ACCOUNT HOLDER',
        x: 299,
        y: expect.closeTo(644.89, 2),
      }),
    );
    expect(pages[0]).toContainEqual(
      expect.objectContaining({
        kind: 'text',
        text: 'Pay by the due date shown.',
        y: expect.closeTo(764.9, 2),
      }),
    );
    expect(textOf(pages)).not.toContain('DESIGN PREVIEW');
    assertBounds(pages);
  });

  it('keeps exact line values and zero due for a prepaid recurring invoice', () => {
    const pages = planInvoice(
      {
        ...invoice,
        applied: '3500.00',
        stillDue: '0.00',
        period: { start: '2026-12-01', endExclusive: '2027-01-01' },
      },
      measure,
    );
    const text = textOf(pages);
    expect(text).toContain('Applied at issuance');
    expect(text).toContain('ZAR 0,00');
    expect(text).toContain('31 December 2026');
    assertBounds(pages);
  });

  it('paginates long descriptions and marks every preview page', () => {
    const pages = planInvoice(
      {
        ...invoice,
        lines: [
          {
            ...invoice.lines[0]!,
            description: 'Long description '.repeat(350),
          },
        ],
        subtotal: '3000.00',
        total: '3000.00',
      },
      measure,
      { preview: true },
    );
    expect(pages.length).toBeGreaterThan(1);
    expect(
      pages.every((page) =>
        textOf([page]).includes('DESIGN PREVIEW / NOT ISSUED'),
      ),
    ).toBe(true);
    expect(textOf(pages)).toContain('(continued)');
    assertBounds(pages);
  });

  it('reflows wide exact amounts without losing digits', () => {
    const amount = '999999999999999999999999.1234';
    const pages = planInvoice(
      {
        ...invoice,
        locale: 'en-US',
        currency: { code: 'CLF', scale: 4 },
        subtotal: amount,
        total: amount,
        discount: '0.0000',
        lines: [
          {
            description: 'Large fictional charge',
            quantity: '1',
            unitRate: amount,
            total: amount,
          },
        ],
      },
      measure,
    );
    expect(textOf(pages)).toContain('CLF 999,999,999,999,999,999,999,999.1234');
    assertBounds(pages);
  });

  it('keeps nonconsecutive periods and their allocations visible on receipt pages', () => {
    const receipt: ReceiptPayload = {
      version: 1,
      renderer: 'a4-monochrome-v1',
      identifier: 'rct_2026_001_example',
      issuer: invoice.issuer,
      customer: invoice.customer,
      locale: 'en-US',
      currency: invoice.currency,
      receiptDate: '2026-12-06',
      receivedDate: '2026-12-05',
      amount: '20.00',
      method: 'Bank transfer',
      reference: 'Example reference',
      allocations: ['2026-01-01', '2026-03-01'].map((start, index) => ({
        id: String(index),
        targetId: String(index),
        targetKind: 'period',
        amount: '10.00',
        period: {
          id: String(index),
          planId: 'plan',
          cadence: 'monthly',
          index,
          start,
          endExclusive: index ? '2026-04-01' : '2026-02-01',
          dueDate: start,
          description: 'Example hosting',
          priceEffectiveFrom: start,
          amount: '10.00',
        },
      })),
    };
    const pages = planReceipt(receipt, measure);
    const text = textOf(pages);
    expect(text).toContain('January 1, 2026');
    expect(text).toContain('March 1, 2026');
    expect(text).toContain('ZAR 20.00');
    expect(text).not.toContain('Example Bank');
    assertBounds(pages);
  });

  it('wraps long tokens and fits a portrait logo without distortion', () => {
    const type = {
      size: 10,
      face: 'regular',
      color: '#000000',
      wordSpace: 0,
    } as const;
    expect(wrapText('abcdefghijklmnop', 24, type, measure).join('')).toBe(
      'abcdefghijklmnop',
    );
    expect(containLogo({ width: 100, height: 200 }, 60, 50)).toEqual({
      width: 25,
      height: 50,
    });
  });
});
