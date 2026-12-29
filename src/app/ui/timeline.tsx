// The time: its clock, the tape and the buttons beside it.
import { read, set, signal, update } from 'reflex-quant';
import { askReadings, tapeHeld } from '../state/shown.ts';
import { state } from '../state/settings.ts';
import { MONTHS, speedText } from '../timeline/tape.ts';
import { DAY, iso, isoMinute, live, local, now, offset, play, stepDay } from '../timeline/wall.ts';
import { Icon } from './icon.ts';
import { openSettings } from './settings.tsx';
import { divider } from './sheet.ts';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The seconds turn by themselves (src/app/timeline/dial.ts). The year is news only when it is another one, or is being
 *  set (timeline.css). */
const Clock = () => {
  const year = () => read(isoMinute).slice(0, 4),
    day = () => read(isoMinute).slice(0, 10);
  return (
    <button
      id="clock"
      type="button"
      title={'Edit date and time · ' + read(offset)}
      onClick={() => openSettings('datetime')}
      class={Number(year()) === new Date().getUTCFullYear() ? '' : 'dated'}
      data-unit="second"
    >
      <span class="dial" aria-hidden="true">
        <span class="ring">
          <svg viewBox="-58 -58 116 116">
            <circle r="52" pathLength="120" />
          </svg>
        </span>
        <span class="mark"></span>
      </span>
      <span class="when">
        <span class="date">
          {`${day().slice(8)} ${MONTHS[Number(day().slice(5, 7)) - 1]}`}
          <span class="year">{' ' + year()}</span>
        </span>
        <span class="weekday">{WEEKDAYS[new Date(day()).getUTCDay()]}</span>
        <span class="time">
          <span class="hours">{read(isoMinute).slice(11, 13)}</span>:
          <span class="minutes">{read(isoMinute).slice(14, 16)}</span>
        </span>
      </span>
    </button>
  );
};

/** Between the card and the time bar on a phone: draws the bar down out of sight, and up again. */
export function Divider() {
  const hidden = signal(false),
    attach = divider(hidden);
  return (
    <button
      id="divider"
      type="button"
      ref={attach}
      aria-label="Time bar"
      aria-expanded={read(hidden) ? 'false' : 'true'}
      onClick={() => update(hidden, (is) => !is)}
    />
  );
}

/** The hand on the tape is src/app/input/controls.ts, its picture src/app/timeline/tape.ts. */
export function Timeline() {
  // A speed is worth knowing while the sky runs by itself (timeline.css).
  const speed = () => speedText(state.rate);
  // A finger enters as it touches and leaves as it lifts; a drag that goes outside is still inside.
  let over = false,
    focused = false;
  const hold = () => set(tapeHeld, over || focused);
  return (
    <div class="timeline">
      <button
        id="play"
        type="button"
        class={state.rate ? 'playing' : ''}
        aria-label={state.rate ? 'Pause' : 'Play'}
        data-speed={speed() || undefined}
        title={speed() && `Time runs at ${speed()}`}
        onClick={play}
      >
        <Icon name="play" />
        <Icon name="pause" />
      </button>
      <button id="previous" type="button" title="Previous day" aria-label="Previous day" onClick={() => stepDay(-1)}>
        <Icon name="back" />
      </button>
      <Clock />
      <button id="next" type="button" title="Next day" aria-label="Next day" onClick={() => stepDay(1)}>
        <Icon name="next" />
      </button>
      <div
        id="tape"
        onPointerEnter={() => {
          over = true;
          hold();
        }}
        onPointerLeave={() => {
          over = false;
          hold();
        }}
      >
        <canvas aria-hidden="true" />
        <input
          id="day"
          type="range"
          min="0"
          max={DAY - 1}
          step="1"
          aria-label="Time of day"
          aria-valuetext={read(iso).slice(11, 19)}
          value={read(local) - Math.floor(read(local) / DAY) * DAY}
          onChange={askReadings}
          onFocus={(e) => {
            focused = e.currentTarget.matches(':focus-visible');
            hold();
          }}
          onBlur={() => {
            focused = false;
            hold();
          }}
        />
      </div>
      <button
        id="live"
        type="button"
        data-live={read(live) ? '' : undefined}
        title={read(live) ? 'The sky now' : 'Back to the sky now'}
        onClick={() => {
          now();
          state.rate = 1;
        }}
      >
        Now
      </button>
    </div>
  );
}
