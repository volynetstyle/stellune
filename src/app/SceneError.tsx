import './SceneError.css';
import { Show } from '@volynets/reflex-dom';
import { useAppStore } from './store/index.ts';
import { Icon } from './Icon.tsx';

export function SceneError() {
  const model = useAppStore();
  const t = (source: string) => model.preferences.translate(source);
  const error = () => model.sceneController.error;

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
