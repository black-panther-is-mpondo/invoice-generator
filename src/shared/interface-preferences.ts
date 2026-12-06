const preferenceKeys = {
  appearance: 'invoice-generator.appearance',
  sidebar: 'invoice-generator.sidebar',
} as const;

type Preference = keyof typeof preferenceKeys;

export function readPreference(preference: Preference) {
  try {
    return window.localStorage.getItem(preferenceKeys[preference]);
  } catch {
    return null;
  }
}

export function writePreference(preference: Preference, value: string) {
  try {
    window.localStorage.setItem(preferenceKeys[preference], value);
  } catch {
    // The preference remains usable in the current session.
  }
}
