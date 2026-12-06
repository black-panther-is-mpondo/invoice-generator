import { useEffect, useState } from 'react';
import { PdfLayoutError } from '@/application/invoice-issuance';
import type { PreparedPdf } from '@/application/ledger';

export function useDraftPdf(read: (() => Promise<PreparedPdf>) | undefined) {
  const [result, setResult] = useState<{
    read: NonNullable<typeof read>;
    url?: string;
    error?: string;
  }>();
  useEffect(() => {
    if (!read) return;
    let active = true;
    let url: string | undefined;
    void read()
      .then((pdf) => {
        if (!active) return;
        url = URL.createObjectURL(pdf.blob);
        setResult({ read, url });
      })
      .catch((error: unknown) => {
        if (active)
          setResult({
            read,
            error:
              error instanceof PdfLayoutError
                ? error.message
                : 'Could not render the draft PDF. Try the preview again.',
          });
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [read]);
  return read && result?.read === read ? result : undefined;
}

export function DraftPdfPreview({
  active,
  result,
}: {
  active: boolean;
  result: ReturnType<typeof useDraftPdf>;
}) {
  if (!active) return null;
  if (!result) return <p role="status">Rendering draft PDF…</p>;
  if (result.error) return <p role="alert">{result.error}</p>;
  return (
    <a
      className="text-link"
      href={result.url}
      target="_blank"
      rel="noopener noreferrer"
    >
      Open draft PDF preview (new tab)
    </a>
  );
}
