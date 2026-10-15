import './shared.css';
import './Scene.css';
import './responsive-layout.css';

import { useEffect, useMountedEffect, useOwned, useRef } from '@volynets/reflex-dom';
import { LOCATIONS } from '../runtime/controls.ts';
import { connectBrowserLocale, syncDocumentLocale } from './i18n/browser.ts';
import { createAppModel, provideAppStore } from './store/index.ts';
import { Header } from './Header.tsx';
import { ObjectPanel } from './ObjectPanel.tsx';
import { SettingsPanel } from './SettingsPanel.tsx';
import { BottomControls } from './BottomControls.tsx';
import { SceneError } from './SceneError.tsx';
import type { AppInitialState } from './initialState.ts';
import type { ClientRuntime } from '../runtime/clientRuntime.ts';

type AppModel = ReturnType<typeof createAppModel>;

interface AppSpaceProps extends AppInitialState {
  clientRuntime?: ClientRuntime;
}

function mountClient(model: AppModel, runtime: ClientRuntime, canvas: HTMLCanvasElement) {
  const disconnectLocale = connectBrowserLocale(model);
  model.panels.setResponsiveDefaults();

  let active = true;
  let disposeLab: (() => void) | undefined;

  function reportError(error: unknown, fallback: string) {
    if (active) model.sceneController.setError(error instanceof Error ? error.message : fallback);
  }

  function loadPanelData() {
    if (!active) return;

    void runtime
      .loadStars()
      .then((stars) => {
        if (active) model.selection.setCatalog(stars);
      })
      .catch((error: unknown) => reportError(error, 'Could not load sky data.'));

    void runtime
      .loadNightEvents()
      .then((calculate) => {
        if (active) model.sceneController.setEventCalculator(calculate);
      })
      .catch((error: unknown) => reportError(error, 'Could not load sky data.'));
  }

  async function startScene() {
    const createScene = await runtime.loadScene();
    if (!active) return;

    let attached = false;
    const scene = createScene(canvas, {
      initialDate: model.sky.date,
      locale: model.preferences.locale,
      location: model.observer.current,
      onSnapshot: (snapshot) => {
        if (active && attached) model.sceneController.setFromSnapshot(snapshot);
      },
      onSelect: (id) => {
        if (active) model.sceneController.onSelect(id);
      },
      onError: (message) => {
        if (active) model.sceneController.setError(message);
      },
      onFirstFrame: loadPanelData,
    });

    if (!active) {
      scene.dispose();
      return;
    }

    model.sceneController.attach(scene);
    attached = true;

    if (new URLSearchParams(window.location.search).get('lab') === 'sky') {
      void import('./lab.ts')
        .then(({ installLab }) => {
          if (active) disposeLab = installLab(model, scene);
        })
        .catch((error: unknown) => reportError(error, 'Could not load sky data.'));
    }
  }

  void startScene().catch((error: unknown) =>
    reportError(error, 'Could not start sky visualization.'),
  );

  function onKey(event: KeyboardEvent) {
    if (event.code !== 'Space' && event.code !== 'Escape') return;
    if (
      event.target instanceof Element &&
      event.target.closest('input, select, textarea, button, [contenteditable]')
    )
      return;

    if (event.code === 'Space') event.preventDefault();
    model.sceneController.handleShortcut(event.code);
  }

  window.addEventListener('keydown', onKey);

  return () => {
    active = false;
    disposeLab?.();
    disconnectLocale();
    window.removeEventListener('keydown', onKey);
    model.sceneController.detach();
  };
}

export function AppSpace({
  initialDate: initialDateValue,
  initialLocale,
  clientRuntime,
}: AppSpaceProps) {
  const model = useOwned(
    () =>
      createAppModel({
        date: new Date(initialDateValue),
        location: LOCATIONS[0]!,
        locale: initialLocale,
      }),
    (model) => model.dispose(),
  );
  provideAppStore(model);

  const canvas = useRef<HTMLCanvasElement | null>(null);
  const t = (source: string) => model.preferences.translate(source);

  // The browser-only hooks must not run during SSR.
  if (clientRuntime) {
    useEffect(() => syncDocumentLocale(model));
    useMountedEffect(() =>
      canvas.current
        ? mountClient(model, clientRuntime, canvas.current)
        : connectBrowserLocale(model),
    );
  }

  return (
    <main
      class="observatory"
      aria-labelledby="page-title"
      data-time-scale={() => model.time.scale}
      data-responsive-ready={() => String(model.panels.responsiveReady)}
      data-one-hand={() => String(model.panels.oneHandMode)}
      data-footer-visible={() => String(model.panels.footerVisible)}
      data-footer-expanded={() => String(model.panels.footerExpanded)}
    >
      <a class="skip-link" href="#sky-viewport">
        {() => t('Skip to the interactive sky')}
      </a>
      <canvas
        ref={canvas}
        class="sky-viewport"
        id="sky-viewport"
        tabIndex={0}
        aria-label={() => t('Interactive starry sky')}
        aria-describedby="sky-keyboard-help"
      />
      <p id="sky-keyboard-help" class="visually-hidden">
        {() =>
          t(
            'Use arrow keys to move the view; hold Shift for larger steps. Plus and minus zoom, Space pauses or resumes time, and Escape clears the selection. Search for objects or choose the Sun, Moon or Sirius in the object panel. Drag the sky, scroll to zoom, and click to select objects.',
          )
        }
      </p>
      <div class="viewport-shade" aria-hidden="true" />
      <div class="ui-shell">
        <Header />
        <ObjectPanel client={!!clientRuntime} />
        <SettingsPanel />
        <div class="sky-instructions">
          <span class="instruction-mark" />
          <span>
            {() => t('Arrows — pan')}
            <em>·</em>
            {() => t('+/− — zoom')}
            <em>·</em>
            {() => t('Click an object')}
          </span>
        </div>
        <BottomControls />
      </div>
      <SceneError />
    </main>
  );
}
