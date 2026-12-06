import { useCallback, useEffect, useId, useRef, useState } from 'react';

import type { LocalWorkspace } from '@/app/providers/ledger-context';
import type { LedgerContext } from '@/application/ledger';
import { ledgerMessage, workspaceCommand } from '@/application/workspace';
import { ConfirmAction } from '@/components/ui/ConfirmAction';
import { useBeforeUnload } from '@/features/workspace/FormEditor';
import { useRead } from '@/features/workspace/useRead';
import { useRequest } from '@/features/workspace/useRequest';

function LogoPreview({ blob, label }: { blob?: Blob; label: string }) {
  const [preview, setPreview] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    // Keep the URL tied to exactly the Blob that owns it.
    let current = true;
    queueMicrotask(() => {
      if (current) setPreview({ blob, url });
    });
    return () => {
      current = false;
      URL.revokeObjectURL(url);
    };
  }, [blob]);
  return blob && preview?.blob === blob ? (
    <img
      src={preview.url}
      alt={label}
      className="h-24 w-full max-w-56 rounded-md border border-border bg-white p-2 object-contain"
    />
  ) : null;
}

export function BusinessLogo({
  workspace,
  data,
}: {
  workspace: LocalWorkspace;
  data: LedgerContext;
}) {
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [file, setFile] = useState<{
    blob: File;
    revision: number;
    generation: string;
  }>();
  const [choice, setChoice] = useState(0);
  const [notice, setNotice] = useState('');
  const [readAttempt, setReadAttempt] = useState(0);
  const request = useRequest();
  const { logoId, id: businessId } = data.business;
  const read = useCallback(async () => {
    void readAttempt;
    if (!logoId) return undefined;
    return (await workspace.ledger.logoOriginal({ businessId }, logoId)).blob;
  }, [businessId, logoId, readAttempt, workspace]);
  const { state } = useRead(read);
  const locked = Boolean(request.pending || request.retry);
  const stale =
    file &&
    (file.revision !== data.business.revision ||
      file.generation !== data.settings.generation);
  useBeforeUnload(Boolean(file) || locked);

  function saved(message: string) {
    setFile(undefined);
    setChoice((previous) => previous + 1);
    setNotice(message);
    headingRef.current?.focus();
  }

  return (
    <section className="sheet space-y-4" aria-labelledby={id + '-heading'}>
      <div>
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-lg font-semibold"
          id={id + '-heading'}
        >
          Business logo
        </h2>
        <p className="mt-1 leading-6 text-muted-foreground">
          Upload a PNG, JPEG or WebP up to 4 MiB, with up to 4096 pixels per
          edge and eight megapixels.
        </p>
      </div>
      {logoId ? (
        state.kind === 'ready' ? (
          <LogoPreview blob={state.value} label="Current business logo" />
        ) : state.kind === 'loading' ? (
          <p role="status">Loading logo…</p>
        ) : (
          <div className="space-y-2">
            <p role="alert" className="text-destructive">
              {ledgerMessage(state.error)}
            </p>
            <button
              className="button button-secondary"
              onClick={() => setReadAttempt((previous) => previous + 1)}
            >
              Retry loading logo
            </button>
          </div>
        )
      ) : (
        <p className="text-muted-foreground">No logo uploaded.</p>
      )}
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!file || locked || stale) return;
          setNotice('');
          const input = {
            ...workspaceCommand(data),
            expectedRevision: file.revision,
            blob: file.blob,
            sourceName: 'business-logo',
          };
          request.submit(async () => {
            await workspace.ledger.replaceLogo(input);
            return () => saved('Business logo saved.');
          });
        }}
      >
        <label htmlFor={id} className="field-label">
          Logo file
        </label>
        <input
          key={choice}
          id={id}
          className="control file:mr-2 file:font-medium"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={locked}
          onChange={(event) => {
            const blob = event.target.files?.[0];
            setFile(
              blob
                ? {
                    blob,
                    revision: data.business.revision,
                    generation: data.settings.generation,
                  }
                : undefined,
            );
            setNotice('');
            request.clearError();
          }}
        />
        {stale && (
          <p role="status" className="text-warning">
            The business profile changed. Choose the file again to review and
            save it against the latest profile.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className="button"
            disabled={!file || locked || stale}
          >
            {request.pending
              ? 'Saving…'
              : logoId
                ? 'Replace logo'
                : 'Upload logo'}
          </button>
          {logoId && (
            <ConfirmAction
              label="Remove logo"
              title="Remove the current logo?"
              disabled={locked || Boolean(file)}
              confirm={() => {
                setNotice('');
                const input = {
                  ...workspaceCommand(data),
                  expectedRevision: data.business.revision,
                };
                request.submit(async () => {
                  await workspace.ledger.removeLogo(input);
                  return () => saved('Current logo removed.');
                });
              }}
            >
              Previously saved documents keep their original logo.
            </ConfirmAction>
          )}
          {file && !locked && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => saved('')}
            >
              Clear selected file
            </button>
          )}
          {request.retry && (
            <button
              type="button"
              className="button button-secondary"
              onClick={request.retry}
            >
              Retry same request
            </button>
          )}
        </div>
      </form>
      {notice && (
        <p role="status" className="text-success">
          {notice}
        </p>
      )}
      {request.error && (
        <p role="alert" className="text-destructive">
          {request.error}
        </p>
      )}
    </section>
  );
}
