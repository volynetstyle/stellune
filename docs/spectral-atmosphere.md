# Спектральная атмосфера и офлайн-данные

Production backend строится по цепочке:

```text
World / ephemerides -> spectral sources
offline files -> adapter -> AtmosphericObservation -> reconstruction -> AtmosphereOpticalState
sources + optical state -> transmittance -> isotropic multiple scattering -> spectral SkyView
SkyView XYZ + scotopic luminance -> field adaptation / visibility -> display
```

Schaefer/Perez больше не определяют production radiance. `scene/sky.ts::createLegacyAtmosphere()` и `sky-model.glsl` сохранены как исторический reference; его тесты проверяют старые уравнения отдельно от нового backend. Описание старого рендера: [lighting.md](lighting.md).

## Физические величины

| Величина                                    | Единица / convention                                           |
| ------------------------------------------- | -------------------------------------------------------------- |
| Длины волн                                  | 380, 410, 440, 470, 500, 530, 560, 590, 620, 660, 720, 780 nm  |
| Спектральный поток источника                | W m⁻² nm⁻¹                                                     |
| Спектральная radiance                       | W m⁻² sr⁻¹ nm⁻¹                                                |
| Путь и высота                               | km; радиус Земли 6371 km, верх атмосферы 100 km                |
| Extinction / scattering / absorption        | km⁻¹                                                           |
| AOD / optical depth / transmission / albedo | Безразмерные                                                   |
| Озон                                        | DU, 1 DU = 2.687×10²⁰ molecules m⁻²                            |
| XYZ в SkyView                               | CIE radiometric integrals, W m⁻² sr⁻¹; Y×683 = photopic cd m⁻² |
| Четвёртый канал SkyView                     | Scotopic cd m⁻², 1700 ∫LλV′(λ)dλ                               |

Сетка включает границы [380,780] nm; веса трапеций суммируются в 400 nm. Три RGBA-текстуры содержат 12 независимых длин волн. RGB появляется после интеграции спектра по CIE, а не используется как спектр.

`AtmosphereOpticalState` задаёт давление и температуру на **референсной поверхности уровня моря**, AOD550, Ångström-показатель, aerosol scale height, single-scattering albedo, asymmetry, ozone DU, observer altitude и spectral ground albedo. SSA и asymmetry допускают как постоянные, так и спектральные поля. `AerosolOpticalState` даёт каноническое спектральное представление этих полей. Входные значения копируются и проверяются; `extinction550Magnitude()` — derived diagnostic, не независимый input.

Rayleigh использует dry-air refractivity и wavelength-dependent King factor по [Bodhaine et al. 1999](https://journals.ametsoc.org/view/journals/atot/16/11/1520-0426_1999_016_1854_orodc_2_0_co_2.xml). Изотермическая hydrostatic scale height зависит от температуры, молекулярная колонка — от давления. Aerosol extinction нормируется так, чтобы вертикальный интеграл до 100 km точно давал AOD; scattering/absorption делятся через SSA. Озоновый треугольник 10–25–40 km имеет интеграл 15 km и нормируется по DU. Absorption cross sections — Bremen 233 K, 10-nm bin means из [Bruneton reference data](https://github.com/ebruneton/precomputed_atmospheric_scattering/blob/master/atmosphere/demo/demo.cc).

## Перенос и кэш

| LUT                 | Формат / размер        | Инвалидация                                                             |
| ------------------- | ---------------------- | ----------------------------------------------------------------------- |
| Transmittance       | 3×RGBA16F, 256×64      | pressure, temperature, AOD, Ångström, aerosol height, ozone             |
| Multiple scattering | 3×RGBA16F, 32×32       | extinction dependencies, SSA, asymmetry, ground albedo                  |
| SkyView             | RGBA32F, 256×128       | optical state, altitude, Sun/Moon spectra/directions, night/cloud state |
| Field adaptation    | Ping-pong RGBA32F, 1×1 | gaze, elapsed time, source field                                        |

SkyView использует float32, поскольку radiometric XYZ ночного неба могут уйти в underflow при RGBA16F. Transmittance mapping концентрирует выборку возле горизонта по [Bruneton](https://ebruneton.github.io/precomputed_atmospheric_scattering/atmosphere/functions.glsl.html). Multiple scattering использует angular mean и geometric-series closure L2/(1−f), по архитектуре [Hillaire 2020](https://blog.selfshadow.com/publications/s2020-shading-course/hillaire/s2020_pbs_hillaire_slides.pdf). Это приближение изотропных высших порядков, а не полный order-by-order solver.

Finite source discs имеют Earth clipping и centroid видимого сегмента. Celestial occultation задаётся отдельно спектральному источнику. Геометрия переноса света отделена от apparent direction: рефракция масштабируется через P/T у наблюдателя. Звёзды передают на GPU нормированные 12-channel stellar spectra; планеты и диски используют общую spectral transmittance. Atmospheric foreground остаётся перед непрозрачными дисками.

Поворот камеры и FOV не пересчитывают physics LUT; меняется только screen sky target. SSA/asymmetry/ground albedo не инвалидируют transmittance. В production frame loop нет GPU readback; `inspectSky`, `multiTargets`, `lightingDiagnostics` предназначены для явной lab/reference проверки.

## Канонические наблюдения и providers

`AtmosphericObservation` не содержит CAMS/ERA5 имён. У него SI pressure/temperature, ozone molecules/m², AOD bands, опциональные humidity/water column и provenance:

- source, dataset, product и обязательный флаг `synthetic`;
- valid time и forecast/reference time с явным UTC offset;
- координаты, reference surface altitude и grid cell;
- исходные units и convention каждой переменной.

`AtmosphereDataProvider.load(query)` возвращает наблюдения. `OfflineAtmosphereProvider` читает переданные ему текстовые файлы в памяти; network/FS access внутри provider отсутствует. Будущий online provider реализует этот же интерфейс и не меняет physics/renderer.

Формат импорта — явно описанный JSON interchange `stellune.atmosphere-offline/v1`, пример: [synthetic CAMS export](../tests/fixtures/atmosphere/cams.synthetic.json). Это **не parser сырых GRIB/NetCDF**. Экспорт из CDS/ADS/ecCodes/xarray должен сохранить product, timestamps, grid-cell surface altitude, field units и conventions. Поддержанные поля адаптеров соответствуют [CAMS forecast documentation](https://confluence.ecmwf.int/pages/viewpage.action?pageId=673323626) и [ERA5 documentation](https://confluence.ecmwf.int/pages/viewpage.action?pageId=673339992): `sp`, `t2m`, `gtco3` для CAMS forecast / `tco3` для ERA5, `tcwv`, `aodNNN`. Station adapter использует `pressure`, `temperature`, `ozone`, `humidity`, `water`, `aodNNN`. У temperature convention явно указано использование near-surface/2-m temperature как isothermal proxy.

Адаптер нормализует Pa/hPa/mbar, K/degC, kg m⁻²/DU/molecules m⁻², RH percent/fraction, liquid-water equivalent mm, longitude [0,360]→[−180,180), UTC offsets. Отсутствующее поле остаётся отсутствующим. Неизвестные единицы используемой величины, отрицательные колонки и duplicate IDs отклоняются. Все тестовые meteorology fixtures помечены `synthetic: true`; реальных CAMS/ERA5 измерений в репозитории не заявлено.

Time interpolation требует bracket, одинаковый grid cell, dataset/product и forecast cycle; extrapolation запрещена. Spatial interpolation принимает внешние веса сетки, одинаковый valid time и общий pressure reference altitude. Для ячеек разной высоты сначала нужна вертикальная реконструкция к общей поверхности. `AtmosphericInterpolation.support` сохраняет каждое исходное наблюдение и вес. Missing quantities не заполняются интерполяцией. Nearest selection требует явные ограничения расстояния и возраста данных.

`reconstructOpticalAtmosphere()` выполняет pressure extrapolation к sea level, log-linear Ångström fit по положительным AOD bands, сохраняет непосредственно наблюдаемый AOD550, переводит ozone column в DU и при необходимости нормирует AOD с reference surface altitude. Все baseline assumptions возвращаются явно, включая отсутствующие SSA/g, aerosol scale height, ground albedo, температуру или озон. Humidity/PWV сохраняются в наблюдении; humidity growth и water absorption пока не моделируются.

```ts
import {
  OfflineAtmosphereProvider,
  selectNearestObservation,
  reconstructOpticalAtmosphere,
} from './src/engine/observation/data/index.ts';

const provider = new OfflineAtmosphereProvider([exportedJsonText]);
const query = {
  validTimeUtc: '2026-10-06T00:00:00Z',
  latitudeDegrees: 50.4,
  longitudeDegrees: 30.5,
};
const records = await provider.load(query);
const observation = selectNearestObservation(records, query, {
  maxTimeDifferenceSeconds: 3600,
  maxDistanceKm: 50,
});
const reconstruction = reconstructOpticalAtmosphere(observation, 0.179);
// scene.setAtmosphericObservation(observation) applies the same reconstruction,
// retains provenance and reports assumptions through lightingDiagnostics().
```

В lab `window.__stelluneLab.importAtmosphere(jsonText, recordId)` применяет конкретную запись без скрытого выбора nearest. `SkyPreset.environment` позволяет воспроизводимые оптические условия, night sources и cloud depth.

## Источники, зрение и реальные пределы

Солнечный spectrum сейчас использует открытые ASTM G-173 ETR bin means в абсолютных W m⁻² nm⁻¹, с inverse-square scaling. TSIS-1 HSRS поддерживается архитектурой как замена source data, но не поставлен: при попытке получения LASP dataset сервер был недоступен. Эти значения не обозначаются как TSIS-1.

Луна использует solar-reflected baseline: wavelength-dependent albedo, Lambert phase и opposition surge. Это **не ROLO** и не заявляется как калиброванный lunar irradiance fit. Для точного ROLO нужны коэффициенты и phase/libration geometry. Существующая lunar surface texture NASA остаётся визуальной картой, а не спектральной BRDF.

Night sources разделены на normalized 85-km airglow emission, external unresolved starlight и zodiacal continuum. Default spectra — illustrative dark-site templates, не ESO SkyCalc output. Zodiacal baseline учитывает elongation, но не full ecliptic-latitude map. Airglow spectral lines представлены грубо на 12-channel grid. Clouds — vertical optical-depth screen с angular slant factor, без cloud scattering. Light pollution — additive horizon-weighted continuum, без городского emissive boundary/terrain map.

CIE 1931 и scotopic responses взяты из официальных 1-nm datasets; generation script проверяет оригинальные SHA-256. MES2 fixed-point coefficient зависит от photopic/scotopic adaptation field с temporal history, без pixel-local photopic fraction. Spectral scotopic sky поступает в display отдельно; для внесолнечных экранных source/surface RGB вкладов ещё используется RGB approximation scotopic response. Visibility применяет [Crumey 2014, equation 34](https://arxiv.org/html/1405.4209), fitted to Blackwell point thresholds, в SI luminance/illuminance. Unknown observer field factor устраняется отношением threshold к reference background 0.0002 cd/m², где пользовательский dark-sky limiting magnitude задаёт baseline. Это отдельный perception model, как и Schaefer; calibrated human probability и наблюдаемые Venus visibility times не заявляются.

Полный научный roadmap остаётся шире реализованного baseline: TSIS/ROLO/ESO/Wilkie dataset validation, wet atmosphere/gases, full multiple-order reference, calibrated ocular glare/display/field thresholds и volumetric clouds требуют дополнительных данных и моделей. В коде они не заменены фиктивными измерениями.

## Проверка

- Unit/regression tests: dimensional quadrature, analytical exponential columns, AOD/DU normalization, independent Rayleigh optical depth, spectral SSA/phase, ground blocking, LUT mapping, source linearity, 401-vs-12-channel CIE integration, refraction, mesopic/visibility, offline imports/provenance/interpolation.
- Float64 single-scattering oracle использует explicit ray integration, без GPU LUT. Dense reference допускает 401 wavelength; это interpolated source spectrum на более плотной сетке, не новые измеренные spectral source data.
- Float64 multiple-scattering oracle проверяет angular integral и isotropic closure отдельно; он не доказывает точность closure относительно full-order scattering.
- Browser tests проверяют 12-channel transmittance, single scattering day/twilight, multiple-scattering closure, cached invalidation и renderer target restoration; tolerances заданы в тестах и error reports сохраняются как JSON attachments.
- Старый Schaefer/Perez GPU reference test остаётся legacy regression, не проверкой нового production radiance.

Команды: `pnpm.cmd check`, `pnpm.cmd build`, `pnpm.cmd exec playwright test tests/smoke tests/e2e/spectral.spec.ts tests/e2e/lighting.spec.ts tests/perf/lighting.spec.ts --project desktop-chromium`. На этой машине browser validation выполняется установленным desktop Chrome с software WebGL; это не измерение FPS физического GPU и не проверка Firefox/WebKit/mobile.

Итоговая проверка реализации: `pnpm.cmd check` (68 CPU tests) и production build прошли. В Chrome прошли 13 отдельных smoke/e2e/perf/visual cases в нескольких targeted runs; заключительный повтор 6 transport/import/smoke/night cases также прошёл после унификации геометрии и исправления threshold units. На протестированных точках maximum absolute transmission error = 0.0002223243 (7 rays × 12 channels), maximum relative single-scattering Y error = 0.204881% (4 day/twilight rays), maximum relative multiple-scattering closure error = 0.326247% (2 LUT points × 12 channels). Последнее число оценивает реализацию isotropic closure, не физическую точность closure относительно полноценного RTE. JSON reports записываются непосредственно в `test-results/.../*error.json`, поэтому сохраняются и при line reporter. Captures day/sunset-after/moon-night/night просмотрены вручную; это не утверждённые pixel baselines.
