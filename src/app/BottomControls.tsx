import { useEffect, useSignal } from "@volynets/reflex-dom";
import type { AppModel } from "./model";
import { createFormatters } from "./formatting";
import { Icon } from "./Icon";

const SPEEDS = [1, 60, 600, 3600, 86400];

export function BottomControls({ model }: { model: AppModel }) {
  const t = (source: string) => model.i18n.translate()(source);
  const { degree, signedDegree, utcCalendar, utcClock, number } = createFormatters(model.i18n.locale);
  const { date, snapshot } = model.sky;
  const { scale, reverse, togglePlayback, goToNow, shiftDate, selectRate } = model.time;
  const { resetHumanView } = model.scene;
  const speedIndex = useSignal(0);
  useEffect(() => {
    if (scale() !== 0) speedIndex(Math.max(0, SPEEDS.indexOf(Math.abs(scale()))));
  });

  return (
    <footer class="bottom-controls">
      <div class="time-panel glass-panel">
        <div class="date-display">
          <div class="utc-date">
            {() => utcCalendar.format(date())}
            <span>UTC</span>
          </div>
          <time data-testid="simulation-time" dateTime={() => date().toISOString()}>
            {() => utcClock.format(date())}
          </time>
        </div>
        <div class="time-divider" />
        <div class="time-transport">
          <div class="transport-main">
            <button
              class="icon-button reverse-button"
              aria-label={() => t("Reverse time")}
              aria-pressed={() => String(scale() < 0)}
              onClick={() => reverse()}
            >
              <Icon name="reverse" size={17} />
            </button>
            <button
              class="play-button"
              aria-label={() => scale() === 0 ? t("Resume time") : t("Pause time")}
              onClick={() => togglePlayback()}
            >
              {() => <Icon name={scale() === 0 ? "play" : "pause"} size={19} />}
            </button>
            <span class="rate-label" data-testid="time-rate">
              {() => scale() === 0 ? t("Paused") : `${scale()}×`}
            </span>
            <button class="now-button" onClick={() => goToNow()}>
              {() => t("Now")} <span />
            </button>
          </div>
          <div class="speed-control">
            <input
              class="speed-slider"
              type="range"
              min="0"
              max={String(SPEEDS.length - 1)}
              step="1"
              value={speedIndex}
              aria-label={() => t("Time speed")}
              aria-valuetext={() => `${SPEEDS[speedIndex()]}×`}
              onInput={(event) => {
                const index = Number(event.currentTarget.value);
                speedIndex(index);
                selectRate(SPEEDS[index]!);
              }}
            />
            <div class="speed-limits" aria-hidden="true"><span>1×</span><span>86400×</span></div>
          </div>
        </div>
        <div class="day-buttons">
          <button aria-label={() => t("Previous day")} onClick={() => shiftDate(-1)}>{() => t("− day")}</button>
          <button aria-label={() => t("Next day")} onClick={() => shiftDate(1)}>{() => t("+ day")}</button>
        </div>
      </div>
      <div class="telemetry">
        <span>AZ <strong>{() => degree(snapshot()?.azimuth ?? 180)}</strong></span>
        <span>ALT <strong>{() => signedDegree(snapshot()?.altitude ?? 22)}</strong></span>
        <span>FOV <strong>{() => degree(snapshot()?.fov ?? 20)}</strong></span>
        <span class="sidereal">
          {() => t("SIDEREAL TIME")} <strong>{() => `${number(snapshot()?.siderealHours ?? 0, 2)} ${t("h")}`}</strong>
        </span>
        <button onClick={resetHumanView}>{() => t("Human field of view")}</button>
      </div>
    </footer>
  );
}
