import { useMountedEffect, useRef } from "@volynets/reflex-dom";
import { LOCATIONS } from "./astronomy/locations";
import type { AppInitialState } from "./initialState";
import type { ClientRuntime } from "./clientRuntime";
import { BottomControls } from "./app/BottomControls";
import { Header } from "./app/Header";
import { ObjectPanel } from "./app/ObjectPanel";
import { SceneError } from "./app/SceneError";
import { SettingsPanel } from "./app/SettingsPanel";
import { createAppModel } from "./app/model";

interface AppSpaceProps extends AppInitialState {
  clientRuntime?: ClientRuntime;
}

function AppSpace({
  initialDate: initialDateValue,
  clientRuntime,
}: AppSpaceProps) {
  const initialDate = new Date(initialDateValue);
  const model = createAppModel(initialDate, LOCATIONS[0]!);
  const canvas = useRef<HTMLCanvasElement | null>(null);

  if (clientRuntime) {
    useMountedEffect(() => {
      const canvasElement = canvas.current;
      if (!canvasElement) return;

      let active = true;
      let disposeLab: (() => void) | undefined;
      model.panels.setResponsiveDefaults();

      const loadPanelData = () => {
        void clientRuntime.loadStars().then((stars) => {
          if (active) model.scene.setSearchCatalog(stars);
        }).catch(reportError);
        void clientRuntime.loadNightEvents().then((calculate) => {
          if (active) model.scene.setEventCalculator(calculate);
        }).catch(reportError);
      };
      function reportError(error: unknown) {
        if (active) model.scene.setError(
          error instanceof Error ? error.message : "Не удалось загрузить данные неба.",
        );
      }

      void clientRuntime.loadScene()
        .then((createScene) => {
          if (!active || !canvasElement) return;
          try {
            let attached = false;
            const scene = createScene(canvasElement, {
              initialDate: model.sky.date(),
              location: model.observer.current(),
              onSnapshot: (value) => { if (attached) model.time.setFromSnapshot(value); },
              onSelect: (id) => model.scene.onSelect(id),
              onError: (message) => model.scene.setError(message),
              onFirstFrame: loadPanelData,
            });
            model.scene.attach(scene);
            attached = true;
            if (new URLSearchParams(window.location.search).get("lab") === "sky") {
              void import("./app/lab").then(({ installLab }) => {
                if (active) disposeLab = installLab(model, scene);
              }).catch(reportError);
            }
          } catch (error) {
            model.scene.setError(
              error instanceof Error
                ? error.message
                : "Не удалось запустить визуализацию неба.",
            );
          }
        })
        .catch((error: unknown) => {
          if (!active) return;
          model.scene.setError(
            error instanceof Error
              ? error.message
              : "Не удалось запустить визуализацию неба.",
          );
        });

      const onKey = (event: KeyboardEvent) => {
        if ((event.target as HTMLElement).matches("input, select, textarea, button"))
          return;
        if (event.code === "Space") event.preventDefault();
        if (event.code === "Space" || event.code === "Escape")
          model.scene.handleShortcut(event.code);
      };
      window.addEventListener("keydown", onKey);
      
      return () => {
        active = false;
        disposeLab?.();
        window.removeEventListener("keydown", onKey);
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
    >
      <a class="skip-link" href="#sky-viewport">
        Перейти к интерактивному небу
      </a>
      <canvas
        ref={canvas}
        class="sky-viewport"
        id="sky-viewport"
        tabIndex={0}
        aria-label="Интерактивная сцена звёздного неба"
        aria-describedby="sky-keyboard-help"
      />
      <p id="sky-keyboard-help" class="visually-hidden">
        Нажмите клавишу со стрелкой, чтобы перемещать обзор; удерживайте Shift
        для более крупного шага. Клавиши плюс и минус меняют масштаб, пробел
        приостанавливает или продолжает время, Escape снимает выделение. Ищите
        объекты и выбирайте Солнце, Луну или Сириус в панели объектов. Мышью
        можно перетаскивать небо, прокручивать масштаб и выбирать объекты.
      </p>
      <div class="viewport-shade" aria-hidden="true" />
      <Header model={model} />
      <ObjectPanel model={model} client={!!clientRuntime} />
      <SettingsPanel model={model} />
      <div class="sky-instructions">
        <span class="instruction-mark" />
        <span>
          Стрелки — обзор<em>·</em>+/− — масштаб<em>·</em>Щёлкните объект
        </span>
      </div>
      <BottomControls model={model} />
      <SceneError model={model} />
    </main>
  );
}

export { AppSpace };
