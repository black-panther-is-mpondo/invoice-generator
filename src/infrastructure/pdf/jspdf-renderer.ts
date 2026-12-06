import type { InvoiceRenderer } from '../../application/invoice-issuance';
import type { InvoicePayload, PreparedPdf, ReceiptPayload } from '../../application/ledger';
import {
  type Drawing,
  type Face,
  type InvoiceContent,
  type TextStyle,
  planInvoice,
  planReceipt,
  PdfLayoutError,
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
  roundedRect(x: number, y: number, w: number, h: number, rx: number, ry: number, style: 'F'): unknown;
  line(x1: number, y1: number, x2: number, y2: number): unknown;
  addImage(data: Uint8Array, format: 'PNG', x: number, y: number, w: number, h: number): unknown;
  addPage(): unknown;
  output(type: 'blob'): Blob;
}

export type FontFiles = Readonly<Record<Face, Uint8Array>>;
const faces = ['regular', 'semibold', 'bold', 'black'] as const;
const family = (face: Face) => 'SourceSans3-' + face;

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
    if (!bytes.length) throw new PdfLayoutError('Missing Source Sans 3 font: ' + face);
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
function checkedText(doc: JsPdfDocument, text: string) {
  const normalized = text.normalize('NFC');
  const font = doc.getFont() as {
    metadata?: { characterToGlyph?: (code: number) => number };
  };
  const metadata = font.metadata;
  if (typeof metadata?.characterToGlyph !== 'function')
    throw new PdfLayoutError('Embedded font glyph validation is unavailable.');
  for (const character of normalized) {
    const code = character.codePointAt(0)!;
    if (
      code > 0xffff ||
      !/^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Common}]$/u.test(character) ||
      /\p{C}|\p{M}/u.test(character) ||
      !metadata.characterToGlyph(code)
    )
      throw new PdfLayoutError('Unsupported document character U+' + code.toString(16).toUpperCase().padStart(4, '0') + '. Use supported text before issuing.');
  }
  return normalized;
}

function runs(doc: JsPdfDocument, text: string, style: TextStyle) {
  select(doc, style);
  const value = checkedText(doc, text);
  if (!style.wordSpace) return [{ value, width: doc.getTextWidth(value), draw: true }];
  // Separate words and spaces so the extra 0.5 pt is applied only to spaces.
  // Both measurement and drawing use these same runs.
  return (value.match(/ +|[^ ]+/g) ?? []).map((part) => ({
    value: part,
    width: doc.getTextWidth(part) + (/^ +$/.test(part) ? part.length * style.wordSpace : 0),
    draw: !/^ +$/.test(part),
  }));
}

async function raster(logo?: Blob) {
  if (!logo) return undefined;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(logo.type) || logo.size > 4 * 1024 * 1024)
    throw new PdfLayoutError('Unsupported or oversized business logo.');
  const image = await createImageBitmap(logo);
  try {
    if (image.width > 4096 || image.height > 4096 || image.width * image.height > 8_000_000)
      throw new PdfLayoutError('Business logo dimensions exceed the limit.');
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (!context) throw new PdfLayoutError('Logo raster conversion is unavailable.');
    context.drawImage(image, 0, 0);
    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new PdfLayoutError('Logo conversion failed.')), 'image/png');
    });
    return { width: image.width, height: image.height, bytes: new Uint8Array(await png.arrayBuffer()) };
  } finally {
    image.close();
  }
}

function draw(doc: JsPdfDocument, drawing: Drawing, logo: Awaited<ReturnType<typeof raster>>) {
  switch (drawing.kind) {
    case 'text': {
      doc.setTextColor(drawing.style.color);
      let x = drawing.x;
      for (const run of runs(doc, drawing.text, drawing.style)) {
        if (run.draw) doc.text(run.value, x, drawing.y);
        x += run.width;
      }
      break;
    }
    case 'rule':
      doc.setDrawColor(drawing.color);
      doc.setLineWidth(drawing.width);
      doc.line(drawing.x, drawing.y, drawing.right, drawing.y);
      break;
    case 'box':
      doc.setFillColor(drawing.color);
      if (drawing.radius)
        doc.roundedRect(drawing.x, drawing.y, drawing.w, drawing.h, drawing.radius, drawing.radius, 'F');
      else doc.rect(drawing.x, drawing.y, drawing.w, drawing.h, 'F');
      break;
    case 'logo':
      if (!logo) throw new PdfLayoutError('Referenced logo is unavailable.');
      doc.addImage(logo.bytes, 'PNG', drawing.x, drawing.y, drawing.w, drawing.h);
      break;
  }
}

export interface ProfessionalPdfRenderer extends InvoiceRenderer {
  preview(content: InvoiceContent, logo?: Blob): Promise<PreparedPdf>;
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
      throw new PdfLayoutError('The document logo does not match the frozen profile.');
    const doc = createDocument();
    register(doc, await fonts());
    const image = await raster(logo);
    const measure = (text: string, style: TextStyle) =>
      runs(doc, text, style).reduce((width, run) => width + run.width, 0);
    const pages = 'receiptDate' in content
      ? planReceipt(content, measure, { preview, logo: image })
      : planInvoice(content, measure, { preview, logo: image });
    for (const [index, page] of pages.entries()) {
      if (index) doc.addPage();
      for (const drawing of page) draw(doc, drawing, image);
    }
    const blob = doc.output('blob');
    if (blob.type !== 'application/pdf' || blob.size > 32 * 1024 * 1024 || !blob.size)
      throw new PdfLayoutError('PDF output is invalid or exceeds the 32 MiB limit.');
    if (await blob.slice(0, 5).text() !== '%PDF-')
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
      return compose({ ...content, identifier: 'DRAFT - NOT ISSUED' }, logo, true);
    },
    renderReceipt(payload, logo) {
      version(payload);
      return compose(payload, logo, false);
    },
  };
}
