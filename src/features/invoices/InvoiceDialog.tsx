import * as Dialog from '@radix-ui/react-dialog';
import { useRef } from 'react';
import type { ReactNode, RefObject } from 'react';

export function InvoiceDialog({
  title,
  description,
  close,
  children,
  wide,
  safeLabel = 'Close',
  busy,
  returnFocusRef,
}: {
  title: string;
  description: string;
  close(): void;
  children: ReactNode;
  wide?: boolean;
  safeLabel?: string;
  busy?: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const safeRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-30 bg-overlay" />
        <Dialog.Content
          className={`fixed top-1/2 left-1/2 z-40 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-card p-4 shadow-lg sm:p-6 ${wide ? 'max-w-2xl' : 'max-w-md'}`}
          onOpenAutoFocus={(event) => {
            triggerRef.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
            event.preventDefault();
            safeRef.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = returnFocusRef?.current ?? triggerRef.current;
            if (target?.isConnected) target.focus();
          }}
        >
          <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
          <Dialog.Description className="mt-1 mb-4 text-sm text-muted-foreground">
            {description}
          </Dialog.Description>
          {children}
          <div className="mt-4">
            <Dialog.Close
              ref={safeRef}
              className="button button-secondary"
              disabled={busy}
            >
              {safeLabel}
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
