import * as Dialog from '@radix-ui/react-dialog';
import { useRef } from 'react';
import type { ReactNode } from 'react';

export function ConfirmAction({
  label,
  title,
  children,
  confirm,
  disabled,
}: {
  label: string;
  title: string;
  children: ReactNode;
  confirm(): void;
  disabled?: boolean;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const reviewedRef = useRef(confirm);
  return (
    <Dialog.Root
      onOpenChange={(open) => {
        if (open) reviewedRef.current = confirm;
      }}
    >
      <Dialog.Trigger className="button button-secondary" disabled={disabled}>
        {label}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-30 bg-overlay" />
        <Dialog.Content
          className="fixed top-1/2 left-1/2 z-40 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-card p-5 shadow-lg sm:p-6"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancelRef.current?.focus();
          }}
        >
          <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm leading-6 text-muted-foreground">
            {children}
          </Dialog.Description>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Dialog.Close className="button button-secondary" ref={cancelRef}>
              Cancel
            </Dialog.Close>
            <Dialog.Close
              className="button"
              onClick={() => reviewedRef.current()}
            >
              {label}
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
