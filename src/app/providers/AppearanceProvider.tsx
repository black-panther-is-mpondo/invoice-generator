import { useLayoutEffect, useState } from 'react';
import type { PropsWithChildren } from 'react';

import {
  readPreference,
  writePreference,
} from '@/shared/interface-preferences';
import { AppearanceContext, parseAppearance } from './appearance-context';
import type { Appearance } from './appearance-context';

export function AppearanceProvider({ children }: PropsWithChildren) {
  const [appearance, setAppearance] = useState(() =>
    parseAppearance(readPreference('appearance')),
  );

  useLayoutEffect(() => {
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      // Match the inline bootstrap in index.html, which runs before React mounts.
      document.documentElement.dataset.theme =
        appearance === 'system'
          ? scheme?.matches
            ? 'dark'
            : 'light'
          : appearance;
    };

    applyTheme();
    if (appearance === 'system') {
      scheme?.addEventListener('change', applyTheme);
      return () => scheme?.removeEventListener('change', applyTheme);
    }
  }, [appearance]);

  function updateAppearance(preference: Appearance) {
    setAppearance(preference);
    writePreference('appearance', preference);
  }

  return (
    <AppearanceContext value={{ appearance, setAppearance: updateAppearance }}>
      {children}
    </AppearanceContext>
  );
}
