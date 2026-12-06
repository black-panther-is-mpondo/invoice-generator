import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  CustomerView,
  DirectoryCursor,
  DirectoryPage,
  DirectoryQuery,
  ServiceView,
} from '@/application/ledger';
import { useRead } from '@/features/workspace/useRead';
import { InvoiceDialog } from './InvoiceDialog';
import { InvoiceReadError } from './InvoicePages';

export function InvoicePicker<T extends CustomerView | ServiceView>({
  kind,
  readPage,
  choose,
  describe,
  close,
  create,
}: {
  kind: 'customer' | 'service';
  readPage(query: DirectoryQuery): Promise<DirectoryPage<T>>;
  choose(item: T): void;
  describe?(item: T): string;
  close(): void;
  create: ReactNode;
}) {
  const [prefix, setPrefix] = useState('');
  const [cursors, setCursors] = useState<DirectoryCursor[]>([]);
  const [creating, setCreating] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const read = useCallback(() => {
    void attempt;
    return readPage({ prefix, after: cursors.at(-1) });
  }, [readPage, prefix, cursors, attempt]);
  const { state } = useRead(read);
  return (
    <InvoiceDialog
      title={creating ? `New ${kind}` : `Choose a ${kind}`}
      description={
        creating
          ? `Save a reusable ${kind} and return to the invoice.`
          : `Search active ${kind}s by the beginning of their name.`
      }
      close={close}
    >
      {creating ? (
        <div onSubmit={(event) => event.stopPropagation()}>{create}</div>
      ) : (
        <div className="space-y-3">
          <label>
            <span className="field-label">Search {kind}s</span>
            <input
              className="control"
              value={prefix}
              onChange={(event) => {
                setPrefix(event.target.value);
                setCursors([]);
              }}
              maxLength={65536}
            />
          </label>
          {state.kind === 'loading' && <p role="status">Searching…</p>}
          {state.kind === 'error' && (
            <InvoiceReadError
              error={state.error}
              retry={() => setAttempt(attempt + 1)}
            />
          )}
          {state.kind === 'ready' &&
            (state.value.items.length ? (
              <ul className="max-h-52 divide-y divide-border overflow-y-auto rounded-md border border-border">
                {state.value.items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left [overflow-wrap:anywhere] hover:bg-accent"
                      onClick={() => choose(item)}
                    >
                      <span className="font-medium">{item.name}</span>
                      {describe && (
                        <span className="block text-xs text-muted-foreground">
                          {describe(item)}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No matching {kind}s.</p>
            ))}
          <div className="flex flex-wrap gap-2">
            {cursors.length > 0 && (
              <button
                className="button button-secondary"
                type="button"
                onClick={() => setCursors(cursors.slice(0, -1))}
              >
                Previous
              </button>
            )}
            {state.kind === 'ready' && state.value.next && (
              <button
                className="button button-secondary"
                type="button"
                onClick={() => setCursors([...cursors, state.value.next!])}
              >
                Next
              </button>
            )}
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setCreating(true)}
            >
              Create {kind}
            </button>
          </div>
        </div>
      )}
    </InvoiceDialog>
  );
}
