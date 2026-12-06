import { ChevronDown, Monitor, Moon, Sun } from 'lucide-react';
import { useId } from 'react';

import {
  appearanceOptions,
  parseAppearance,
  useAppearance,
} from '@/app/providers/appearance-context';

const appearanceIcons = { light: Sun, dark: Moon, system: Monitor };

export function AppearanceSelect({
  showLabel = false,
}: {
  showLabel?: boolean;
}) {
  const id = useId();
  const { appearance, setAppearance, disabled } = useAppearance();
  const Icon = appearanceIcons[appearance];

  return (
    <div>
      <label
        className={showLabel ? 'mb-2 block text-sm font-medium' : 'sr-only'}
        htmlFor={id}
      >
        Appearance
      </label>
      <div className="relative w-fit text-card-foreground">
        <Icon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <select
          id={id}
          className="h-10 w-32 cursor-pointer appearance-none rounded-md border border-input bg-card pr-7 pl-9 text-sm font-medium hover:bg-accent"
          value={appearance}
          disabled={disabled}
          onChange={(event) =>
            setAppearance(parseAppearance(event.target.value))
          }
        >
          {appearanceOptions.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-muted-foreground"
        />
      </div>
    </div>
  );
}
