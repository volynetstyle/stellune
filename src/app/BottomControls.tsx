import type { AppModel } from "./model";
import { degree, signedDegree, utcCalendar, utcClock } from "./formatting";
import { Icon } from "./Icon";

const SPEEDS = [1, 60, 600, 3600, 86400];

export function BottomControls({ model }: { model: AppModel }) {
  const { date, snapshot } = model.sky;
  const { scale, reverse, togglePlayback, goToNow, shiftDate, selectRate } = model.time;
  const { setFov } = model.scene;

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
              aria-label="Обратный ход времени"
              aria-pressed={() => String(scale() < 0)}
              onClick={() => reverse()}
            >
              <Icon name="reverse" size={17} />
            </button>
            <button
              class="play-button"
              aria-label={() => scale() === 0 ? "Продолжить время" : "Приостановить время"}
              onClick={() => togglePlayback()}
            >
              {() => <Icon name={scale() === 0 ? "play" : "pause"} size={19} />}
            </button>
            <span class="rate-label" data-testid="time-rate">
              {() => scale() === 0 ? "Пауза" : `${scale()}×`}
            </span>
            <button class="now-button" onClick={() => goToNow()}>
              Сейчас
              <span />
            </button>
          </div>
          <div class="speed-buttons">
            {SPEEDS.map((rate) => (
              <button
                class={() => Math.abs(scale()) === rate ? "is-active" : ""}
                aria-pressed={() => String(Math.abs(scale()) === rate)}
                onClick={() => selectRate(rate)}
              >{`${rate}×`}</button>
            ))}
          </div>
        </div>
        <div class="day-buttons">
          <button aria-label="На сутки назад" onClick={() => shiftDate(-1)}>− день</button>
          <button aria-label="На сутки вперёд" onClick={() => shiftDate(1)}>+ день</button>
        </div>
      </div>
      <div class="telemetry">
        <span>AZ <strong>{() => degree(snapshot()?.azimuth ?? 180)}</strong></span>
        <span>ALT <strong>{() => signedDegree(snapshot()?.altitude ?? 22)}</strong></span>
        <span>FOV <strong>{() => degree(snapshot()?.fov ?? 64)}</strong></span>
        <span class="sidereal">
          ЗВЁЗДНОЕ ВРЕМЯ
          <strong>{() => `${(snapshot()?.siderealHours ?? 0).toFixed(2)} ч`}</strong>
        </span>
        <button onClick={() => setFov(64)}>Общий вид</button>
      </div>
    </footer>
  );
}
