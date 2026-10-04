# Статическая генерация и размер сборки

В проекте одна HTML-страница: `/`, с английским и украинским интерфейсом.
Её интерфейс и метаданные не требуют рендеринга на каждый запрос. WebGL,
положение небесных тел, время наблюдения и пользовательские настройки работают
в браузере и остаются динамическими.

Production-сборка генерирует `index.html`, `page-en.html`, `page-uk.html` и
совместимые офлайн-страницы. Pages Function выбирает готовый `page-*` через
`env.ASSETS.fetch`: URL `lang`, затем cookie, затем `Accept-Language`.
Функция больше не импортирует JSX-рендерер, модель приложения и каталог переводов.
HTML отдаётся потоком с сохранением ETag; ответ выбора языка имеет
`Vary: Accept-Language, Cookie` и `Cache-Control: private, no-cache`.
Preview-деплои и внутренние HTML-файлы закрыты от индексации.

Гидратация использует дату из HTML, чтобы сохранить согласованность разметки.
После монтирования приложение пересчитывает текущий день и начинает с 22:00
по Киеву, включая переходы на летнее время. Это применяется и к офлайн-запуску.
Без JavaScript дата в HTML соответствует дате сборки.
SSR сохранён только в dev-сервере для быстрой разработки; `vite preview`
выдаёт готовые локализованные страницы.

В `vite.config.ts` явно включены минификация JavaScript через Oxc, CSS через
Lightning CSS и tree shaking через Rolldown. Vite 8 уже включал их по умолчанию;
сами эти настройки не объясняют уменьшение размера. Three.js подключается через
его экспортируемые исходные ESM-модули, а GLSL приложения и Three.js очищается
от комментариев, отступов и пустых строк только в production. Переводы строк
сохраняются для директив препроцессора и соединения фрагментов шейдеров.
Побочные эффекты модулей не отключаются глобально.

Замер на установленных зависимостях, Vite 8.0.13, размеры в десятичных КБ:

| Модуль | До | После | gzip до | gzip после |
| --- | ---: | ---: | ---: | ---: |
| Three.js | 543,66 | 522,08 | 134,97 | 129,32 |
| Сцена | 45,18 | 44,02 | 16,13 | 15,63 |
| Начальный JS | 116,22 | 116,26 | 38,43 | 38,57 |
| Каталог звёзд | 559,34 | 559,34 | 241,44 | 241,44 |

Суммарный JS сократился примерно на 22,7 КБ, gzip — на 6 КБ.
Каталог остаётся отдельным загружаемым модулем: удалять его записи или округлять
астрономические данные ради размера не требуется. Three.js и каталог всё ещё
превышают 500 КБ до gzip, поэтому предупреждение Vite остаётся актуальным.

Проверки: TypeScript приложения и тестов, unit-тесты, Playwright на production
preview для запуска WebGL, обновления даты, языка и управления временем;
офлайн-сценарии проверяются через `playwright.offline.config.ts`.

Справочники: [настройки сборки Vite](https://vite.dev/config/build-options),
[Pages Functions API](https://developers.cloudflare.com/pages/functions/api-reference/).

## Subsequent atmosphere work

The optimization measurements above refer to the SSG/minification change before the new GPU atmosphere. With twilight, GPU metering, screen dithering, density handling and human-vision corrections added, the scene chunk is approximately 53.4 kB (18.7 kB gzip), initial JS is 116.95 kB (38.81 kB gzip), and Three.js remains 522.08 kB (129.32 kB gzip). These additions are application functionality, so the earlier savings should not be interpreted as the current whole-build delta.
