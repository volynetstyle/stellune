// The planetarium's controls: a view of the settings (src/app/state/settings.ts) and of what the app reports (src/app/state/shown.ts).
// Components read signals and call actions; none knows the renderer. The page itself (src/site/pages.ts) carries the
// parts it shares with the static pages: the header, the list of scenes and the search dialog.
import { effect, peek, read, set } from 'reflex-quant';
import { insert, Show } from 'quant-dom';
import { $, placeName, state } from '../state/settings.ts';
import {
  cameraUsed,
  close,
  failed,
  finder,
  lossReport,
  message,
  open,
  opened,
  reconstructed,
  reopen,
  selected,
  toggle,
} from '../state/shown.ts';
import { play } from '../timeline/wall.ts';
import { Card } from './card.tsx';
import { Icon } from './icon.ts';
import { openSettings, Settings } from './settings.tsx';
import { Divider, Timeline } from './timeline.tsx';

const SessionsButton = () => (
  <button
    id="sessions"
    type="button"
    title="Observing sessions"
    aria-expanded={read(opened) === 'scenes' ? 'true' : 'false'}
    onClick={() => toggle('scenes')}
  >
    Sessions
  </button>
);
const PlaceButton = () => (
  <button id="place" type="button" title="Time and location" onClick={() => openSettings('locate')}>
    <Icon name="pin" />
    <span>{read(placeName)}</span>
  </button>
);
const SettingsButton = () => (
  <button
    id="collapse"
    type="button"
    aria-expanded={read(opened) === 'settings' ? 'true' : 'false'}
    aria-controls="settings"
    title="Settings (H)"
    aria-label="Settings"
    onClick={() => toggle('settings')}
  >
    <Icon name="settings" />
  </button>
);

function onKey(e: KeyboardEvent) {
  const at = e.target as HTMLElement;
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') {
    // One thing at a time, the uppermost first: a panel, then the card under it.
    if (peek(opened)) open();
    else if (peek(selected) !== undefined) set(selected, undefined);
    else return;
    return e.preventDefault();
  }
  if (at.matches('input, select')) return;
  if (e.code === 'Space' && !at.matches('button, summary')) {
    play();
    e.preventDefault();
  }
  if (e.key === 'h' || e.key === 'H') toggle('settings');
  if (e.key === 'l' || e.key === 'L') state.labels = !state.labels;
}

async function copyReport() {
  const text = peek(lossReport)!;
  try {
    await navigator.clipboard.writeText(text);
    set(message, 'The report is copied. It names the graphics processor and the browser, not the place.');
  } catch {
    // To be copied by hand.
    set(message, text);
  }
}

export function mountPanel() {
  const panel = $('panel'),
    actions = panel.querySelector('.actions')!,
    scenes = panel.querySelector('details')!;
  insert(
    $('status'),
    <>
      {read(message)}
      {read(failed) && <a href={import.meta.env.BASE_URL + 'objects/'}>Browse the atlas instead →</a>}
      {read(reopen) && (
        <button type="button" onClick={() => peek(reopen)?.()}>
          Open the sky again
        </button>
      )}
      {read(lossReport) && (
        <button type="button" onClick={() => void copyReport()}>
          Copy a report
        </button>
      )}
    </>,
    null,
  );
  insert(
    actions,
    <>
      <SessionsButton />
      <PlaceButton />
    </>,
    $('search'),
  );
  insert(actions, <SettingsButton />, null);
  insert(
    panel,
    <>
      <Show when={read(finder)}>{(f) => <Card finder={f} />}</Show>
      <Divider />
      <Timeline />
      <p id="gesture" aria-hidden="true" hidden={read(cameraUsed)}>
        Drag to look · <span>Scroll</span>
        <span>Pinch</span> to zoom
      </p>
      <p id="reconstruction" hidden={!read(reconstructed)}>
        Procedural surface reconstruction
      </p>
      <Settings />
    </>,
    null,
  );
  effect(() => {
    scenes.open = read(opened) === 'scenes';
  });
  scenes.ontoggle = () => (scenes.open ? open('scenes') : close('scenes'));
  addEventListener('keydown', onKey);
}
