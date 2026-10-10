import { createStore } from '@volynets/reflex-store';
import { translate, objectName, type Locale } from '../i18n/locale';
import type { PreferencesCommands } from './commands';
export function createPreferencesStore(
  initialLocale: Locale = 'en',
  commands: Partial<PreferencesCommands> = {},
) {
  const store = createStore(
    {
      locale: initialLocale,
      preference: 'auto' as Locale | 'auto',

      get translate() {
        const locale = this.locale;
        return (source: string, values?: Record<string, string | number>) =>
          translate(locale, source, values);
      },
      get objectName() {
        const locale = this.locale;
        return (name: string) => objectName(locale, name);
      },
      setPreference(value: Locale | 'auto') {
        this.preference = value;
      },
      setLocale(value: Locale) {
        this.locale = value;
        commands.setLocale?.(value);
      },
    },
    { name: 'Stellune.preferences' },
  );
  return store;
}
export type PreferencesStore = ReturnType<typeof createPreferencesStore>;
