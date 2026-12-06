import { jsPDF } from 'jspdf';
import { createProfessionalPdfRenderer } from './jspdf-renderer';
import type { FontFiles } from './jspdf-renderer';

async function loadFonts(): Promise<FontFiles> {
  const read = async (face: string) => {
    const base = new URL(import.meta.env.BASE_URL, document.baseURI);
    const url = new URL(`fonts/SourceSans3-${face}.ttf`, base);
    const response = await fetch(url, { mode: 'same-origin' });
    if (!response.ok) throw new Error('Could not load PDF fonts.');
    return new Uint8Array(await response.arrayBuffer());
  };
  const [regular, semibold, bold, black] = await Promise.all([
    read('Regular'),
    read('Semibold'),
    read('Bold'),
    read('Black'),
  ]);
  return { regular, semibold, bold, black };
}

export const browserPdfRenderer = createProfessionalPdfRenderer(
  () =>
    new jsPDF({
      format: 'a4',
      orientation: 'portrait',
      unit: 'pt',
      compress: true,
      putOnlyUsedFonts: true,
    }),
  loadFonts,
);
