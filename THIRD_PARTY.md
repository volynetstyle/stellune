# Источники и лицензии

Лицензия MIT проекта Stellune относится к коду приложения. Данные и изображения сохраняют лицензии своих авторов.

## Звёздный каталог HYG

`src/data/stars.json` — производный каталог из **HYG Stellar Database v3.8**, автор **David Nash / Astronexus**. Исходный файл: [hyg_v38.csv.gz](https://github.com/astronexus/HYG-Database/blob/main/hyg/v3/hyg_v38.csv.gz). Исходный репозиторий перенесён в [Codeberg](https://codeberg.org/astronexus/hyg); зафиксированный импорт Stellune использует архив версии 3.8 на GitHub.

Лицензия: [Creative Commons Attribution–ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/), как указано в [LICENSE каталога](https://github.com/astronexus/HYG-Database/blob/main/LICENSE). Производный файл данных распространяется на тех же условиях.

Изменения: оставлены 8 870 звёзд с идентификатором HIP и видимой звёздной величиной не более 6,5; строки отсортированы по величине и преобразованы в компактный JSON. Сохранены HIP, прямое восхождение в часах, склонение в градусах, звёздная величина, цветовой индекс B−V, имя, `pmra` и `pmdec` в миллисекундах дуги в год. При отсутствии цветового индекса используется 0,65; отсутствие собственного движения представлено нулём. Имя берётся из `proper`, затем Bayer/Flamsteed, затем HIP. Скрипт преобразования: `scripts/build-catalog.mjs`.

## Линии западных созвездий Stellarium

`src/data/constellations.json` — производные данные **Western sky culture**, автор **Stellarium's team**, из [stellarium-skycultures/western/index.json](https://github.com/Stellarium/stellarium-skycultures/blob/master/western/index.json).

В [описании культуры](https://github.com/Stellarium/stellarium-skycultures/blob/master/western/description.md#license) текст и данные обозначены **CC BY-SA** без номера версии. Stellune сохраняет это обозначение и атрибуцию для производного файла; лицензия кода приложения не заменяет лицензию этих данных. Иллюстрации Johan Meuris, указанные в том же источнике под Free Art License, в проект не включены.

Изменения: из 88 записей оставлены названия и цепочки HIP, задающие линии; остальные поля и изображения исключены. Скрипт: `scripts/fetch-sky-data.mjs`. Отображение сегмента зависит от наличия обеих звёзд в локальном ограниченном каталоге.

## Карта Луны NASA

`public/textures/moon.jpg` — цветовая карта 2025 года из **CGI Moon Kit**, [NASA's Scientific Visualization Studio](https://svs.gsfc.nasa.gov/4720/), визуализатор **Ernie Wright (USRA)**. Исходные данные: **Lunar Reconnaissance Orbiter Camera (LROC), NASA / Arizona State University**, полярное дополнение из LOLA. Исходное изображение: [lroc_color_2k.jpg](https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_2k.jpg). При подготовке локального файла использовано [зеркало карты в проекте COSMOS](https://github.com/sudoaanish/COSMOS/blob/master/assets/textures/moon-lroc-2k.jpg), поскольку сервер NASA был недоступен; скрипт сначала обращается к NASA.

Изображение сохранено локально без изменения пикселей. Использование — согласно [NASA Images and Media Guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/); NASA не выступает спонсором проекта. Автор источника рекомендует эту обработанную цветовую карту для визуализации; она не является научно калиброванной картой отражательной способности.

## Спектральные данные CIE и атмосферы

`src/data/CIE_xyz_1931_2deg.csv` — CIE 1931 colour-matching functions, 2 degree observer, DOI [10.25039/CIE.DS.xvudnb9b](https://doi.org/10.25039/CIE.DS.xvudnb9b). `src/data/CIE_sle_scotopic.csv` — CIE spectral luminous efficiency for scotopic vision, DOI [10.25039/CIE.DS.gr6w4b5g](https://doi.org/10.25039/CIE.DS.gr6w4b5g). Автор: International Commission on Illumination (CIE). Оба набора распространяются по [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), согласно официальным metadata. `src/data/cie-response.json` — производная таблица: выбран диапазон 380–780 nm и объединены XYZ/scotopic columns. Этот файл сохраняет CC BY-SA 4.0; script `scripts/build-cie.mjs` проверяет исходные SHA-256 и воспроизводит преобразование.

Ozone cross-section bins Bremen 233 K и solar ETR bins ASTM G-173 взяты из [Eric Bruneton's atmospheric demo reference dataset](https://github.com/ebruneton/precomputed_atmospheric_scattering/blob/master/atmosphere/demo/demo.cc). Attribution: Copyright (c) 2017 Eric Bruneton. Исходная реализация опубликована по BSD-3-Clause; полный notice сохранён в [src/data/atmosphere-reference-LICENSE.txt](src/data/atmosphere-reference-LICENSE.txt). Stellune использует числовые reference data, а equations/shaders реализует самостоятельно. Solar данные не выдаются за TSIS-1, lunar baseline — за ROLO, synthetic CAMS/ERA5 fixtures — за реальные наблюдения. Полное описание provenance и приближений: [docs/spectral-atmosphere.md](docs/spectral-atmosphere.md).

## Библиотеки и прежние reference-модели

Математические модели освещения (Schaefer/Krisciunas, Preetham/Perez, Jensen и Lommel–Seeliger) и визуальные фото-ориентиры перечислены в [docs/lighting.md](docs/lighting.md). Реализация уравнений принадлежит Stellune; файлы кода или шейдеров Stellarium Web Engine не включены. Фотографии APOD используются только для локального обзора и сохраняют права своих авторов; в приложение не поставляются.

| Компонент | Автор / проект | Лицензия |
| --- | --- | --- |
| `@volynets/reflex-dom` | [Andrii Volynets / Reflex](https://github.com/volynetstyle/Reflex) | MIT |
| `astronomy-engine` | [Donald Cross](https://github.com/cosinekitty/astronomy) | MIT |
| `three` | [three.js contributors](https://github.com/mrdoob/three.js) | MIT |
| Vite | [Vite contributors](https://github.com/vitejs/vite) | MIT |
| TypeScript | [Microsoft](https://github.com/microsoft/TypeScript) | Apache-2.0 |
| Playwright | [Microsoft](https://github.com/microsoft/playwright) | Apache-2.0 |

Полные лицензии библиотек поставляются с установленными пакетами. Версии зависимостей зафиксированы в `pnpm-lock.yaml`.
