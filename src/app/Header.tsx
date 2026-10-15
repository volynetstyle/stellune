import './Header.css';
import { useAppStore } from './store/index.ts';
import { Icon } from './Icon.tsx';
import { LOCALES, localeName } from '../data/localization/locale.ts';
import { chooseBrowserLocale } from './i18n/browser.ts';

export function Header() {
  const model = useAppStore();
  const t = (source: string) => model.preferences.translate(source);
  const lightState = () => model.sky.lightState;
  const leftOpen = () => model.panels.leftOpen;
  const settingsOpen = () => model.panels.settingsOpen;
  const { toggleLeft, toggleSettings } = model.panels;

  return (
    <header class="topbar">
      <h1 id="page-title" class="brand">
        <span class="brand-symbol" aria-hidden="true">
          <Icon name="moon" size={24} />
          <span />
        </span>
        <a class="brand-word" href="/">
          stellune<span class="brand-subtitle">{() => t('INTERACTIVE PLANETARIUM')}</span>
        </a>
      </h1>
      <div class="topbar-actions">
        <label class="language-picker">
          <span class="visually-hidden">{() => t('Choose interface language')}</span>
          <select
            id="interface-language"
            aria-label={() => t('Language')}
            value={() => model.preferences.preference}
            onChange={(event) => chooseBrowserLocale(model, event.currentTarget.value)}
          >
            <option value="auto">{() => t('Automatic')}</option>
            {LOCALES.map((locale) => (
              <option value={locale} lang={locale}>
                {localeName(locale)}
              </option>
            ))}
          </select>
        </label>
        <span class="live-indicator">
          <i />
          <span>{lightState}</span>
        </span>
        <button
          class={() => `icon-button mobile-objects ${leftOpen() ? 'is-open' : 'is-closed'}`}
          aria-label={() => t('Sky objects')}
          aria-expanded={() => String(leftOpen())}
          onClick={() => toggleLeft()}
        >
          <Icon name="chevron" />
        </button>
        <button
          class="icon-button settings-button"
          aria-label={() => t('Observation settings')}
          aria-expanded={() => String(settingsOpen())}
          onClick={() => toggleSettings()}
        >
          <Icon name="settings" />
        </button>
      </div>
    </header>
  );
}
