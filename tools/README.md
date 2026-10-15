# Инструменты Stellune

Все поддерживаемые инструменты разработки находятся здесь. Запускайте их через
команды package.json или задачи Pixi. На Node.js 22 команды включают
`--experimental-strip-types`: общие функции инструментов написаны на TypeScript.

| Команда | Назначение | Реализация |
| --- | --- | --- |
| `pnpm startup:data` | Подготовить спектральную фотометрию неба и звёзд | `build-startup-data.mts` |
| `pnpm catalog` | Загрузить и преобразовать HYG | `build-catalog.mjs` |
| `pnpm data:cie` | Проверить SHA-256 исходных CIE CSV и собрать response table | `build-cie.mjs` |
| `pnpm data:sky` | Загрузить созвездия и лунную текстуру | `fetch-sky-data.mjs` |
| `pnpm planetary:import <recipe.json>` | Импортировать физический растр с метаданными | `import-planetary-data.mts` |
| `pnpm planetary:textures` | Подготовить уровни визуальных карт планет | `import-planet-textures.mts` |
| `pnpm gallery` | Собрать HTML из существующих снимков `artifacts/sky` | `build-sky-gallery.mjs` |
| `pnpm lint:glsl` | Проверить синтаксис шейдеров | `lint-glsl.mjs` |
| `pnpm tools:typecheck` | Проверить типы TS-инструментов и общих функций | `tsconfig.tools.json` |

`lib/project.ts` задаёт корень проекта, запись файлов с созданием каталога и
SHA-256. Генераторы и загрузчики используют пути относительно проекта,
независимо от текущего рабочего каталога. Пути `input` и `output` в рецептах
импорта по-прежнему отсчитываются от файла рецепта.

`lib/http.ts` проверяет HTTP-ответы и применяет таймаут вызывающего инструмента.
Загрузка удалённых наборов запускается отдельной командой, а не при обычной сборке.

`testing/` содержит браузерные профили и выбор тестового сервера. Импорт текстур
и тесты используют Chromium из Playwright либо явный `STELLUNE_CHROMIUM_PATH`.
`PLAYWRIGHT_BROWSERS_PATH` сохраняет обычный выбор каталога браузеров; Pixi
задаёт `.pixi/playwright`.

`vite.ts` содержит плагины локального SSR, offline-сборки и preview.
`offline-worker.js` — шаблон service worker; сборка заполняет список ресурсов
и версию. `prettier-glsl-fragments.mjs` форматирует фрагменты шейдеров.
Корневые конфигурационные файлы подключают эти реализации.

Чистые примитивы приложения находятся в `src/core/`. Они не импортируют Node.js,
Playwright или инструменты сборки. `src/adapters/three/` содержит преобразования
координат, освобождение ресурсов и сохранение состояния рендерера; чистая
математика не зависит от Three.js.

`.tools/` остаётся игнорируемым каталогом локальных бинарных программ, например
Pixi. Исходники инструментов находятся в версионируемом `tools/`.

Для проверки проекций и свободной камеры независимо от компилятора Store есть
отдельный стенд:

```sh
node node_modules/typescript/bin/tsc -p tools/testing/projection.tsconfig.json
node node_modules/@playwright/test/cli.js test --config tools/testing/projection.playwright.config.ts --project=desktop-chromium
node node_modules/vite/bin/vite.js build --config tools/testing/projection.vite.config.ts
```

Он использует порт 5175 и собственный кеш `.cache/vite-projection`. HTML-стенд
подключает те же модули камеры, геометрии, оптики и шейдеров, что приложение.
Полные сценарии с настройками, подписями и picking остаются в основном
`tests/e2e/projection.spec.ts` и запускаются обычным Playwright-конфигом.

## Архитектурные проверки

`pnpm architecture:check` проверяет граф импортов и циклы, включая типы.
`pnpm architecture:report` сохраняет JSON в `artifacts/architecture/`.
`pnpm headless:typecheck` компилирует вычислительное ядро с ES2022 без DOM.
`pnpm data:provenance` проверяет байты данных по реестру; после проверки
намеренных изменений `--update` обновляет SHA-256. Эти проверки включены в CI.

Для compiler API инструменты используют официальный TypeScript 6 compatibility
package; команда `tsc` использует TypeScript 7 через alias `@typescript/native`.
