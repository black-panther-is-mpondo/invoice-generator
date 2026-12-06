import { PdfLayoutError } from '../../application/invoice-issuance';
import type {
  InvoicePreview,
  InvoiceRenderer,
} from '../../application/invoice-issuance';
import type {
  InvoicePayload,
  PreparedPdf,
  ReceiptPayload,
} from '../../application/ledger';
import {
  type Drawing,
  type Face,
  type InvoiceContent,
  type TextStyle,
  planInvoice,
  planReceipt,
} from './layout';

/** Minimal jsPDF surface. The composition root supplies the installed constructor
 * and same-origin, pinned Source Sans 3 TTF loader; no test renderer is shipped.
 */
export interface JsPdfDocument {
  addFileToVFS(name: string, data: string): unknown;
  addFont(file: string, family: string, style: string): unknown;
  setFont(family: string, style: string): unknown;
  setFontSize(size: number): unknown;
  getFont(): unknown;
  getTextWidth(text: string): number;
  setTextColor(color: string): unknown;
  setFillColor(color: string): unknown;
  setDrawColor(color: string): unknown;
  setLineWidth(width: number): unknown;
  text(text: string, x: number, y: number): unknown;
  rect(x: number, y: number, w: number, h: number, style: 'F'): unknown;
  roundedRect(
    x: number,
    y: number,
    w: number,
    h: number,
    rx: number,
    ry: number,
    style: 'F',
  ): unknown;
  line(x1: number, y1: number, x2: number, y2: number): unknown;
  addImage(
    data: Uint8Array,
    format: 'PNG',
    x: number,
    y: number,
    w: number,
    h: number,
  ): unknown;
  addPage(): unknown;
  output(type: 'blob'): Blob;
}

export type FontFiles = Readonly<Record<Face, Uint8Array>>;
const faces = ['regular', 'semibold', 'bold', 'black'] as const;
const family = (face: Face, variant = 0) =>
  'SourceSans3-' + face + (variant ? '-' + variant : '');

function base64(bytes: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(binary);
}

function register(doc: JsPdfDocument, fonts: FontFiles) {
  for (const face of faces) {
    const file = family(face) + '.ttf';
    const bytes = fonts[face];
    if (!bytes.length)
      throw new PdfLayoutError('Missing Source Sans 3 font: ' + face);
    doc.addFileToVFS(file, base64(bytes));
    doc.addFont(file, family(face), 'normal');
  }
}

function select(doc: JsPdfDocument, style: TextStyle) {
  doc.setFont(family(style.face), 'normal');
  doc.setFontSize(style.size);
}

/** jsPDF's TTF metadata supplies cmap lookup. Fail closed if a library version
 * changes the contract. The initial supported shaping policy is Latin, Greek
 * and Cyrillic plus supported common punctuation/symbols, not complex scripts.
 */
function glyphLookup(doc: JsPdfDocument) {
  const font = doc.getFont() as {
    metadata?: { characterToGlyph?: (code: number) => number };
  };
  const metadata = font.metadata;
  if (typeof metadata?.characterToGlyph !== 'function')
    throw new PdfLayoutError('Embedded font glyph validation is unavailable.');
  return metadata.characterToGlyph.bind(metadata);
}

function checkedText(text: string, glyph: ReturnType<typeof glyphLookup>) {
  const normalized = text.normalize('NFC');
  for (const character of normalized) {
    const code = character.codePointAt(0)!;
    if (
      code > 0xffff ||
      !/^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Common}]$/u.test(
        character,
      ) ||
      /\p{C}|\p{M}/u.test(character) ||
      !glyph(code)
    )
      throw new PdfLayoutError(
        'Unsupported document character U+' +
          code.toString(16).toUpperCase().padStart(4, '0') +
          '. Use supported text before issuing.',
      );
  }
  return normalized;
}

function textWidth(doc: JsPdfDocument, text: string, style: TextStyle) {
  select(doc, style);
  const value = checkedText(text, glyphLookup(doc));
  return (
    doc.getTextWidth(value) + (value.match(/ /g)?.length ?? 0) * style.wordSpace
  );
}

function textPainter(doc: JsPdfDocument) {
  const glyphs = new Map(
    faces.map((face) => [face, new Map<number, string[]>()]),
  );
  const resources = new Set(faces.map((face) => family(face)));
  return ({ text, x, y, style }: Extract<Drawing, { kind: 'text' }>) => {
    select(doc, style);
    doc.setTextColor(style.color);
    const glyph = glyphLookup(doc);
    const value = checkedText(text, glyph);
    const used = glyphs.get(style.face)!;
    let run = '';
    let variant = 0;
    function flush() {
      if (!run) return;
      const name = family(style.face, variant);
      if (!resources.has(name)) {
        doc.addFont(family(style.face) + '.ttf', name, 'normal');
        resources.add(name);
      }
      doc.setFont(name, 'normal');
      doc.text(run, x, y);
      x += doc.getTextWidth(run);
      run = '';
    }
    for (const character of value) {
      // jsPDF can map a glyph to only one Unicode character per PDF font.
      // Use another resource of the same face for conflicting cmap entries.
      const id = glyph(character.charCodeAt(0));
      const aliases = used.get(id) ?? [];
      if (!used.has(id)) used.set(id, aliases);
      if (!aliases.includes(character)) aliases.push(character);
      const next = aliases.indexOf(character);
      if (next !== variant) flush();
      variant = next;
      run += character;
      if (character === ' ' && style.wordSpace) {
        flush();
        x += style.wordSpace;
      }
    }
    flush();
  };
}

async function raster(logo?: Blob) {
  if (!logo) return undefined;
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(logo.type) ||
    logo.size > 4 * 1024 * 1024
  )
    throw new PdfLayoutError('Unsupported or oversized business logo.');
  const image = await createImageBitmap(logo);
  try {
    if (
      image.width > 4096 ||
      image.height > 4096 ||
      image.width * image.height > 8_000_000
    )
      throw new PdfLayoutError('Business logo dimensions exceed the limit.');
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (!context)
      throw new PdfLayoutError('Logo raster conversion is unavailable.');
    context.drawImage(image, 0, 0);
    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) =>
          blob
            ? resolve(blob)
            : reject(new PdfLayoutError('Logo conversion failed.')),
        'image/png',
      );
    });
    return {
      width: image.width,
      height: image.height,
      bytes: new Uint8Array(await png.arrayBuffer()),
    };
  } finally {
    image.close();
  }
}

function draw(
  doc: JsPdfDocument,
  drawing: Drawing,
  logo: Awaited<ReturnType<typeof raster>>,
  drawText: ReturnType<typeof textPainter>,
) {
  switch (drawing.kind) {
    case 'text':
      drawText(drawing);
      break;
    case 'rule':
      doc.setDrawColor(drawing.color);
      doc.setLineWidth(drawing.width);
      doc.line(drawing.x, drawing.y, drawing.right, drawing.y);
      break;
    case 'box':
      doc.setFillColor(drawing.color);
      if (drawing.radius)
        doc.roundedRect(
          drawing.x,
          drawing.y,
          drawing.w,
          drawing.h,
          drawing.radius,
          drawing.radius,
          'F',
        );
      else doc.rect(drawing.x, drawing.y, drawing.w, drawing.h, 'F');
      break;
    case 'logo':
      if (!logo) throw new PdfLayoutError('Referenced logo is unavailable.');
      doc.addImage(
        logo.bytes,
        'PNG',
        drawing.x,
        drawing.y,
        drawing.w,
        drawing.h,
      );
      break;
  }
}

export interface ProfessionalPdfRenderer extends InvoiceRenderer {
  preview(content: InvoicePreview, logo?: Blob): Promise<PreparedPdf>;
  renderReceipt(payload: ReceiptPayload, logo?: Blob): Promise<PreparedPdf>;
}

export function createProfessionalPdfRenderer(
  createDocument: () => JsPdfDocument,
  loadFonts: () => Promise<FontFiles>,
): ProfessionalPdfRenderer {
  let cached: Promise<FontFiles> | undefined;
  const fonts = () => {
    cached ??= loadFonts().catch((error: unknown) => {
      cached = undefined;
      throw error;
    });
    return cached;
  };

  async function compose(
    content: InvoiceContent | ReceiptPayload,
    logo: Blob | undefined,
    preview: boolean,
  ): Promise<PreparedPdf> {
    if (Boolean(content.issuer.logoId) !== Boolean(logo))
      throw new PdfLayoutError(
        'The document logo does not match the frozen profile.',
      );
    const doc = createDocument();
    register(doc, await fonts());
    const image = await raster(logo);
    const measure = (text: string, style: TextStyle) =>
      textWidth(doc, text, style);
    const pages =
      'receiptDate' in content
        ? planReceipt(content, measure, { preview, logo: image })
        : planInvoice(content, measure, { preview, logo: image });
    const drawText = textPainter(doc);
    for (const [index, page] of pages.entries()) {
      if (index) doc.addPage();
      for (const drawing of page) draw(doc, drawing, image, drawText);
    }
    const blob = doc.output('blob');
    if (
      blob.type !== 'application/pdf' ||
      blob.size > 32 * 1024 * 1024 ||
      !blob.size
    )
      throw new PdfLayoutError(
        'PDF output is invalid or exceeds the 32 MiB limit.',
      );
    if ((await blob.slice(0, 5).text()) !== '%PDF-')
      throw new PdfLayoutError('The renderer did not return a PDF.');
    return { blob, payloadVersion: 1 };
  }

  function version(payload: InvoicePayload | ReceiptPayload) {
    if (payload.version !== 1 || payload.renderer !== 'a4-monochrome-v1')
      throw new PdfLayoutError('Unsupported frozen document version.');
  }
  return {
    render(payload, logo) {
      version(payload);
      return compose(payload, logo, false);
    },
    preview(content, logo) {
      return compose(
        { ...content, identifier: 'DRAFT - NOT ISSUED' },
        logo,
        true,
      );
    },
    renderReceipt(payload, logo) {
      version(payload);
      return compose(payload, logo, false);
    },
  };
}
