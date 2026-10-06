import './app/shared.css';
import './app/Scene.css';
import { useEffect, useMountedEffect, useRef } from '@volynets/reflex-dom';
import { connectBrowserLocale, syncDocumentLocale } from './app/i18n/browser';
import { LOCATIONS } from '@engine/astronomy/locations';
import type { AppInitialState } from './initialState';
import type { ClientRuntime } from './clientRuntime';
import { BottomControls } from './app/BottomControls';
import { Header } from './app/Header';
import { ObjectPanel } from './app/ObjectPanel';
import { SceneError } from './app/SceneError';
import { SettingsPanel } from './app/SettingsPanel';
import { createAppModel } from './app/model';
import './app/responsive-layout.css';

interface AppSpaceProps extends AppInitialState {
  clientRuntime?: ClientRuntime;
}

function AppSpace({ initialDate: initialDateValue, initialLocale, clientRuntime }: AppSpaceProps) {
  const initialDate = new Date(initialDateValue);
  const model = createAppModel(initialDate, LOCATIONS[0]!, initialLocale);
  const t = (source: string) => model.i18n.translate()(source);
  const canvas = useRef<HTMLCanvasElement | null>(null);

  if (clientRuntime) {
    useEffect(() => syncDocumentLocale(model));
    useMountedEffect(() => {
      const disposeLocale = connectBrowserLocale(model);
      const canvasElement = canvas.current;
      if (!canvasElement) return disposeLocale;

      let active = true;
      let disposeLab: (() => void) | undefined;
      model.panels.setResponsiveDefaults();

      const loadPanelData = () => {
        void clientRuntime
          .loadStars()
          .then((stars) => {
            if (active) model.scene.setSearchCatalog(stars);
          })
          .catch(reportError);
        void clientRuntime
          .loadNightEvents()
          .then((calculate) => {
            if (active) model.scene.setEventCalculator(calculate);
          })
          .catch(reportError);
      };
      function reportError(error: unknown) {
        if (active)
          model.scene.setError(error instanceof Error ? error.message : 'Could not load sky data.');
      }

      void clientRuntime
        .loadScene()
        .then((createScene) => {
          if (!active || !canvasElement) return;
          try {
            let attached = false;
            const scene = createScene(canvasElement, {
              initialDate: model.sky.date(),
              locale: model.i18n.locale(),
              location: model.observer.current(),
              onSnapshot: (value) => {
                if (attached) model.time.setFromSnapshot(value);
              },
              onSelect: (id) => model.scene.onSelect(id),
              onError: (message) => model.scene.setError(message),
              onFirstFrame: loadPanelData,
            });
            model.scene.attach(scene);
            attached = true;
            if (new URLSearchParams(window.location.search).get('lab') === 'sky') {
              void import('./app/lab')
                .then(({ installLab }) => {
                  if (active) disposeLab = installLab(model, scene);
                })
                .catch(reportError);
            }
          } catch (error) {
            model.scene.setError(
              error instanceof Error ? error.message : 'Could not start sky visualization.',
            );
          }
        })
        .catch((error: unknown) => {
          if (!active) return;
          model.scene.setError(
            error instanceof Error ? error.message : 'Could not start sky visualization.',
          );
        });

      const onKey = (event: KeyboardEvent) => {
        if ((event.target as HTMLElement).matches('input, select, textarea, button')) return;
        if (event.code === 'Space') event.preventDefault();
        if (event.code === 'Space' || event.code === 'Escape')
          model.scene.handleShortcut(event.code);
      };
      window.addEventListener('keydown', onKey);

      return () => {
        active = false;
        disposeLab?.();
        disposeLocale();
        window.removeEventListener('keydown', onKey);
        model.scene.dispose();
      };
    });
  }

  return (
    <main
      class="observatory"
      aria-labelledby="page-title"
      data-time-scale={model.time.scale}
      data-responsive-ready={() => String(model.panels.responsiveReady())}
      data-one-hand={() => String(model.panels.oneHandMode())}
      data-footer-visible={() => String(model.panels.footerVisible())}
      data-footer-expanded={() => String(model.panels.footerExpanded())}
    >
      <a class="skip-link" href="#sky-viewport">
        {() => t('Skip to the interactive sky')}{' '}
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
        }{' '}
      </p>
      <div class="viewport-shade" aria-hidden="true" />
      <div class="ui-shell">
        <Header model={model} />
        <ObjectPanel model={model} client={!!clientRuntime} />
        <SettingsPanel model={model} />
        <div class="sky-instructions">
          <span class="instruction-mark" />
          <span>
            {() => t('Arrows — pan')}
            <em>·</em>
            {() => t('+/− — zoom')}
            <em>·</em>
            {() => t('Click an object')}{' '}
          </span>
        </div>
        <BottomControls model={model} />
      </div>
      <SceneError model={model} />
    </main>
  );
}

export { AppSpace };
