import { Show } from "@volynets/reflex-dom";
import type { AppModel } from "./model";
import { createFormatters } from "./formatting";
import type { WeatherStatus } from "../weather/model";

const STATUS_TEXT: Record<WeatherStatus, string> = {
  loading: "Loading local weather…",
  ready: "Weather for the selected time",
  cached: "Saved weather · connection unavailable",
  unavailable: "Weather unavailable · standard atmosphere",
  "outside-range": "No forecast for this date · standard atmosphere",
  disabled: "Standard atmosphere",
};

export function WeatherPanel({ model }: { model: AppModel }) {
  const t = (source: string) => model.i18n.translate()(source);
  const { number, percent, utcCalendar, shortUtc } = createFormatters(model.i18n.locale);
  const sample = () => model.weather.state().sample;
  const optional = (value: number | null | undefined, unit: string, digits = 1) =>
    value == null ? "—" : `${number(value, digits)} ${unit}`;
  return (
    <section class="settings-section weather-section" data-weather-status={() => model.weather.state().status}>
      <h2>{() => t("Local weather")}</h2>
      <label class="toggle-row">
        <span>{() => t("Use local weather")}<small>{() => t("Atmosphere for this place and time")}</small></span>
        <input type="checkbox" checked={model.weather.enabled}
          onChange={event => model.weather.setEnabled(event.currentTarget.checked)} />
      </label>
      <p class="optics-note" role="status">{() => t(STATUS_TEXT[model.weather.state().status])}</p>
      <Show when={() => sample() !== null}>
        <div class="weather-summary">
          <span data-testid="weather-temperature">{() => optional(sample()?.temperatureC, "°C")}</span>
          <span>{() => `${t("Cloud cover")}: ${percent(sample()?.cloudCover ?? 0)}`}</span>
        </div>
        <details class="weather-details">
          <summary>{() => t("Weather details")}</summary>
          <dl class="weather-readings">
            <dt>{() => t("Humidity")}</dt><dd>{() => percent(sample()?.humidity ?? 0)}</dd>
            <dt>{() => t("Surface pressure")}</dt><dd>{() => optional(sample() ? sample()!.pressurePa / 100 : null, t("hPa"), 0)}</dd>
            <dt>{() => t("Visibility")}</dt><dd>{() => optional(sample()?.visibilityM == null ? null : sample()!.visibilityM! / 1000, t("km"))}</dd>
            <dt>{() => t("Dew point")}</dt><dd>{() => optional(sample()?.dewPointC, "°C")}</dd>
            <dt>{() => t("Low / mid / high clouds")}</dt><dd>{() => [sample()?.cloudLow, sample()?.cloudMid, sample()?.cloudHigh]
              .map(value => value == null ? "—" : percent(value)).join(" / ")}</dd>
            <dt>{() => t("Precipitation")}</dt><dd>{() => optional(sample()?.precipitationMm, t("mm/h"))}</dd>
            <dt>{() => t("Wind")}</dt><dd>{() => `${optional(sample()?.windSpeedMs, t("m/s"))} · ${optional(sample()?.windDirectionDegrees, "°", 0)}`}</dd>
            <dt>{() => t("Aerosol optical depth")}</dt><dd>{() => optional(sample()?.composition?.aod550, "", 3)}</dd>
          </dl>
          <p class="optics-note">{() => sample() ? `${utcCalendar.format(new Date(sample()!.time))}, ${shortUtc.format(new Date(sample()!.time))} UTC` : ""}</p>
          <p class="optics-note">{() => t("Updated")}: {() => model.weather.state().fetchedAt
            ? `${utcCalendar.format(new Date(model.weather.state().fetchedAt!))}, ${shortUtc.format(new Date(model.weather.state().fetchedAt!))} UTC` : "—"}</p>
          <p class="optics-note">{() => t("Cloud shapes are simulated from coverage and wind; they are not observed cloud positions.")}</p>
        </details>
      </Show>
      <div class="weather-source">
        <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>
        <a href="https://atmosphere.copernicus.eu/" target="_blank" rel="noopener noreferrer">CAMS</a>
        <button class="secondary-button" disabled={() => !model.weather.enabled() || model.weather.state().status === "loading"}
          onClick={model.weather.refresh}>{() => t("Refresh weather")}</button>
      </div>
      <p class="optics-note">{() => t("Modelled weather for the selected coordinates. Optical haze is estimated.")}</p>
    </section>
  );
}
