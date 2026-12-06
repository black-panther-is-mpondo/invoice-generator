import * as Dialog from '@radix-ui/react-dialog';
import { Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

import { IconButton } from '@/components/ui/IconButton';
import { PrimaryNavigation } from './PrimaryNavigation';
import type { SectionPath } from './PrimaryNavigation';

// Keep this query aligned with Tailwind's md breakpoint used by the shell.
const desktopQuery = '(min-width: 48rem)';

export function NavigationDrawer({
  currentPath,
  desktopToggleRef,
}: {
  currentPath: SectionPath | undefined;
  desktopToggleRef: RefObject<HTMLButtonElement | null>;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;

    const desktop = window.matchMedia?.(desktopQuery);
    const dismiss = () => setOpen(false);
    const dismissOnDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) dismiss();
    };

    desktop?.addEventListener('change', dismissOnDesktop);
    window.addEventListener('popstate', dismiss);
    return () => {
      desktop?.removeEventListener('change', dismissOnDesktop);
      window.removeEventListener('popstate', dismiss);
    };
  }, [open]);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <IconButton aria-label="Open navigation" className="md:hidden">
          <Menu aria-hidden="true" />
        </IconButton>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-30 bg-overlay" />
        <Dialog.Content
          className="fixed inset-y-0 left-0 z-40 w-72 max-w-[calc(100%-2rem)] overflow-y-auto overscroll-contain border-r border-sidebar-border bg-sidebar text-sidebar-foreground shadow-lg"
          aria-modal="true"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            if (window.matchMedia?.(desktopQuery).matches) {
              event.preventDefault();
              desktopToggleRef.current?.focus();
            }
          }}
        >
          <div className="flex h-14 items-center justify-between gap-2 border-b border-sidebar-border px-4">
            <Dialog.Title className="text-sm font-semibold">
              Invoice Generator
            </Dialog.Title>
            <Dialog.Close asChild>
              <IconButton aria-label="Close navigation">
                <X aria-hidden="true" />
              </IconButton>
            </Dialog.Close>
          </div>
          <PrimaryNavigation
            currentPath={currentPath}
            onNavigate={() => setOpen(false)}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
