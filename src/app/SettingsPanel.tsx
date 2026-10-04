import { Show, useRef } from "@volynets/reflex-dom";
import type { AppModel } from "./model";
import { LAYERS, LOCATIONS } from "./model";
import { Icon } from "./Icon";
import { createFormatters } from "./formatting";
import { WeatherPanel } from "./WeatherPanel";

export function SettingsPanel({ model }: { model: AppModel }) {
  const t = (source: string) => model.i18n.translate()(source);
  const { number } = createFormatters(model.i18n.locale);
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
      aria-label={() => t("Observation settings")}
    >
      <div class="panel-heading">
        <span class="panel-eyebrow">{() => t("OBSERVATION")}</span>
        <button
          class="icon-button close-panel"
          aria-label={() => t("Close settings")}
          onClick={() => setSettingsOpen(false)}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
      <section class="settings-section">
        <h2>{() => t("A place on Earth")}</h2>
        <label class="field-label" htmlFor="observer-place">
          {() => t("Observing location")} </label>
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
            <option value={location.name}>{() => t(location.name)}</option>
          ))}
          <option value="custom">{() => t("Custom coordinates")}</option>
        </select>
        <details ref={customCoordinates} class="custom-coordinates">
          <summary>
            {() => t("Custom coordinates")} <Icon name="chevron" size={13} />
          </summary>
          <div class="coordinate-inputs">
            <label>
              {() => t("Latitude, °")} <input
                type="number"
                min="-90"
                max="90"
                step="0.0001"
                value={latitude}
                onInput={(event) => setLatitude(event.currentTarget.value)}
              />
            </label>
            <label>
              {() => t("Longitude, °")} <input
                type="number"
                min="-180"
                max="180"
                step="0.0001"
                value={longitude}
                onInput={(event) => setLongitude(event.currentTarget.value)}
              />
            </label>
            <label class="elevation-field">
              {() => t("Elevation, m")} <input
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
            {() => t("Apply coordinates")} </button>
        </details>
        <label class="field-label date-label" htmlFor="date-utc">
          {() => t("Date and time UTC")} </label>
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
      <WeatherPanel model={model} />
      <section class="settings-section layers-section">
        <h2>{() => t("Sky layers")}</h2>
        {LAYERS.map((layer) => (
          <label class="toggle-row">
            <span>
              {() => t(layer.name)}
              <small>{() => t(layer.hint)}</small>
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
        <h2>{() => t("Sky projection")}</h2>
        <label class="field-label" htmlFor="sky-projection">{() => t("View mode")}</label>
        <select id="sky-projection" value={model.settings.projection}
          onChange={(event) => model.settings.setProjection(event.currentTarget.value as "human-wide" | "true-scale" | "survey")}>
          <option value="human-wide">Human Wide</option>
          <option value="true-scale">True Scale 1×</option>
          <option value="survey">Survey / Fisheye</option>
        </select>
        <p class="optics-note">{() => t(model.settings.projection() === "human-wide"
          ? "True scale at the centre, compressed peripheral sky"
          : model.settings.projection() === "true-scale" ? "Physical angular scale across the display" : "A 200° overview of the sky")}</p>
        <Show when={() => !!model.sky.snapshot()?.zoomed}>
          <p class="optics-note">{() => t("Magnified view. Choose a mode to restore its projection.")}</p>
        </Show>
        <details class="display-calibration">
          <summary>{() => t("Calibrate display")}</summary>
          <p class="optics-note">{() => t("Match this rectangle to an 85.60 × 53.98 mm card, then enter your eye distance.")}</p>
          <div class="calibration-card" style={() => `width:${85.6*model.settings.displayCalibration().pixelsPerMm}px;height:${53.98*model.settings.displayCalibration().pixelsPerMm}px`} aria-hidden="true">
            <span>85.60 × 53.98 mm</span>
          </div>
          <label class="field-label" htmlFor="calibration-card-width">{() => t("Card width")}</label>
          <input id="calibration-card-width" type="range" min="100" max="700" step="0.5"
            value={() => 85.6*model.settings.displayCalibration().pixelsPerMm}
            onInput={(event) => model.settings.setDisplayCalibration({ ...model.settings.displayCalibration(),
              pixelsPerMm:Number(event.currentTarget.value)/85.6,calibrated:false })}/>
          <label class="field-label" htmlFor="eye-distance">{() => t("Eye distance, mm")}</label>
          <input id="eye-distance" type="number" min="50" max="5000" step="10"
            value={() => model.settings.displayCalibration().eyeDistanceMm}
            onChange={(event) => model.settings.setDisplayCalibration({ ...model.settings.displayCalibration(),
              eyeDistanceMm:Number(event.currentTarget.value),calibrated:false })}/>
          <button class="secondary-button" onClick={() => model.settings.setDisplayCalibration({ ...model.settings.displayCalibration(),calibrated:true })}>
            {() => t("Use this calibration")}
          </button>
          <p class="optics-note">{() => t(model.settings.displayCalibration().calibrated
            ? "Calibration saved on this device. Recalibrate after browser zoom or changing screens."
            : "Estimated display geometry. Calibrate for physical 1:1 scale.")}</p>
        </details>
        <Show when={() => !model.settings.displayCalibration().calibrated}>
          <p class="optics-note">{() => t("Estimated display geometry. Calibrate for physical 1:1 scale.")}</p>
        </Show>
      </section>
      <section class="settings-section optics-section">
        <details class="custom-coordinates">
          <summary>{() => t("Display brightness calibration")}</summary>
          <p class="optics-note">{() => t("Enter measured or manufacturer values in cd/m². Output uses sRGB.")}</p>
          {([
            { key: "peakLuminance", label: "Peak luminance", min: 40, max: 10000, step: 10 },
            { key: "blackLuminance", label: "Black luminance", min: 0, max: 100, step: 0.01 },
            { key: "ambientLuminance", label: "Reflected ambient luminance", min: 0, max: 1000, step: 0.01 },
          ] as const).map(field => <label class="field-label">
            {() => t(field.label)}
            <input type="number" min={String(field.min)} max={String(field.max)} step={String(field.step)}
              value={() => model.settings.displayProfile()[field.key]}
              onChange={event => model.settings.setDisplayProfile({ ...model.settings.displayProfile(),
                [field.key]: Number(event.currentTarget.value), calibrated: true })} />
          </label>)}
          <label class="toggle-row"><span>{() => t("Compensate limited display glare")}</span>
            <input type="checkbox" checked={() => model.settings.displayProfile().glareCompensation}
              onChange={event => model.settings.setDisplayProfile({ ...model.settings.displayProfile(), glareCompensation: event.currentTarget.checked })} />
          </label>
          <p class="optics-note">{() => t(model.settings.displayProfile().calibrated ? "Using your display values" : "Using an estimated 200 cd/m² display")}</p>
        </details>
        <h2>{() => t("Observer optics")}</h2>
        <div class="optics-modes">
          {(
            [
              { mode: "eye", label: "Eye", icon: "eye" },
              { mode: "camera", label: "Camera", icon: "camera" },
              { mode: "telescope", label: "Telescope", icon: "telescope" },
            ] as const
          ).map((item) => (
            <button
              class={() => (optics() === item.mode ? "is-active" : "")}
              aria-pressed={() => String(optics() === item.mode)}
              onClick={() => setOptics(item.mode)}
            >
              <Icon name={item.icon} size={18} />
              <span>{() => t(item.label)}</span>
            </button>
          ))}
        </div>
        <label class="range-label" htmlFor="exposure">
          {() => t("Exposure")} <strong>
            {() => `${exposure() > 0 ? "+" : ""}${number(exposure())} EV`}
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
          {() => t("Limiting magnitude")} <strong>{() => `${number(limitingMagnitude())} mag`}</strong>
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
              ? t("True angular sizes and night vision adaptation")
              : optics() === "camera"
                ? t("Diffraction spikes and camera response")
                : t("Narrow telescope point spread function")
          }
        </p>
      </section>
      <div class="model-caption">
        <span>{() => t("OBSERVATION MODEL")}</span>{() => t("Position → light → atmosphere → optics")} </div>
    </aside>
  );
}
