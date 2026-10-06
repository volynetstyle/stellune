import './BottomControls.css';
import type { AppModel } from './model';
import { createFormatters } from './formatting';
import { Icon } from './Icon';

const SPEEDS = [1, 60, 600, 3600, 86400];

export function BottomControls({ model }: { model: AppModel }) {
  const t = (source: string) => model.i18n.translate()(source);
  const { utcCalendar, utcClock, degree, fieldOfView, signedDegree, number } = createFormatters(
    model.i18n.locale,
  );
  const { date, snapshot } = model.sky;
  const { scale, reverse, togglePlayback, goToNow, shiftDate, selectRate, changeDate, setRate } =
    model.time;
  const {
    oneHandMode,
    toggleOneHandMode,
    footerVisible,
    footerExpanded,
    toggleFooterVisibility,
    toggleFooterExpanded,
  } = model.panels;
  const { setFov } = model.scene;
  let scrubBase: Date | null = null;
  let resumeScale: number | null = null;
  let radialPointerId: number | null = null;
  let radialAngle: number | null = null;
  let radialDate: Date | null = null;
  let radialScaleReadout: HTMLSpanElement | null = null;

  const minuteOfDay = () => date().getUTCHours() * 60 + date().getUTCMinutes();
  const beginScrub = () => {
    scrubBase = new Date(date());
    resumeScale = scale() === 0 ? null : scale();
    if (resumeScale !== null) setRate(0);
  };
  const updateScrub = (minute: number) => {
    const base = scrubBase ?? date();
    changeDate(
      new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), 0, minute)),
    );
  };
  const endScrub = () => {
    if (resumeScale !== null) setRate(resumeScale);
    resumeScale = null;
    scrubBase = null;
  };
  const nudgeTime = (minutes: number) => changeDate(new Date(date().getTime() + minutes * 60_000));
  const radialPoint = () => {
    const angle = (minuteOfDay() / 1440) * Math.PI * 2 - Math.PI / 2;
    return { x: 160 + Math.cos(angle) * 132, y: 160 + Math.sin(angle) * 132 };
  };
  const radialPosition = (surface: SVGSVGElement, clientX: number, clientY: number) => {
    const rect = surface.getBoundingClientRect();
    const x = clientX - rect.left - rect.width / 2;
    const y = clientY - rect.top - rect.height / 2;
    const radius = Math.hypot(x, y) / (Math.min(rect.width, rect.height) / 2);
    return { angle: Math.atan2(y, x), radius };
  };
  const radialBand = (radius: number) =>
    radius < 0.53
      ? { name: 'fine', secondsPerDegree: 5 }
      : radius < 0.79
        ? { name: 'medium', secondsPerDegree: 300 }
        : { name: 'coarse', secondsPerDegree: 18000 };
  const radialScaleText = (name: string) =>
    name === 'fine'
      ? `${t('Fine')} · 5 s/°`
      : name === 'medium'
        ? `${t('Medium')} · 5 min/°`
        : `${t('Coarse')} · 5 h/°`;
  const setRadialScaleReadout = (name: string) => {
    if (radialScaleReadout) radialScaleReadout.textContent = radialScaleText(name);
  };
  const adjustFromKey = (event: KeyboardEvent) => {
    const minutes =
      event.key === 'ArrowRight' || event.key === 'ArrowUp'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowDown'
          ? -1
          : event.key === 'PageUp'
            ? 60
            : event.key === 'PageDown'
              ? -60
              : 0;
    if (minutes === 0) return;
    event.preventDefault();
    setRate(0);
    nudgeTime(minutes);
  };

  return (
    <footer
      class={() => `bottom-controls ${footerVisible() ? 'is-visible' : 'is-hidden'}`}
      aria-label={() => t('Time controls')}
    >
      <button
        class="footer-visibility-toggle"
        aria-label={() => t(footerVisible() ? 'Hide time controls' : 'Show time controls')}
        aria-controls="time-controls-content"
        aria-expanded={() => String(footerVisible())}
        onClick={() => toggleFooterVisibility()}
      >
        <span class="visually-hidden">
          {() => t(footerVisible() ? 'Hide time controls' : 'Show time controls')}
        </span>
        <Icon name="chevron" size={15} />
      </button>
      <div class="time-panel glass-panel" id="time-controls-content">
        <div class="date-display">
          <div class="utc-date">
            {() => utcCalendar.format(date())}
            <span>UTC</span>
          </div>
          <time data-testid="simulation-time" dateTime={() => date().toISOString()}>
            {() => utcClock.format(date())}
          </time>
        </div>

        <div class="transport-main">
          <button
            class="icon-button reverse-button"
            aria-label={() => t('Reverse time')}
            aria-pressed={() => String(scale() < 0)}
            onClick={() => reverse()}
          >
            <Icon name="reverse" size={19} />
          </button>
          <button
            class="play-button"
            aria-label={() => (scale() === 0 ? t('Resume time') : t('Pause time'))}
            onClick={() => togglePlayback()}
          >
            {() => <Icon name={scale() === 0 ? 'play' : 'pause'} size={21} />}
          </button>
          <span class="rate-label" data-testid="time-rate">
            {() => (scale() === 0 ? t('Paused') : `${Math.abs(scale())}×`)}
          </span>
        </div>

        <div class="panel-utilities">
          <button class="now-button" onClick={() => goToNow()}>
            {() => t('Now')} <span />
          </button>
          <button
            class="icon-button footer-expand-toggle"
            aria-label={() =>
              t(footerExpanded() ? 'Use compact time controls' : 'Expand time controls')
            }
            aria-controls="time-controls-content"
            aria-expanded={() => String(footerExpanded())}
            onClick={() => toggleFooterExpanded()}
          >
            <Icon name="chevron" size={15} />
          </button>
          <button
            class={() => `thumb-toggle ${oneHandMode() ? 'is-active' : ''}`}
            aria-label={() =>
              t(oneHandMode() ? 'Use standard time controls' : 'Move controls to thumb zone')
            }
            aria-pressed={() => String(oneHandMode())}
            onClick={() => toggleOneHandMode()}
          >
            <span aria-hidden="true">↘</span>
            {() => t(oneHandMode() ? 'Standard' : 'One hand')}
          </button>
        </div>

        <label class="time-scrubber">
          <span class="visually-hidden">{() => t('Scrub through the UTC day')}</span>
          <input
            class="time-range"
            type="range"
            min="0"
            max="1439"
            step="1"
            aria-label={() => t('Set simulation time within this UTC day')}
            value={minuteOfDay}
            onPointerDown={() => beginScrub()}
            onInput={(event) => updateScrub(event.currentTarget.valueAsNumber)}
            onPointerUp={() => endScrub()}
            onPointerCancel={() => endScrub()}
          />
          <span class="scrubber-ticks" aria-hidden="true">
            <span>00:00</span>
            <span>06:00</span>
            <span>12:00</span>
            <span>18:00</span>
            <span>24:00</span>
          </span>
        </label>

        <div class="time-adjustments">
          <div class="day-buttons">
            <button aria-label={() => t('Previous day')} onClick={() => shiftDate(-1)}>
              <span aria-hidden="true">−</span> 1 {() => t('day')}
            </button>
            <button aria-label={() => t('Next day')} onClick={() => shiftDate(1)}>
              1 {() => t('day')} <span aria-hidden="true">+</span>
            </button>
          </div>
          <div class="nudge-buttons" role="group" aria-label={() => t('Fine time adjustments')}>
            <button aria-label={() => t('Back one hour')} onClick={() => nudgeTime(-60)}>
              −1 h
            </button>
            <button aria-label={() => t('Back one minute')} onClick={() => nudgeTime(-1)}>
              −1 min
            </button>
            <button aria-label={() => t('Forward one minute')} onClick={() => nudgeTime(1)}>
              +1 min
            </button>
            <button aria-label={() => t('Forward one hour')} onClick={() => nudgeTime(60)}>
              +1 h
            </button>
          </div>
          <div class="speed-buttons" role="group" aria-label={() => t('Time speed')}>
            {SPEEDS.map((rate) => (
              <button
                class={() => (Math.abs(scale()) === rate ? 'is-active' : '')}
                aria-pressed={() => String(Math.abs(scale()) === rate)}
                onClick={() => selectRate(rate)}
              >{`${rate}×`}</button>
            ))}
          </div>
        </div>

        <div class="radial-controller">
          <div class="radial-dial">
            <svg
              class="radial-touch-surface"
              viewBox="0 0 320 320"
              role="slider"
              tabIndex={0}
              aria-label={() => t('Radial time control')}
              aria-describedby="radial-time-help"
              aria-valuemin={0}
              aria-valuemax={1439}
              aria-valuenow={minuteOfDay}
              aria-valuetext={() => `${utcCalendar.format(date())}, ${utcClock.format(date())} UTC`}
              onKeyDown={(event) => adjustFromKey(event)}
              onPointerDown={(event) => {
                if (event.button !== 0 || radialPointerId !== null) return;
                if ((event.target as SVGElement).classList.contains('radial-dead-zone')) return;
                const position = radialPosition(event.currentTarget, event.clientX, event.clientY);
                if (position.radius < 0.32) return;
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                radialPointerId = event.pointerId;
                radialAngle = position.angle;
                radialDate = new Date(date());
                setRate(0);
                event.currentTarget.dataset.dragging = 'true';
                const band = radialBand(position.radius);
                event.currentTarget.dataset.radiusBand = band.name;
                setRadialScaleReadout(band.name);
              }}
              onPointerMove={(event) => {
                if (event.pointerId !== radialPointerId || radialAngle === null || !radialDate)
                  return;
                const position = radialPosition(event.currentTarget, event.clientX, event.clientY);
                const band = radialBand(position.radius);
                event.currentTarget.dataset.radiusBand = band.name;
                setRadialScaleReadout(band.name);
                let angleDelta = position.angle - radialAngle;
                if (angleDelta > Math.PI) angleDelta -= Math.PI * 2;
                if (angleDelta < -Math.PI) angleDelta += Math.PI * 2;
                radialAngle = position.angle;
                if (position.radius < 0.32) return;
                radialDate = new Date(
                  radialDate.getTime() +
                    (angleDelta * 180 * band.secondsPerDegree * 1000) / Math.PI,
                );
                changeDate(radialDate);
              }}
              onPointerUp={(event) => {
                if (event.pointerId !== radialPointerId) return;
                radialPointerId = null;
                radialAngle = null;
                radialDate = null;
                event.currentTarget.dataset.dragging = 'false';
              }}
              onPointerCancel={(event) => {
                if (event.pointerId !== radialPointerId) return;
                radialPointerId = null;
                radialAngle = null;
                radialDate = null;
                event.currentTarget.dataset.dragging = 'false';
              }}
            >
              <circle class="radial-face" cx="160" cy="160" r="154" />
              <circle class="radial-ring radial-ring-days" cx="160" cy="160" r="143" />
              <circle class="radial-ring radial-ring-hours" cx="160" cy="160" r="111" />
              <circle class="radial-ring radial-ring-minutes" cx="160" cy="160" r="78" />
              <circle class="radial-ring radial-ring-center" cx="160" cy="160" r="53" />
              <circle class="radial-dead-zone" cx="160" cy="160" r="51" />
              <line
                class="radial-hand"
                x1="160"
                y1="160"
                x2={() => radialPoint().x}
                y2={() => radialPoint().y}
              />
              <circle
                class="radial-time-point"
                cx={() => radialPoint().x}
                cy={() => radialPoint().y}
                r="6"
              />
            </svg>
            <div class="radial-center">
              <span class="radial-date">{() => utcCalendar.format(date())}</span>
              <time>{() => utcClock.format(date())}</time>
              <span
                class="radial-hint"
                ref={(element) => {
                  radialScaleReadout = element;
                }}
              >
                {() => radialScaleText('fine')}
              </span>
              <span id="radial-time-help" class="visually-hidden">
                {() => t('Rotate around ring to move time')}
              </span>
              <button
                class="radial-play"
                aria-label={() => (scale() === 0 ? t('Resume time') : t('Pause time'))}
                onClick={() => togglePlayback()}
              >
                {() => <Icon name={scale() === 0 ? 'play' : 'pause'} size={20} />}
              </button>
            </div>
            <span class="radial-label radial-label-days">{() => t('Days')}</span>
            <span class="radial-label radial-label-hours">{() => t('Hours')}</span>
            <span class="radial-label radial-label-minutes">{() => t('Minutes')}</span>
          </div>
          <div class="radial-quick-actions">
            <button
              aria-label={() => t('Back one hour')}
              onClick={() => {
                setRate(0);
                nudgeTime(-60);
              }}
            >
              −1 {() => t('h')}
            </button>
            <button
              onClick={() => {
                goToNow();
                setRate(0);
              }}
            >
              {() => t('Now')}
            </button>
            <button
              aria-label={() => t('Forward one hour')}
              onClick={() => {
                setRate(0);
                nudgeTime(60);
              }}
            >
              +1 {() => t('h')}
            </button>
          </div>
          <div class="radial-status">
            {() => t(scale() === 0 ? 'Time stopped' : 'Time running')}
          </div>
        </div>
      </div>

      <div class="telemetry">
        <span>
          AZ <strong>{() => degree(snapshot()?.azimuth ?? 180)}</strong>
        </span>
        <span>
          ALT <strong>{() => signedDegree(snapshot()?.altitude ?? 22)}</strong>
        </span>
        <span>
          FOV <strong>{() => fieldOfView(snapshot()?.fov ?? 64)}</strong>
        </span>
        <span class="sidereal">
          {() => t('SIDEREAL TIME')}{' '}
          <strong>{() => `${number(snapshot()?.siderealHours ?? 0, 2)} ${t('h')}`}</strong>
        </span>
        <button onClick={() => setFov(64)}>{() => t('Wide view')}</button>
      </div>
    </footer>
  );
}
