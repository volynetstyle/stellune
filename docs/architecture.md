# Архитектура Stellune

Stellune — модульный монолит: научные алгоритмы и headless-наблюдение можно
использовать отдельно от приложения Reflex и WebGL. Математический смысл модели
задают научные контракты; CPU solver и GPU-проход могут реализовывать одну модель
разными численными методами.

## Разделение ответственности

| Подсистема | Содержимое | Разрешённые внутренние зависимости |
| --- | --- | --- |
| `core` | Числа, векторы, единицы, соглашения о координатах, копирование DTO | `core` |
| `science` | Астрономия, радиометрия, атмосфера, оптика, зрение, поверхности, кольца, эталонный перенос | `core`, `science`, данные и их схемы |
| `observation` | Входные физические условия, среда, интерполяция наблюдений, геометрия/поток/видимость | `core`, `science`, `data`, `observation` |
| `projection` | Прямое/обратное отображение, якоря камеры, дифференциалы и сертификаты | `core`, `projection` |
| `data` | Каталоги, таблицы, схемы, локализация, реестр происхождения | `data` |
| `adapters` | SPK/PCK/LSK, FITS/TIFF/raw, offline-атмосфера, преобразования Three.js | `core`, `science`, `projection`, `data`, `adapters` |
| `infrastructure` | Доступ к ресурсам, очереди, manifests и offline providers | `core`, `science`, `data`, `adapters`, `infrastructure` |
| `rendering` | WebGL, GPU-поля и passes, шейдеры, PSF sampling, Three.js camera | Научные/наблюдательные DTO, `core`, `projection`, `data`, графические адаптеры |
| `runtime` | Композиция, часы, версии, sampling, применение ресурсов, lifecycle | Все перечисленные подсистемы; без `app` и `server` |
| `app` | Reflex stores, команды, панели и DOM | Публичные runtime API и словари локализации |
| `server` | SSR shell и адаптер HTTP | `app`, публичные контракты, локализация и инфраструктура |

Научный код не импортирует resource queue, Three.js, framework или browser API.
Радиометрические примитивы дополнительно защищены от зависимостей на модели
планет и атмосферу. UI не обращается к внутренностям simulation или renderer.
Чистые алгоритмы вызывают друг друга напрямую внутри разрешённых зависимостей.

Фактическую политику определяет
[`tools/architecture/dependencies.ts`](../tools/architecture/dependencies.ts).
Проверяются обычные и динамические импорты, `export from`, `import type`,
`typeof import`, пути TypeScript и циклы, состоящие только из типов.
Неразрешённые относительные импорты также приводят к ошибке.

```mermaid
flowchart TD
  UI[app: команды и настройки] --> RT[runtime: время, lifecycle, версии]
  RT --> OBS[observation: физический контекст и snapshot]
  OBS --> SCI[science: геометрия, спектры, перенос]
  RT --> RES[infrastructure + adapters: ресурсы и декодирование]
  RES --> RT
  RT --> GPU[rendering: GPU-поля, passes, display]
  GPU --> PROJ[projection: математические отображения]
  GPU --> OBS
  SCI --> CORE[core: единицы и численные примитивы]
  PROJ --> CORE
```

Диаграмма показывает передачу данных, включая завершение асинхронных запросов.
Разрешённые импорты задаёт таблица, а не обратные стрелки событий.

## Контекст и результат наблюдения

`ObservationContext` содержит POSIX UTC, копию положения наблюдателя,
`HOR-EUS`, флаг рефракции и физическую среду. Экспозиции, камеры, размеров
экрана, framebuffer и текстур в нём нет. `ObservationSnapshot` связывает этот
контекст с материализованным `ObservationFrame`, версиями продуктов, возрастом
эфемерид и происхождением входов.

Контекст и оболочки snapshot заморожены. Вложенные численные DTO передаются
потребителям для чтения; legacy `Date` внутри кадра сохраняет обычную семантику
JavaScript. Каноническое время snapshot — `context.utcUnixMs`, а не изменяемый
объект `Date`. Среду следует создавать через `createObservationEnvironment`,
который валидирует и копирует спектры. Замена среды передаётся новым объектом.

```ts
import {
  createObservationRuntime,
  createObservationEnvironment,
} from '../src/runtime/headless.ts';

const simulation = createObservationRuntime();
const environment = createObservationEnvironment();
const snapshot = simulation.evaluate(
  new Date('2026-10-24T14:50:00Z'),
  { name: 'Kyiv', latitude: 50.4501, longitude: 30.5234, elevation: 179 },
  true,
  environment,
);

console.log(snapshot.frame.radiators, snapshot.accuracy, snapshot.provenance);
simulation.dispose();
```

Этот entry point загружается в Node с `--experimental-strip-types` и проходит
`tsconfig.headless.json` с `lib: ["ES2022"]`, без DOM, WebGL и Node ambient types.
Пример использует стандартную среду; browser composition дополнительно привязывает
`atmosphere.observerAltitudeKm` к высоте наблюдателя.

`observe()` остаётся точной функцией для заданного момента без runtime-кэша.
`createObservationSampler()` сохраняет прежнюю политику: эфемериды переиспользуются
менее одной секунды модельного времени, локальная ориентация пересчитывается при
каждом новом моменте. Возраст публикуется явно. Он не является доказанной
границей угловой ошибки.

## Владение состоянием и инвалидация

Часы находятся в `runtime/state/clock.ts`. Web composition
`runtime/createStellariumScene.ts` владеет камерой, animation loop и связью
с подсистемами. Headless runtime владеет sampler, версиями и принятыми копиями
планетарных assets. UI хранит пользовательское состояние и отправляет команды
через `runtime/api.ts`; renderer получает согласованные численные результаты.

| Изменение | Реакция |
| --- | --- |
| Камера, FOV, проекция, экспозиция | Не меняют физический контекст и версии эфемерид; обновляют представление и соответствующие GPU/display caches |
| Новое время внутри sampling interval | Новая геометрия и snapshot, те же sampled эфемериды; возраст указан в metadata |
| Шаг времени от одной секунды или новый наблюдатель | Новые эфемериды и геометрия |
| Новая среда | Новый контекст, environment revision, пропускание/освещение; эфемериды переиспользуются |
| SPICE или физический asset на той же дате | Resource revision и принудительное обновление наблюдения, включая эфемериды, как в исходной политике |
| Загруженное поле планеты | Runtime объединяет его с актуальным asset и принимает новую версию; renderer загружает принятые данные на GPU |
| Dispose или отмена запроса | Поздний результат не принимается; render objects освобождают GPU-ресурсы, runtime освобождает свои кэши |

`createPlanetaryResources` сохраняет приоритет явно заданной карты высот.
Поздняя загрузка объединяется с последним принятым asset. Renderer не загружает
физические данные самостоятельно: ему передаётся `PlanetaryResourceProvider`.
Без provider самостоятельный GPU backend работает с уже переданным asset.
Общие manifests и очередь доступа принадлежат инфраструктуре; abort controllers,
повторные попытки и время жизни render objects остаются привязаны к сцене.

`scene.observationSnapshot()` предоставляет текущий физический snapshot;
`?lab=sky` открывает его как `window.__stelluneLab.observation()`.
Полевая экспозиция и source transmission сохраняют отдельные существующие кэши.
Дополнительный реактивный runtime внутри renderer не создаётся.

Ключ PSF учитывает aspect только в certified-проекции, где меняется центральный
угловой масштаб. В perspective/stereographic изменение одной ширины сохраняет
PSF; изменение высоты, FOV, оптики или проекции пересобирает её. Эти зависимости
проверяют browser resize tests.

## Научные соглашения и проверка моделей

Единицы и шкалы времени находятся в `core/units`, соглашения об осях —
в `core/coordinates/conventions.ts`. Локальная радиометрия использует
East/Up/South, а независимая математика камеры — East/North/Up. Преобразование
на границе Three.js остаётся явным. Метка `TDB` не выполняет конверсию из UTC;
LSK adapter предоставляет её через контракт `EphemerisProvider`.

В `science/models/contracts.ts` зафиксированы входы, выходы, единицы,
приближения и реализации основных моделей. Например, multiple-scattering LUT
содержит ответ в `sr^-1` на единичную irradiance; итоговая radiance получается
после умножения на спектр источника. У CPU reference и GPU нет искусственно
одинакового API. Их сравнивают в общем физическом пространстве.

Существующие дифференциальные проверки используют абсолютную ошибку
transmittance `0.002` и относительную ошибку multiple-scattering closure `0.08`
на перечисленных fixtures. Это acceptance limits конкретных проверок, а не
глобальные оценки точности. Инварианты, аналитические случаи, независимые
reference-модели и сертификат проекции сохраняются отдельно от визуального обзора.

## Происхождение данных

`data/provenance/registry.json` фиксирует девять локальных наборов и kernels:
источник, лицензионное обозначение, единицы, frame, преобразование и SHA-256.
Неизвестная исходная процедура извлечения PCK явно отмечена как неизвестная.
`pnpm data:provenance` проверяет реальные байты. При намеренном изменении данных
сначала проверяют metadata, затем выполняют `pnpm data:provenance --update`.

Snapshot перечисляет используемые базовые таблицы, реальные providers,
происхождение assets и их допущения. SPICE loader вычисляет SHA-256 реально
загруженных SPK/PCK/LSK. У внешнего provider без fingerprint публикуется
`sha256: null`. Импорт численных планетарных полей также записывает SHA-256
исходного файла; обработанная визуальная RGB-карта не получает физический смысл
reflectance. Атмосферные наблюдения сохраняют свой отдельный provenance schema.

## Миграция и воспроизводимая проверка

Исходный граф содержал 131 TypeScript-модуль, 526 внутренних импортов и два цикла
типов: `analyticBodies ↔ planetaryBodies` и `commands ↔ optics`. Runtime-циклов
не было. До переносов прошёл 121 unit test и были сняты 13 Chromium sky scenarios.
Численные snapshots сохранены в `research/baselines/observations-before-migration.json`;
исходная ревизия и графовые показатели — в соседнем baseline JSON.

Эталоны сравнивают координаты, физические положения, матрицы, фотометрию и
видимость. Допуск `1e-12 * max(1, abs(reference))` учитывает roundoff между
Chromium и Node; он не заменяет научные acceptance limits. Исходные screenshots
не объявлены утверждёнными pixel baselines.

Старые `src/engine`, `src/shared` и `src/scene` заменены подсистемами с явной
ответственностью. Alias `@engine` удалён из TypeScript, Vite и SSR. Точка входа
независимо загружает renderer, события ночи и каталог через `runtime/client.ts`,
сохраняя отложенные chunks и offline/SSR поведение. `JThreeSX/README.md` сохранён
как описание собственного Reflex adapter; исполняемого стороннего кода там не было.

```sh
pnpm architecture:check
pnpm architecture:report
pnpm data:provenance
pnpm headless:typecheck
pnpm check
pnpm build
pnpm exec playwright test tests/smoke tests/e2e tests/visual --project=desktop-chromium
```

CI выполняет проверки границ, provenance и headless-компиляцию вместе с прежними
линтерами, численными, browser и offline tests. Для ESLint установлен официальный
совместимый TypeScript 6 API; `tsc` по-прежнему использует TypeScript 7.

Production SSR также собирается через Reflex transform в `dist/_worker.js`.
Это устраняет вызов compile-time `createStore` при исполнении Pages Function.
Подробности — в [описании сборки и hosting](deployment.md).

Проверка миграции 15 октября 2026: `pnpm check` (144 теста), production build,
46 desktop Chromium smoke/E2E/visual scenarios, 6 production/offline scenarios
и 4 проверки lighting/resize прошли. Все 37 GLSL-файлов сохранены без изменения
содержимого. В 13 browser snapshots численные параметры тел совпали точно.
В 12 изображениях максимальная RGB-разница составляет один уровень или ноль;
в дневном кадре 36 пикселей отличаются больше чем на один уровень, максимум — 6
из 255. Снимки делались после одинакового ожидания адаптации, но не являются
детерминированным pixel oracle. Локальные отчёты и screenshots находятся в
`artifacts/architecture-migration/` и `artifacts/sky/`.

`tests/` сохраняет существующие имена и browser fixtures, чтобы переносы тестов
не смешивались с изменением их смысла. CPU/GPU differential tests, certificate
checks, integration, visual и performance suites остаются отдельными командами.
Генерируемые отчёты находятся в игнорируемом `artifacts/`, локальные временные
файлы — в `.tmp/`, а версионируемые численные baseline — в `research/baselines/`.
