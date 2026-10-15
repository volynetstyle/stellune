import './ObjectPanel.css';
import { For, Show } from '@volynets/reflex-dom';
import { useAppStore } from './store/index.ts';
import { createFormatters } from './formatting.ts';
import { Icon } from './Icon.tsx';
import { LocalFirstPanel } from './LocalFirstPanel.tsx';

export function ObjectPanel({ client = false }: { client?: boolean }) {
  const model = useAppStore();
  const t = (source: string) => model.preferences.translate(source);
  const { degree, shortUtc, signedDegree, number, percent, metres } = createFormatters(
    () => model.preferences.locale,
  );
  const moon = () => model.sky.moon;
  const selected = () => model.selection.current;
  const selectedName = () => model.selection.selectedName;
  const events = () => model.sky.events;
  const observer = () => model.observer.current;
  const { change: changeLocation } = model.observer;
  const search = () => model.selection.query;
  const searchResults = () => model.selection.results;
  const { setQuery, focus } = model.selection;
  const leftOpen = () => model.panels.leftOpen;
  const { setLeftOpen } = model.panels;
  const { changeDate, setRate } = model.time;
  const { setFov } = model.camera;

  return (
    <aside
      class={() => `object-panel glass-panel ${leftOpen() ? 'is-open' : 'is-closed'}`}
      aria-label={() => t('Objects and observing conditions')}
    >
      <div class="panel-eyebrow">
        <span>{() => t('YOUR SKY')}</span>
        <button
          class="icon-button close-panel object-panel-collapse"
          aria-label={() => t('Close objects')}
          aria-expanded={() => String(leftOpen())}
          onClick={() => setLeftOpen(false)}
        >
          <Icon name="chevron" size={16} />
        </button>
      </div>
      <h2>{() => t(observer().name)}</h2>
      <p class="coordinates">
        <Icon name="location" size={13} />
        {() =>
          `${degree(observer().latitude)} · ${degree(observer().longitude)} · ${metres(observer().elevation)}`
        }
      </p>
      <div class="search-field">
        <Icon name="search" size={17} />
        <input
          type="search"
          aria-label={() => t('Find a celestial object')}
          placeholder={() => t('Star, planet or HIP…')}
          value={search}
          onInput={(event) => setQuery(event.currentTarget.value)}
        />
      </div>
      <Show when={() => search().trim().length > 0}>
        <div class="search-results" aria-label={() => t('Search results')}>
          <For
            each={searchResults}
            by={(object) => object.id}
            fallback={<p class="empty-search">{() => t('Object not found')}</p>}
          >
            {(object) => (
              <button onClick={() => focus(object.id)}>
                <span>{() => model.preferences.objectName(object.name)}</span>
                <small>
                  {() =>
                    object.kind === 'body'
                      ? t('Solar system')
                      : `${number(object.magnitude ?? 0, 2)} mag`
                  }
                </small>
                <Icon name="chevron" size={14} />
              </button>
            )}
          </For>
        </div>
      </Show>
      <div class="featured-objects">
        <button onClick={() => focus('Sun')} class="sun-object">
          <Icon name="sun" size={16} />
          {() => t('Sun')}{' '}
        </button>
        <button onClick={() => focus('Moon')}>
          <Icon name="moon" size={16} />
          {() => t('Moon')}{' '}
        </button>
        <button onClick={() => focus('star:32349')}>
          <Icon name="star" size={16} />
          {() => t('Sirius')}{' '}
        </button>
      </div>

      <section
        class="selected-object"
        aria-label={() => t('Selected object')}
        hidden={() => selected() === null}
      >
        <div class="selected-heading">
          <span class="section-label">
            {() => (selected()?.kind === 'star' ? t('STAR') : t('SOLAR SYSTEM'))}
          </span>
          <button
            class="icon-button"
            aria-label={() => t('Clear selection')}
            onClick={() => model.selection.clearSelection()}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
        <h2 aria-live="polite" aria-atomic="true">
          {selectedName}
        </h2>
        <div class="object-metrics">
          <div>
            <span>{() => t('Altitude')}</span>
            <strong class={() => ((selected()?.altitude ?? 0) >= 0 ? 'teal-text' : 'muted-text')}>
              {() => signedDegree(selected()?.altitude ?? 0)}
            </strong>
          </div>
          <div>
            <span>{() => t('Azimuth')}</span>
            <strong>{() => degree(selected()?.azimuth ?? 0)}</strong>
          </div>
          <div>
            <span>{() => t('Magnitude')}</span>
            <strong>{() => `${number(selected()?.magnitude ?? 0, 2)} mag`}</strong>
          </div>
          <div>
            <span>
              {() => (selected()?.distanceAu !== undefined ? t('Distance') : t('Declination'))}
            </span>
            <strong>
              {() =>
                selected()?.distanceAu !== undefined
                  ? `${number(selected()!.distanceAu!, 4)} ${t('AU')}`
                  : signedDegree(selected()?.dec ?? 0)
              }
            </strong>
          </div>
        </div>
        <p class="object-visibility">
          {() =>
            (selected()?.altitude ?? 0) > 0
              ? t('Above the observer’s horizon')
              : t('Currently below the horizon')
          }
        </p>
        <button class="primary-button focus-button" onClick={() => model.selection.focusSelected()}>
          <Icon name="focus" size={16} />
          {() => t('Center view')}{' '}
        </button>
        <Show when={() => selected()?.kind === 'body'}>
          <button
            class="primary-button focus-button"
            onClick={() => model.selection.zoomSelected()}
          >
            <Icon name="focus" size={16} />
            {() => t('Zoom to object')}
          </button>
        </Show>
        <Show when={() => model.camera.fov < 3}>
          <button class="primary-button focus-button" onClick={() => setFov(64)}>
            {() => t('Wide view')}
          </button>
        </Show>
      </section>

      <section class="conditions-section" aria-label={() => t('Observing conditions')}>
        <h3 class="section-label">{() => t('TONIGHT')}</h3>
        <div class="moon-condition">
          <span class="moon-orb" aria-hidden="true" />
          <div>
            <strong>{() => t(model.sky.moonPhase)}</strong>
            <span>
              {() =>
                model.preferences.translate('{percent} illuminated', {
                  percent: percent(moon()?.illumination ?? 0),
                })
              }
            </span>
          </div>
          <span class="moon-altitude">{() => signedDegree(moon()?.altitude ?? 0)}</span>
        </div>
        <div class="night-events">
          <div>
            <span>{() => t('Sunset')}</span>
            <strong>
              {() => (events()?.sunset ? shortUtc.format(events()!.sunset!) : events() ? '—' : '…')}
            </strong>
          </div>
          <div>
            <span>{() => t('Full darkness')}</span>
            <strong>
              {() =>
                events()?.darkness ? shortUtc.format(events()!.darkness!) : events() ? '—' : '…'
              }
            </strong>
          </div>
          <div>
            <span>{() => t('Sunrise')}</span>
            <strong>
              {() =>
                events()?.sunrise ? shortUtc.format(events()!.sunrise!) : events() ? '—' : '…'
              }
            </strong>
          </div>
        </div>
        <div class="event-note">{() => t('Upcoming events · UTC')}</div>
        <Show when={() => model.sky.eclipseVisibility < 0.999}>
          <div class="eclipse-notice">
            <Icon name="sun" size={16} />
            <span>
              {() => t('Sun coverage')} {() => percent(1 - model.sky.eclipseVisibility)}
            </span>
          </div>
        </Show>
      </section>
      <button
        class="eclipse-demo"
        onClick={() => {
          changeLocation({ name: 'Dallas', latitude: 32.7767, longitude: -96.797, elevation: 130 });
          changeDate(new Date('2024-04-08T18:42:00Z'));
          setRate(0);
          focus('Sun');
          setFov(3);
        }}
      >
        <Icon name="sun" size={15} />
        <span>
          {() => t('Eclipse of April 8, 2024')}
          <small>{() => t('Dallas · view the eclipse')}</small>
        </span>
        <Icon name="chevron" size={14} />
      </button>
      <details class="about-details">
        <summary>{() => t('About Stellune planetarium')}</summary>
        <p>
          {() =>
            t(
              'Stellune is an interactive map of the night sky. Choose your observing location and time to explore stars, the Moon and planets above the horizon.',
            )
          }{' '}
        </p>
        <p>
          {() =>
            t(
              'Find celestial objects, change the flow of time and adjust atmosphere, constellations and optics. The scene runs directly in your browser.',
            )
          }{' '}
        </p>
        <LocalFirstPanel client={client} />
        <p>
          {() => t('Planet maps by')}{' '}
          <a href="https://www.solarsystemscope.com/textures/" target="_blank" rel="noreferrer">
            Solar System Scope
          </a>{' '}
          (
          <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
            CC BY 4.0
          </a>
          ).
        </p>
      </details>
    </aside>
  );
}
