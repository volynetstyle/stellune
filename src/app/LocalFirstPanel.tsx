import {
  Show,
  useMountedEffect,
  useRef,
  useSignal,
} from "@volynets/reflex-dom";
import type { AppModel } from "./model";
import {
  applyPreferences,
  capturePreferences,
  connectPreferences,
  parsePreferences,
} from "../local/preferences";

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function LocalFirstPanel({
  model,
  client = false,
}: {
  model: AppModel;
  client?: boolean;
}) {
  const ready = useSignal(false);
  const online = useSignal(true);
  const installed = useSignal(false);
  const canInstall = useSignal(false);
  const updateReady = useSignal(false);
  const busy = useSignal(false);
  const message = useSignal("");
  const storage = useSignal("");
  const fileInput = useRef<HTMLInputElement | null>(null);
  let installEvent: InstallEvent | undefined;
  let registration: ServiceWorkerRegistration | undefined;

  if (client)
    useMountedEffect(() => {
      let active = true;
      const disposePreferences = new URLSearchParams(location.search).has("lab")
        ? () => {}
        : connectPreferences(model, message);
      const onNetwork = () => online(navigator.onLine);
      const onInstall = (event: Event) => {
        event.preventDefault();
        installEvent = event as InstallEvent;
        canInstall(true);
      };
      const onInstalled = () => {
        installed(true);
        canInstall(false);
        installEvent = undefined;
      };
      const displayMode = matchMedia("(display-mode: standalone)");
      installed(
        displayMode.matches ||
          (navigator as Navigator & { standalone?: boolean }).standalone ===
            true,
      );
      onNetwork();
      window.addEventListener("online", onNetwork);
      window.addEventListener("offline", onNetwork);
      window.addEventListener("beforeinstallprompt", onInstall);
      window.addEventListener("appinstalled", onInstalled);

      const checkReady = () => {
        const worker = navigator.serviceWorker.controller;
        if (!worker) return;
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => {
          if (active) ready(event.data.ready === true);
          channel.port1.close();
        };
        worker.postMessage({ type: "STATUS" }, [channel.port2]);
      };
      let reloadOnChange = false;
      const onController = () => {
        if (reloadOnChange) location.reload();
        else checkReady();
      };
      const onUpdateClick = () => {
        reloadOnChange = true;
      };
      window.addEventListener("stellune-apply-update", onUpdateClick);
      if (import.meta.env.PROD && "serviceWorker" in navigator) {
        navigator.serviceWorker.addEventListener(
          "controllerchange",
          onController,
        );
        void navigator.serviceWorker
          .register("/sw.js", { updateViaCache: "none" })
          .then((value) => {
            if (!active) return;
            registration = value;
            checkReady();
            updateReady(!!value.waiting);
            value.addEventListener("updatefound", () => {
              const worker = value.installing;
              worker?.addEventListener("statechange", () => {
                if (!active) return;
                if (worker.state === "installed")
                  updateReady(
                    !!value.waiting && !!navigator.serviceWorker.controller,
                  );
                if (worker.state === "redundant")
                  message(
                    "Загрузка офлайн-версии прервана. Проверьте сеть и повторите.",
                  );
              });
            });
          })
          .catch(() => {
            if (active)
              message(
                "Не удалось загрузить офлайн-версию. Проверьте сеть и повторите.",
              );
          });
      } else {
        message(
          import.meta.env.DEV
            ? "Офлайн-загрузка доступна в опубликованной версии."
            : "Этот браузер не поддерживает офлайн-запуск.",
        );
      }
      void navigator.storage
        ?.persisted()
        .then((value) => {
          if (active && value)
            storage("Хранилище защищено от автоматической очистки.");
        })
        .catch(() => {});
      return () => {
        active = false;
        disposePreferences();
        window.removeEventListener("online", onNetwork);
        window.removeEventListener("offline", onNetwork);
        window.removeEventListener("beforeinstallprompt", onInstall);
        window.removeEventListener("appinstalled", onInstalled);
        window.removeEventListener("stellune-apply-update", onUpdateClick);
        navigator.serviceWorker?.removeEventListener(
          "controllerchange",
          onController,
        );
      };
    });

  const install = async () => {
    message("");
    if (!installEvent) {
      message(
        "В Chrome или Edge откройте меню → «Установить приложение». На iPhone/iPad: Safari → «Поделиться» → «На экран Домой». Если пункта ещё нет, дождитесь загрузки офлайн-версии.",
      );
      return;
    }
    busy(true);
    try {
      await installEvent.prompt();
      const choice = await installEvent.userChoice;
      if (choice.outcome === "accepted") message("Установка подтверждена.");
      installEvent = undefined;
      canInstall(false);
    } catch {
      message("Установка недоступна. Попробуйте меню браузера.");
    } finally {
      busy(false);
    }
  };
  const exportSettings = () => {
    const blob = new Blob(
      [JSON.stringify(capturePreferences(model), null, 2)],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "stellune-observation.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importSettings = async (file?: File) => {
    if (!file) return;
    try {
      if (file.size > 65536) throw new Error();
      const value = parsePreferences(await file.text());
      if (!value) throw new Error();
      applyPreferences(model, value);
      message("Настройки наблюдения восстановлены из файла.");
    } catch {
      message(
        "Не удалось прочитать настройки. Выберите JSON-файл, экспортированный из Stellune.",
      );
    }
    if (fileInput.current) fileInput.current.value = "";
  };

  return (
    <section class="local-first" aria-label="Stellune на устройстве">
      <h3>Небо всегда с вами</h3>
      <p>
        Загрузите Stellune на устройство. Каталог звёзд, планеты и текстуры
        работают без интернета. Место, время и настройки наблюдения сохраняются
        автоматически.
      </p>
      <p
        class="offline-status"
        role="status"
        data-testid="offline-status"
        data-ready={() => String(ready())}
      >
        {() =>
          ready()
            ? online()
              ? "Офлайн-версия готова · сеть доступна"
              : "Работаем без интернета"
            : online()
              ? "Подготавливаем офлайн-версию…"
              : "Офлайн-версия ещё не загружена"
        }
      </p>
      <button
        class="secondary-button local-install"
        disabled={() => busy() || installed()}
        onClick={install}
      >
        {() =>
          installed()
            ? "Stellune установлен"
            : canInstall()
              ? "Установить Stellune"
              : "Загрузить Stellune на устройство"
        }
      </button>
      <Show when={updateReady}>
        <button
          class="secondary-button"
          onClick={() => {
            window.dispatchEvent(new Event("pagehide"));
            window.dispatchEvent(new Event("stellune-apply-update"));
            registration?.waiting?.postMessage({ type: "ACTIVATE_UPDATE" });
          }}
        >
          Обновить Stellune
        </button>
        <p>
          Новая версия загружена. Настройки сохранятся; приложение
          перезапустится.
        </p>
      </Show>
      <div class="local-actions">
        <button class="secondary-button" onClick={exportSettings}>
          Экспорт настроек
        </button>
        <button
          class="secondary-button"
          onClick={() => fileInput.current?.click()}
        >
          Импорт настроек
        </button>
        <button
          class="secondary-button"
          disabled={busy}
          onClick={async () => {
            busy(true);
            try {
              const persistent = await navigator.storage?.persist();
              storage(
                persistent
                  ? "Хранилище защищено от автоматической очистки."
                  : "Браузер управляет очисткой хранилища. Сохраните резервную копию настроек.",
              );
            } catch {
              storage("Защита хранилища недоступна в этом браузере.");
            } finally {
              busy(false);
            }
          }}
        >
          Сохранять на устройстве
        </button>
        <button
          class="secondary-button"
          disabled={() =>
            busy() ||
            !online() ||
            import.meta.env?.DEV === true ||
            (client && !("serviceWorker" in navigator))
          }
          onClick={async () => {
            busy(true);
            try {
              registration ??= await navigator.serviceWorker.register(
                "/sw.js",
                { updateViaCache: "none" },
              );
              await registration.update();
              message(
                "Проверка завершена. Новая версия загрузится автоматически, если доступна.",
              );
            } catch {
              message("Не удалось проверить обновления. Попробуйте позже.");
            } finally {
              busy(false);
            }
          }}
        >
          Проверить обновления
        </button>
      </div>
      <input
        class="visually-hidden"
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        aria-label="Файл настроек Stellune"
        onChange={(event) => {
          void importSettings(event.currentTarget.files?.[0]);
        }}
      />
      <Show when={storage}>
        <p>{storage}</p>
      </Show>
      <Show when={message}>
        <p role="status">{message}</p>
      </Show>
      <p class="local-privacy">
        Данные остаются в этом браузере. Экспортируйте настройки для переноса
        или резервной копии. Очистка данных сайта удалит локальную версию.
      </p>
    </section>
  );
}
