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
  const t = (source: string) => model.i18n.translate()(source);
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
                    "Offline download interrupted. Check your connection and try again.",
                  );
              });
            });
          })
          .catch(() => {
            if (active)
              message(
                "Could not download the offline version. Check your connection and try again.",
              );
          });
      } else {
        message(
          import.meta.env.DEV
            ? "Offline download is available in the published version."
            : "This browser does not support offline launch.",
        );
      }
      void navigator.storage
        ?.persisted()
        .then((value) => {
          if (active && value)
            storage("Storage is protected from automatic eviction.");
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
        "In Chrome or Edge, open the menu → “Install app”. On iPhone/iPad: Safari → “Share” → “Add to Home Screen”. If the option is not available yet, wait for the offline download to finish.",
      );
      return;
    }
    busy(true);
    try {
      await installEvent.prompt();
      const choice = await installEvent.userChoice;
      if (choice.outcome === "accepted") message("Installation confirmed.");
      installEvent = undefined;
      canInstall(false);
    } catch {
      message("Installation is unavailable. Try the browser menu.");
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
      applyPreferences(model, value, true);
      message("Observation settings restored from file.");
    } catch {
      message(
        "Could not read settings. Choose a JSON file exported from Stellune.",
      );
    }
    if (fileInput.current) fileInput.current.value = "";
  };

  return (
    <section class="local-first" aria-label={() => t("Stellune on your device")}>
      <h3>{() => t("The sky, always with you")}</h3>
      <p>
        {() => t("Download Stellune to your device. The star catalog, planets and textures work without internet. Your location, time and observation settings are saved automatically.")} </p>
      <p
        class="offline-status"
        role="status"
        data-testid="offline-status"
        data-ready={() => String(ready())}
      >
        {() =>
          ready()
            ? online()
              ? t("Offline version ready · connected")
              : t("Working offline")
            : online()
              ? t("Preparing the offline version…")
              : t("Offline version not downloaded yet")
        }
      </p>
      <button
        class="secondary-button local-install"
        disabled={() => busy() || installed()}
        onClick={install}
      >
        {() =>
          installed()
            ? t("Stellune is installed")
            : canInstall()
              ? t("Install Stellune")
              : t("Download Stellune to your device")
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
          {() => t("Update Stellune")} </button>
        <p>
          {() => t("A new version has downloaded. Your settings will be saved and the app will restart.")} </p>
      </Show>
      <div class="local-actions">
        <button class="secondary-button" onClick={exportSettings}>
          {() => t("Export settings")} </button>
        <button
          class="secondary-button"
          onClick={() => fileInput.current?.click()}
        >
          {() => t("Import settings")} </button>
        <button
          class="secondary-button"
          disabled={busy}
          onClick={async () => {
            busy(true);
            try {
              const persistent = await navigator.storage?.persist();
              storage(
                persistent
                  ? "Storage is protected from automatic eviction."
                  : "The browser manages storage cleanup. Keep a backup of your settings.",
              );
            } catch {
              storage("Storage protection is unavailable in this browser.");
            } finally {
              busy(false);
            }
          }}
        >
          {() => t("Keep on this device")} </button>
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
                "Check complete. A new version will download automatically if available.",
              );
            } catch {
              message("Could not check for updates. Try again later.");
            } finally {
              busy(false);
            }
          }}
        >
          {() => t("Check for updates")} </button>
      </div>
      <input
        class="visually-hidden"
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        aria-label={() => t("Stellune settings file")}
        onChange={(event) => {
          void importSettings(event.currentTarget.files?.[0]);
        }}
      />
      <Show when={storage}>
        <p>{() => t(storage())}</p>
      </Show>
      <Show when={message}>
        <p role="status">{() => t(message())}</p>
      </Show>
      <p class="local-privacy">
        {() => t("Your data stays in this browser. Export settings to transfer them or keep a backup. Clearing site data removes the local version.")} </p>
    </section>
  );
}
