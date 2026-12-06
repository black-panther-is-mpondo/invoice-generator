import { createContext, use } from 'react';

export const appearanceOptions = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
] as const;

export type Appearance = (typeof appearanceOptions)[number]['value'];

export function parseAppearance(value: unknown): Appearance {
  return (
    appearanceOptions.find((option) => option.value === value)?.value ??
    'system'
  );
}

export const AppearanceContext = createContext<{
  appearance: Appearance;
  setAppearance: (appearance: Appearance) => void;
  disabled: boolean;
  error: string;
  retry?: () => void;
} | null>(null);

export function useAppearance() {
  const context = use(AppearanceContext);
  if (!context) throw new Error('AppearanceProvider is missing.');
  return context;
}
