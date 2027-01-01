// The settings: time, place, air, and what is seen of the sky.
import { latest } from 'quant-dom';
import { computed, peek, read, set, signal, update } from 'reflex-quant';
import { CLEAR_SKY } from '../../physics/atmosphere.ts';
import type { Layer } from '../../astro/catalog-format.ts';
import { LANDSCAPE_NAMES, LANDSCAPES, landscapeNamed, type LandscapeId } from '../places/landscapes.ts';
import { forget, known, locate, placeNote, search, seeking, visit } from '../places/choose.ts';
import type { Found } from '../../services/services.ts';
import { $, jumpTime, live, placeName, region, state } from '../state/settings.ts';
import { airNote, catalogueNote, landscapeCredit, layers, open, opened, readings } from '../state/shown.ts';
import { within } from '../timeline/tape.ts';
import { iso, now, offset } from '../timeline/wall.ts';
import { Device } from './device.tsx';
import { Toggle } from './toggle.tsx';

/** Opens the settings at a field. */
export function openSettings(field: 'locate' | 'datetime') {
  open('settings');
  // Let the newly revealed grid item lay out before focus scrolls to it.
  requestAnimationFrame(() =>
    setTimeout(() => {
      if (peek(opened) === 'settings') $(field).focus();
    }),
  );
}

// ---------------------------------------------------------------- time
const RATES = [
  [0, '❚❚'],
  [1, '1×'],
  [60, '1 min/s'],
  [600, '10 min/s'],
  [3600, '1 h/s'],
] as const;

function TimeSettings() {
  const editing = signal(false);
  // What is being typed is not overwritten by the running clock, and a closed panel does not follow it.
  const text = computed<string>((prev) =>
    prev !== undefined && (read(editing) || read(opened) !== 'settings') ? prev : read(iso).slice(0, 19),
  );
  const enter = (input: HTMLInputElement) => {
    const t = Date.parse(input.value + 'Z');
    if (input.validity.valid && Number.isFinite(t)) jumpTime(within(state.zone.utc(t)));
  };
  const leave = (input: HTMLInputElement) => {
    set(editing, false);
    input.value = peek(text);
  };
  return (
    <section>
      <h2>
        Local time · <span id="zone">{read(offset)}</span>
      </h2>
      <div class="row">
        <input
          id="datetime"
          aria-label="Local date and time"
          type="datetime-local"
          step="1"
          min="1900-01-01T00:00"
          max="2099-12-31T23:59:59"
          value={read(text)}
          onFocus={() => set(editing, true)}
          onBlur={(e) => leave(e.currentTarget)}
          onChange={(e) => enter(e.currentTarget)}
        />
        <button id="now" type="button" title="Current time" onClick={now}>
          Now
        </button>
      </div>
      <div class="row rates" role="group" aria-label="Rate">
        {RATES.map(([rate, label]) => (
          <button
            data-rate={rate}
            type="button"
            title={rate ? undefined : 'Pause (Space)'}
            aria-pressed={state.rate === rate ? 'true' : 'false'}
            onClick={() => (state.rate = rate)}
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- place and air
const landscapeName = (id: LandscapeId) => LANDSCAPE_NAMES[id].split(',')[0];

function Coordinate(props: {
  id: string;
  label: string;
  field: 'latitude' | 'longitude' | 'height';
  min: number;
  max: number;
  step: string;
}) {
  const enter = (input: HTMLInputElement) => {
    const value = Math.max(props.min, Math.min(props.max, Number(input.value)));
    state.place.site = { ...state.place.site, [props.field]: value };
    // An entry beyond the limits can leave the setting as it was, and the field with the entry.
    input.value = String(value);
  };
  return (
    <label>
      {props.label}{' '}
      <input
        id={props.id}
        type="number"
        step={props.step}
        min={props.min}
        max={props.max}
        value={state.place.site[props.field]}
        onChange={(e) => enter(e.currentTarget)}
      />
    </label>
  );
}

/** A place by its name. It is sent only when it is asked for, not as it is typed. */
function PlaceSearch() {
  const found = signal<readonly Found[]>([]),
    said = signal(''),
    // An object: the same name can be asked for again.
    asked = signal<{ readonly name: string } | undefined>(undefined);
  latest(
    (signal) => {
      const name = read(asked)?.name;
      set(said, name ? 'Searching…' : '');
      if (!name) set(found, []);
      return name ? search(name, signal) : undefined;
    },
    (places) => {
      set(found, places);
      set(said, places.length ? '' : 'No place of this name.');
    },
    { fail: () => set(said, 'The search does not answer. Enter the coordinates below.') },
  );
  const go = ({ name, latitude, longitude, height }: Found) => {
    set(asked, undefined);
    void visit({ name, latitude, longitude, height });
  };
  return (
    <>
      <input
        id="place-search"
        type="search"
        aria-label="Search for a place"
        placeholder="Search for a place, Enter"
        maxlength="80"
        enterkeyhint="search"
        onChange={(e) => set(asked, { name: e.currentTarget.value.trim() })}
      />
      <div id="places-found">
        {read(found).map((place) => (
          <button type="button" onClick={() => go(place)}>
            {place.name} <small>{place.region}</small>
          </button>
        ))}
      </div>
      <p class="credit" role="status">
        {read(said)}
      </p>
    </>
  );
}

function PlaceSettings() {
  return (
    <section>
      <h2>
        Place · <span id="place-name">{read(placeName)}</span>
      </h2>
      <div class="row">
        <button id="locate" type="button" disabled={read(seeking)} onClick={() => void locate()}>
          Use my location
        </button>
        <button id="forget" type="button" hidden={!known()} onClick={forget}>
          Forget
        </button>
      </div>
      <PlaceSearch />
      <p class="credit" id="place-note" role="status">
        {read(placeNote)}
      </p>
      <div class="row">
        <Coordinate id="lat" label="Lat" field="latitude" min={-90} max={90} step="0.0001" />
        <Coordinate id="lon" label="Lon" field="longitude" min={-180} max={180} step="0.0001" />
      </div>
      <div class="row">
        <Coordinate id="height" label="Height m" field="height" min={-430} max={8850} step="1" />
      </div>
      <select
        id="land"
        aria-label="Landscape"
        value={state.land}
        onChange={(e) => (state.land = landscapeNamed(e.currentTarget.value) ?? 'auto')}
      >
        <option value="auto">{`Landscape: auto · ${landscapeName(read(region))}`}</option>
        {LANDSCAPES.map((id) => (
          <option value={id}>{`Landscape: ${landscapeName(id)}`}</option>
        ))}
      </select>
      <p class="credit">{read(landscapeCredit)}</p>
    </section>
  );
}

function AirSlider(props: {
  id: string;
  label: string;
  field: 'aerosolDepth' | 'ozone';
  min: number;
  max: number;
  step: number;
  digits: number;
}) {
  const value = () => state.place.atmosphere[props.field];
  return (
    <label class="slider">
      {props.label} <output>{value().toFixed(props.digits)}</output>
      <input
        id={props.id}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={value()}
        onInput={(e) => {
          // By hand from here on.
          set(live, false);
          state.place.atmosphere = { ...state.place.atmosphere, [props.field]: e.currentTarget.valueAsNumber };
        }}
      />
    </label>
  );
}

// ---------------------------------------------------------------- what is seen
const LAYERS: [Layer, string][] = [
  ['deep', 'Deep sky'],
  ['hosts', 'Exoplanet hosts'],
  ['lines', 'Star patterns'],
  ['bounds', 'Boundaries'],
  ['figures', 'Constellations'],
];
const SEEING = [
  ['eye', 'Eye (else camera)'],
  ['terrain', 'Landscape'],
  ['milkyWay', 'Milky Way'],
  ['refraction', 'Refraction'],
  ['glare', 'Glare'],
  ['mesopic', 'Night vision'],
  ['chromatic', 'Colour constancy'],
  ['oneExposure', 'Moon as in a photo'],
] as const;
const READINGS = [
  ['sun', 'Sun'],
  ['moon', 'Moon'],
  ['disc', 'Disc'],
  ['view', 'View'],
  ['adapted', 'Adapted'],
  ['vision', 'Vision'],
] as const;

const switchLayer = (layer: Layer, on: boolean) =>
  update(layers, (now) => new Set(on ? [...now, layer] : [...now].filter((other) => other !== layer)));

export function Settings() {
  return (
    <div class="body" id="settings" hidden={read(opened) !== 'settings'}>
      <section>
        <h2>Sky atlas</h2>
        <div class="toggles">
          {LAYERS.map(([layer, label]) => (
            <Toggle
              layer={layer}
              label={label}
              checked={read(layers).has(layer)}
              onToggle={(on) => switchLayer(layer, on)}
            />
          ))}
        </div>
        <p class="credit" role="status">
          {read(catalogueNote)}
        </p>
      </section>
      <TimeSettings />
      <PlaceSettings />
      <section>
        <h2>Air</h2>
        <Toggle
          id="live-air"
          label="Real air of the place and time"
          checked={read(live)}
          onToggle={(on) => {
            set(live, on);
            if (!on) state.place.atmosphere = CLEAR_SKY;
          }}
        />
        <AirSlider id="aod" label="Aerosol depth" field="aerosolDepth" min={0.02} max={0.6} step={0.01} digits={2} />
        <AirSlider id="ozone" label="Ozone DU" field="ozone" min={100} max={500} step={5} digits={0} />
        <p class="credit" id="air-note" role="status">
          {read(airNote)}
        </p>
        <p class="credit" hidden={!read(live)}>
          Weather, heights and places: <a href="https://open-meteo.com/">Open-Meteo</a>, CC BY 4.0. Aerosol: Copernicus
          Atmosphere Monitoring Service. Ozone and means: NASA POWER. They are asked for this place, to about 11 km.
        </p>
      </section>
      <section>
        <h2>Seeing</h2>
        <div class="toggles">
          {SEEING.map(([key, label]) => (
            <Toggle
              id={key}
              label={label}
              checked={!!state.options[key]}
              onToggle={(on) => (state.options = { ...state.options, [key]: on })}
            />
          ))}
          <Toggle id="showLabels" label="Labels" checked={state.labels} onToggle={(on) => (state.labels = on)} />
        </div>
      </section>
      <Device />
      <dl id="readout">
        {READINGS.map(([key, label]) => (
          <>
            <dt>{label}</dt>
            <dd>{read(readings)[key]}</dd>
          </>
        ))}
      </dl>
    </div>
  );
}
