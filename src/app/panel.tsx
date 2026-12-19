// The planetarium's controls: a view of the settings (src/app/settings.ts) and of what the app reports (src/app/shown.ts).
// Components read signals and call actions; none knows the renderer. The page itself (src/site/pages.ts) carries the
// parts it shares with the static pages: the header, the list of scenes and the search dialog.
import { computed, effect, peek, read, set, signal } from 'reflex-quant';
import { insert, type JSX } from 'quant-dom';
import type { Layer } from '../astro/catalog-format.ts';
import { paths, type IconName } from '../site/icons.ts';
import { LANDSCAPE_NAMES, LANDSCAPES, landscapeNamed, type LandscapeId } from './landscapes.ts';
import { $, jumpTime, PRESETS, region, second, state } from './settings.ts';
import {
  askReadings, cameraUsed, catalogueNote, close, failed, landscapeCredit, layers, message, open, opened, readings, reconstructed,
} from './shown.ts';

const DAY = 86400;

export function Icon(props: { name: IconName }) {
  return (
    <svg class={'i-' + props.name} aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
      stroke-linecap="round" stroke-linejoin="round" innerHTML={paths[props.name]} />
  );
}

// ---------------------------------------------------------------- time
const iso = computed(() => new Date(read(second) * 1000).toISOString());
const month = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'short' });
const minute = computed(() => Math.floor(read(second) / 60));
const clock = computed(() => {
  const date = new Date(read(minute) * 60000), text = date.toISOString();
  return `${text.slice(8, 10)} ${month.format(date)} ${text.slice(0, 4)} · ${text.slice(11, 16)} UTC`;
});
const secondOfDay = () => read(second) - Math.floor(read(second) / DAY) * DAY;

const play = () => (state.rate = state.rate === 0 ? 1 : 0);
const now = () => jumpTime(Date.now());
function stepDay(days: number) {
  const next = state.utcMs + days * DAY * 1000;
  if (next >= Date.UTC(1900, 0, 1) && next < Date.UTC(2100, 0, 1)) jumpTime(next);
}

function Timeline() {
  const live = () => {
    now();
    state.rate = 1;
  };
  const scrub = (seconds: number) => {
    state.rate = 0;
    jumpTime((Math.floor(state.utcMs / (DAY * 1000)) * DAY + seconds) * 1000);
  };
  return (
    <div class="timeline">
      <button id="play" type="button" class={state.rate ? 'playing' : ''} aria-label={state.rate ? 'Pause' : 'Play'} onClick={play}>
        <Icon name="play" /><Icon name="pause" />
      </button>
      <button id="previous" type="button" aria-label="Previous day" onClick={() => stepDay(-1)}><Icon name="back" /></button>
      <button id="clock" type="button" title="Edit date and time" onClick={() => openSettings('datetime')}>{read(clock)}</button>
      <input id="day" type="range" min="0" max={DAY - 1} step="1" aria-label="UTC time of day"
        aria-valuetext={read(iso).slice(11, 19) + ' UTC'} value={secondOfDay()}
        onInput={(e) => scrub(e.currentTarget.valueAsNumber)} onChange={askReadings} />
      <button id="next" type="button" aria-label="Next day" onClick={() => stepDay(1)}><Icon name="next" /></button>
      <button id="live" type="button" onClick={live}>Now</button>
    </div>
  );
}

const RATES = [[0, '❚❚'], [1, '1×'], [60, '1 min/s'], [600, '10 min/s'], [3600, '1 h/s']] as const;

function TimeSettings() {
  const editing = signal(false);
  // What is being typed is not overwritten by the running clock.
  const text = computed<string>((prev) => (read(editing) && prev !== undefined ? prev : read(iso).slice(0, 19)));
  const enter = (input: HTMLInputElement) => {
    const t = Date.parse(input.value + 'Z');
    if (input.validity.valid && Number.isFinite(t)) jumpTime(t);
  };
  const leave = (input: HTMLInputElement) => {
    set(editing, false);
    input.value = peek(text);
  };
  return (
    <section>
      <h2>Time · UTC</h2>
      <div class="row">
        <input id="datetime" aria-label="UTC date and time" type="datetime-local" step="1" min="1900-01-01T00:00" max="2099-12-31T23:59:59"
          value={read(text)} onFocus={() => set(editing, true)} onBlur={(e) => leave(e.currentTarget)} onChange={(e) => enter(e.currentTarget)} />
        <button id="now" type="button" title="Current time" onClick={now}>Now</button>
      </div>
      <div class="row rates" role="group" aria-label="Rate">
        {RATES.map(([rate, label]) => (
          <button data-rate={rate} type="button" title={rate ? undefined : 'Pause (Space)'} aria-pressed={state.rate === rate ? 'true' : 'false'}
            onClick={() => (state.rate = rate)}>{label}</button>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- place and air
const preset = computed(() => {
  const { latitude, longitude } = state.place.site;
  return PRESETS.findIndex((p) => p.latitude === latitude && p.longitude === longitude);
});
const landscapeName = (id: LandscapeId) => LANDSCAPE_NAMES[id].split(',')[0];

function Coordinate(props: { id: string; label: string; field: 'latitude' | 'longitude' | 'height'; min: number; max: number; step: string }) {
  const enter = (input: HTMLInputElement) => {
    const value = Math.max(props.min, Math.min(props.max, Number(input.value)));
    state.place.site = { ...state.place.site, [props.field]: value };
    // An entry beyond the limits can leave the setting as it was, and the field with the entry.
    input.value = String(value);
  };
  return (
    <label>{props.label} <input id={props.id} type="number" step={props.step} min={props.min} max={props.max}
      value={state.place.site[props.field]} onChange={(e) => enter(e.currentTarget)} /></label>
  );
}

function PlaceSettings() {
  const choose = (index: number) => {
    const p = PRESETS[index];
    if (p) state.place.site = { latitude: p.latitude, longitude: p.longitude, height: p.height };
  };
  return (
    <section>
      <h2>Place</h2>
      <select id="preset" aria-label="Observation site" value={read(preset)} onChange={(e) => choose(Number(e.currentTarget.value))}>
        {PRESETS.map((p, i) => <option value={i}>{p.name}</option>)}
        <option value="-1">Custom</option>
      </select>
      <div class="row">
        <Coordinate id="lat" label="Lat" field="latitude" min={-90} max={90} step="0.0001" />
        <Coordinate id="lon" label="Lon" field="longitude" min={-180} max={180} step="0.0001" />
      </div>
      <div class="row">
        <Coordinate id="height" label="Height m" field="height" min={-400} max={8000} step="1" />
      </div>
      <select id="land" aria-label="Landscape" value={state.land} onChange={(e) => (state.land = landscapeNamed(e.currentTarget.value) ?? 'auto')}>
        <option value="auto">{`Landscape: auto · ${landscapeName(read(region))}`}</option>
        {LANDSCAPES.map((id) => <option value={id}>{`Landscape: ${landscapeName(id)}`}</option>)}
      </select>
      <p class="credit">{read(landscapeCredit)}</p>
    </section>
  );
}

function AirSlider(props: { id: string; label: string; field: 'aerosolDepth' | 'ozone'; min: number; max: number; step: number; digits: number }) {
  const value = () => state.place.atmosphere[props.field];
  return (
    <label class="slider">{props.label} <output>{value().toFixed(props.digits)}</output>
      <input id={props.id} type="range" min={props.min} max={props.max} step={props.step} value={value()}
        onInput={(e) => (state.place.atmosphere = { ...state.place.atmosphere, [props.field]: e.currentTarget.valueAsNumber })} />
    </label>
  );
}

// ---------------------------------------------------------------- switches
function Toggle(props: { id?: string; layer?: Layer; label: string; checked: boolean; onToggle: (on: boolean) => void }) {
  return (
    <label><input id={props.id} data-layer={props.layer} type="checkbox" checked={props.checked}
      onChange={(e) => props.onToggle(e.currentTarget.checked)} /> {props.label}</label>
  );
}

const LAYERS: [Layer, string][] = [
  ['deep', 'Deep sky'], ['hosts', 'Exoplanet hosts'], ['lines', 'Star patterns'], ['bounds', 'Boundaries'], ['figures', 'Constellations'],
];
const SEEING = [
  ['eye', 'Eye (else camera)'], ['terrain', 'Landscape'], ['milkyWay', 'Milky Way'], ['refraction', 'Refraction'],
  ['glare', 'Glare'], ['mesopic', 'Night vision'], ['chromatic', 'Colour constancy'],
] as const;
const READINGS = [
  ['sun', 'Sun'], ['moon', 'Moon'], ['disc', 'Disc'], ['view', 'View'], ['adapted', 'Adapted'], ['vision', 'Vision'],
] as const;

function switchLayer(layer: Layer, on: boolean) {
  const next = new Set(peek(layers));
  if (on) next.add(layer);
  else next.delete(layer);
  set(layers, next);
}

function Settings() {
  return (
    <div class="body" id="settings" hidden={read(opened) !== 'settings'}>
      <section>
        <h2>Sky atlas</h2>
        <div class="toggles">
          {LAYERS.map(([layer, label]) =>
            <Toggle layer={layer} label={label} checked={read(layers).has(layer)} onToggle={(on) => switchLayer(layer, on)} />)}
        </div>
        <p class="credit" role="status">{read(catalogueNote)}</p>
      </section>
      <TimeSettings />
      <PlaceSettings />
      <section>
        <h2>Air</h2>
        <AirSlider id="aod" label="Aerosol depth" field="aerosolDepth" min={0.02} max={0.6} step={0.01} digits={2} />
        <AirSlider id="ozone" label="Ozone DU" field="ozone" min={200} max={450} step={5} digits={0} />
      </section>
      <section>
        <h2>Seeing</h2>
        <div class="toggles">
          {SEEING.map(([key, label]) =>
            <Toggle id={key} label={label} checked={state.options[key]} onToggle={(on) => (state.options = { ...state.options, [key]: on })} />)}
          <Toggle id="showLabels" label="Labels" checked={state.labels} onToggle={(on) => (state.labels = on)} />
        </div>
      </section>
      <dl id="readout">{READINGS.map(([key, label]) => <><dt>{label}</dt><dd>{read(readings)[key]}</dd></>)}</dl>
    </div>
  );
}

// ---------------------------------------------------------------- the page
/** Opens the settings at a field. */
function openSettings(field: 'preset' | 'datetime') {
  open('settings');
  // Let the newly revealed grid item lay out before focus scrolls to it.
  requestAnimationFrame(() => setTimeout(() => {
    if (peek(opened) === 'settings') $(field).focus();
  }));
}
const toggleSettings = () => (peek(opened) === 'settings' ? close('settings') : open('settings'));

const PlaceButton = () => (
  <button id="place" type="button" title="Time and location" onClick={() => openSettings('preset')}>
    <Icon name="pin" /><span>{PRESETS[read(preset)]?.name ?? 'Custom'}</span>
  </button>
);
const SettingsButton = () => (
  <button id="collapse" type="button" aria-expanded={read(opened) === 'settings' ? 'true' : 'false'} aria-controls="settings"
    title="Settings (H)" aria-label="Settings" onClick={toggleSettings}><Icon name="settings" /></button>
);

function onKey(e: KeyboardEvent) {
  const at = e.target as HTMLElement;
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') {
    if (peek(opened)) e.preventDefault();
    return open();
  }
  if (at.matches('input, select')) return;
  if (e.code === 'Space' && !at.matches('button, summary')) {
    play();
    e.preventDefault();
  }
  if (e.key === 'h' || e.key === 'H') toggleSettings();
  if (e.key === 'l' || e.key === 'L') state.labels = !state.labels;
}

export function mountPanel() {
  const panel = $('panel'), actions = panel.querySelector('.actions')!, scenes = panel.querySelector('details')!;
  const add = (parent: Element, view: JSX.Element, before: Node | null = null) => insert(parent, view, before);
  add($('status'), <>
    {read(message)}
    {read(failed) && <a href={import.meta.env.BASE_URL + 'objects/'}>Browse the atlas instead →</a>}
  </>);
  add(actions, <PlaceButton />, $('search'));
  add(actions, <SettingsButton />);
  add(panel, <>
    <Timeline />
    <p id="gesture" aria-hidden="true" hidden={read(cameraUsed)}>Drag to look · <span>Scroll</span><span>Pinch</span> to zoom</p>
    <p id="reconstruction" hidden={!read(reconstructed)}>Procedural surface reconstruction</p>
    <Settings />
  </>);
  effect(() => {
    scenes.open = read(opened) === 'scenes';
  });
  scenes.ontoggle = () => (scenes.open ? open('scenes') : close('scenes'));
  addEventListener('keydown', onKey);
}
