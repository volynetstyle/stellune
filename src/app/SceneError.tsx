import './SceneError.css';
import { Show } from '@volynets/reflex-dom';
import type { AppModel } from './model';
import { Icon } from './Icon';

export function SceneError({ model }: { model: AppModel }) {
  const t = (source: string) => model.i18n.translate()(source);
  const { error } = model.scene;

  return (
    <Show when={error}>
      <div class="scene-error" role="alert">
        <Icon name="star" size={28} />
        <h2>{() => t('Could not open the sky')}</h2>
        <p>{error}</p>
        <p>
          {() =>
            t(
              'Visualization requires a browser with WebGL 2 support and hardware acceleration enabled.',
            )
          }{' '}
        </p>
        <button class="primary-button" onClick={() => window.location.reload()}>
          {() => t('Restart')}{' '}
        </button>
      </div>
    </Show>
  );
}
