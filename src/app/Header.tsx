import type { AppModel } from "./model";
import { Icon } from "./Icon";

export function Header({ model }: { model: AppModel }) {
  const { lightState } = model.sky;
  const { leftOpen, settingsOpen } = model.panels;
  const { toggleLeft, toggleSettings } = model.panels;

  return (
    <header class="topbar">
      <h1 id="page-title" class="brand">
        <span class="brand-symbol" aria-hidden="true">
          <Icon name="moon" size={24} />
          <span />
        </span>
        <a class="brand-word" href="/">
          stellune<span class="brand-subtitle">ИНТЕРАКТИВНЫЙ ПЛАНЕТАРИЙ</span>
        </a>
      </h1>
      <div class="topbar-actions">
        <span class="live-indicator">
          <i />
          <span>{lightState}</span>
        </span>
        <button
          class="icon-button mobile-objects"
          aria-label="Объекты неба"
          aria-expanded={() => String(leftOpen())}
          onClick={() => toggleLeft()}
        >
          <Icon name="star" />
        </button>
        <button
          class="icon-button settings-button"
          aria-label="Настройки наблюдения"
          aria-expanded={() => String(settingsOpen())}
          onClick={() => toggleSettings()}
        >
          <Icon name="settings" />
        </button>
      </div>
    </header>
  );
}
