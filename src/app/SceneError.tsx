import { Show } from "@volynets/reflex-dom";
import type { AppModel } from "./model";
import { Icon } from "./Icon";

export function SceneError({ model }: { model: AppModel }) {
  const { error } = model.scene;

  return (
    <Show when={error}>
      <div class="scene-error" role="alert">
        <Icon name="star" size={28} />
        <h2>Не удалось открыть небо</h2>
        <p>{error}</p>
        <p>
          Для визуализации нужен браузер с поддержкой WebGL 2 и включённым
          аппаратным ускорением.
        </p>
        <button class="primary-button" onClick={() => window.location.reload()}>
          Перезапустить
        </button>
      </div>
    </Show>
  );
}
