import { Show, useRef } from "@volynets/reflex-dom";
import type { AppModel } from "./model";
import { LAYERS, LOCATIONS } from "./model";
import { Icon } from "./Icon";

export function SettingsPanel({ model }: { model: AppModel }) {
  const customCoordinates = useRef<HTMLDetailsElement | null>(null);
  const { settingsOpen, setSettingsOpen } = model.panels;
  const {
    current: observer,
    latitude,
    longitude,
    elevation,
    validation,
    change,
    applyCustom,
    setLatitude,
    setLongitude,
    setElevation,
  } = model.observer;
  const { dateDraft, changeDate } = model.time;
  const {
    layers,
    optics,
    exposure,
    limitingMagnitude,
    changeLayer,
    setOptics,
    setExposure,
    setLimitingMagnitude,
  } = model.settings;

  return (
    <aside
      class={() =>
        `settings-panel glass-panel ${settingsOpen() ? "is-open" : "is-closed"}`
      }
      aria-label="Настройки наблюдения"
    >
      <div class="panel-heading">
        <span class="panel-eyebrow">НАБЛЮДЕНИЕ</span>
        <button
          class="icon-button close-panel"
          aria-label="Закрыть настройки"
          onClick={() => setSettingsOpen(false)}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
      <section class="settings-section">
        <h2>Точка на Земле</h2>
        <label class="field-label" htmlFor="observer-place">
          Место наблюдения
        </label>
        <select
          id="observer-place"
          value={() =>
            LOCATIONS.some((location) => location.name === observer().name)
              ? observer().name
              : "custom"
          }
          onChange={(event) => {
            const location = LOCATIONS.find(
              (item) => item.name === event.currentTarget.value,
            );
            if (location) change(location);
            else if (customCoordinates.current)
              customCoordinates.current.open = true;
          }}
        >
          {LOCATIONS.map((location) => (
            <option value={location.name}>{location.name}</option>
          ))}
          <option value="custom">Свои координаты</option>
        </select>
        <details ref={customCoordinates} class="custom-coordinates">
          <summary>
            Свои координаты
            <Icon name="chevron" size={13} />
          </summary>
          <div class="coordinate-inputs">
            <label>
              Широта, °
              <input
                type="number"
                min="-90"
                max="90"
                step="0.0001"
                value={latitude}
                onInput={(event) => setLatitude(event.currentTarget.value)}
              />
            </label>
            <label>
              Долгота, °
              <input
                type="number"
                min="-180"
                max="180"
                step="0.0001"
                value={longitude}
                onInput={(event) => setLongitude(event.currentTarget.value)}
              />
            </label>
            <label class="elevation-field">
              Высота, м
              <input
                type="number"
                min="-500"
                max="10000"
                step="1"
                value={elevation}
                onInput={(event) => setElevation(event.currentTarget.value)}
              />
            </label>
          </div>
          <button
            class="secondary-button apply-coordinates"
            onClick={() => applyCustom()}
          >
            Применить координаты
          </button>
        </details>
        <label class="field-label date-label" htmlFor="date-utc">
          Дата и время UTC
        </label>
        <input
          id="date-utc"
          type="datetime-local"
          step="1"
          min="1900-01-01T00:00:00"
          max="2100-12-31T23:59:59"
          value={dateDraft}
          onChange={(event) =>
            changeDate(new Date(`${event.currentTarget.value}Z`))
          }
        />
        <Show when={validation}>
          <p class="validation-message" role="alert">
            {validation}
          </p>
        </Show>
      </section>
      <section class="settings-section layers-section">
        <h2>Слои неба</h2>
        {LAYERS.map((layer) => (
          <label class="toggle-row">
            <span>
              {layer.name}
              <small>{layer.hint}</small>
            </span>
            <input
              type="checkbox"
              checked={() => layers()[layer.key]}
              onChange={(event) =>
                changeLayer(layer.key, event.currentTarget.checked)
              }
            />
            <span class="toggle-track" aria-hidden="true" />
          </label>
        ))}
      </section>
      <section class="settings-section optics-section">
        <h2>Оптика наблюдателя</h2>
        <div class="optics-modes">
          {(
            [
              { mode: "eye", label: "Глаз", icon: "eye" },
              { mode: "camera", label: "Камера", icon: "camera" },
              { mode: "telescope", label: "Телескоп", icon: "telescope" },
            ] as const
          ).map((item) => (
            <button
              class={() => (optics() === item.mode ? "is-active" : "")}
              aria-pressed={() => String(optics() === item.mode)}
              onClick={() => setOptics(item.mode)}
            >
              <Icon name={item.icon} size={18} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        <label class="range-label" htmlFor="exposure">
          Экспозиция
          <strong>
            {() => `${exposure() > 0 ? "+" : ""}${exposure().toFixed(1)} EV`}
          </strong>
        </label>
        <input
          id="exposure"
          type="range"
          min="-4"
          max="4"
          step="0.1"
          value={exposure}
          onInput={(event) => setExposure(Number(event.currentTarget.value))}
        />
        <label class="range-label" htmlFor="magnitude-limit">
          Предел звёздного блеска
          <strong>{() => `${limitingMagnitude().toFixed(1)} mag`}</strong>
        </label>
        <input
          id="magnitude-limit"
          type="range"
          min="1"
          max="6.5"
          step="0.1"
          value={limitingMagnitude}
          onInput={(event) =>
            setLimitingMagnitude(Number(event.currentTarget.value))
          }
        />
        <p class="optics-note">
          {() =>
            optics() === "eye"
              ? "Мягкое свечение и адаптация ночного зрения"
              : optics() === "camera"
                ? "Дифракционные лучи и отклик камеры"
                : "Узкая функция рассеяния телескопа"
          }
        </p>
      </section>
      <div class="model-caption">
        <span>МОДЕЛЬ НАБЛЮДЕНИЯ</span>Положение → свет → атмосфера → оптика
      </div>
    </aside>
  );
}
