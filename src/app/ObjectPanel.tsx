import { For, Show } from "@volynets/reflex-dom";
import type { AppModel } from "./model";
import { degree, shortUtc, signedDegree } from "./formatting";
import { Icon } from "./Icon";
import { LocalFirstPanel } from "./LocalFirstPanel";

export function ObjectPanel({ model, client = false }: { model: AppModel; client?: boolean }) {
  const { snapshot, moon, selected, selectedName, events } = model.sky;
  const { current: observer, change: changeLocation } = model.observer;
  const { query: search, setQuery, results: searchResults, focus } = model.search;
  const { leftOpen, setLeftOpen } = model.panels;
  const { changeDate, setRate } = model.time;
  const { setFov } = model.scene;

  return (
    <aside
      class={() => `object-panel glass-panel ${leftOpen() ? "is-open" : "is-closed"}`}
      aria-label="Объекты и условия наблюдения"
    >
      <div class="panel-eyebrow">
        <span>ВАШЕ НЕБО</span>
        <button
          class="icon-button close-panel mobile-only"
          aria-label="Закрыть объекты"
          onClick={() => setLeftOpen(false)}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
      <h2>{() => observer().name}</h2>
      <p class="coordinates">
        <Icon name="location" size={13} />
        {() =>
          `${degree(observer().latitude)} · ${degree(observer().longitude)} · ${observer().elevation} м`
        }
      </p>
      <div class="search-field">
        <Icon name="search" size={17} />
        <input
          type="search"
          aria-label="Найти небесный объект"
          placeholder="Звезда, планета или HIP…"
          value={search}
          onInput={(event) => setQuery(event.currentTarget.value)}
        />
      </div>
      <Show when={() => search().trim().length > 0}>
        <div class="search-results" aria-label="Результаты поиска">
          <For
            each={searchResults}
            by={(object) => object.id}
            fallback={<p class="empty-search">Объект не найден</p>}
          >
            {(object) => (
              <button onClick={() => focus(object.id)}>
                <span>{object.name}</span>
                <small>
                  {object.kind === "body"
                    ? "Солнечная система"
                    : `${object.magnitude?.toFixed(2)} mag`}
                </small>
                <Icon name="chevron" size={14} />
              </button>
            )}
          </For>
        </div>
      </Show>
      <div class="featured-objects">
        <button onClick={() => focus("Sun")} class="sun-object">
          <Icon name="sun" size={16} />
          Солнце
        </button>
        <button onClick={() => focus("Moon")}>
          <Icon name="moon" size={16} />
          Луна
        </button>
        <button onClick={() => focus("star:32349")}>
          <Icon name="star" size={16} />
          Сириус
        </button>
      </div>

      <section class="selected-object" aria-label="Выбранный объект" hidden={() => selected() === null}>
        <div class="selected-heading">
          <span class="section-label">
            {() => (selected()?.kind === "star" ? "ЗВЕЗДА" : "СОЛНЕЧНАЯ СИСТЕМА")}
          </span>
          <button
            class="icon-button"
            aria-label="Снять выделение"
            onClick={() => model.scene.clearSelection()}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
        <h2 aria-live="polite" aria-atomic="true">{selectedName}</h2>
        <div class="object-metrics">
          <div>
            <span>Высота</span>
            <strong
              class={() => (selected()?.altitude ?? 0) >= 0 ? "teal-text" : "muted-text"}
            >
              {() => signedDegree(selected()?.altitude ?? 0)}
            </strong>
          </div>
          <div>
            <span>Азимут</span>
            <strong>{() => degree(selected()?.azimuth ?? 0)}</strong>
          </div>
          <div>
            <span>Блеск</span>
            <strong>{() => `${selected()?.magnitude.toFixed(2)} mag`}</strong>
          </div>
          <div>
            <span>
              {() => selected()?.distanceAu !== undefined ? "Расстояние" : "Склонение"}
            </span>
            <strong>
              {() =>
                selected()?.distanceAu !== undefined
                  ? `${selected()!.distanceAu!.toFixed(4)} а.е.`
                  : signedDegree(selected()?.dec ?? 0)
              }
            </strong>
          </div>
        </div>
        <p class="object-visibility">
          {() => (selected()?.altitude ?? 0) > 0 ? "Над горизонтом наблюдателя" : "Сейчас ниже горизонта"}
        </p>
        <button
          class="primary-button focus-button"
          onClick={() => model.scene.focusSelected()}
        >
          <Icon name="focus" size={16} />В центр
        </button>
      </section>

      <section class="conditions-section" aria-label="Условия наблюдения">
        <h3 class="section-label">ЭТОЙ НОЧЬЮ</h3>
        <div class="moon-condition">
          <span class="moon-orb" aria-hidden="true" />
          <div>
            <strong>{() => snapshot()?.moonPhase ?? "Фаза Луны"}</strong>
            <span>{() => `Освещено ${Math.round((moon()?.illumination ?? 0) * 100)}% диска`}</span>
          </div>
          <span class="moon-altitude">{() => signedDegree(moon()?.altitude ?? 0)}</span>
        </div>
        <div class="night-events">
          <div>
            <span>Закат</span>
            <strong>
              {() => events()?.sunset ? shortUtc.format(events()!.sunset!) : events() ? "—" : "…"}
            </strong>
          </div>
          <div>
            <span>Полная темнота</span>
            <strong>
              {() => events()?.darkness ? shortUtc.format(events()!.darkness!) : events() ? "—" : "…"}
            </strong>
          </div>
          <div>
            <span>Восход</span>
            <strong>
              {() => events()?.sunrise ? shortUtc.format(events()!.sunrise!) : events() ? "—" : "…"}
            </strong>
          </div>
        </div>
        <div class="event-note">Ближайшие события · UTC</div>
        <Show when={() => (snapshot()?.eclipseVisibility ?? 1) < 0.999}>
          <div class="eclipse-notice">
            <Icon name="sun" size={16} />
            <span>
              Покрытие Солнца{" "}
              {() => `${((1 - (snapshot()?.eclipseVisibility ?? 1)) * 100).toFixed(1)}%`}
            </span>
          </div>
        </Show>
      </section>
      <button
        class="eclipse-demo"
        onClick={() => {
          changeLocation({ name: "Даллас", latitude: 32.7767, longitude: -96.797, elevation: 130 });
          changeDate(new Date("2024-04-08T18:42:00Z"));
          setRate(0);
          focus("Sun");
          setFov(3);
        }}
      >
        <Icon name="sun" size={15} />
        <span>
          Затмение 8 апреля 2024<small>Даллас · перейти к наблюдению</small>
        </span>
        <Icon name="chevron" size={14} />
      </button>
      <details class="about-details">
        <summary>О планетарии Stellune</summary>
        <p>
          Stellune — интерактивная карта звёздного неба. Выберите место и время наблюдения,
          чтобы изучить положение звёзд, Луны и планет над горизонтом.
        </p>
        <p>
          Ищите небесные объекты, меняйте скорость времени и настраивайте атмосферу,
          созвездия и оптику. Сцена строится прямо в браузере.
        </p>
        <LocalFirstPanel model={model} client={client} />
      </details>
    </aside>
  );
}
