import { defineModel, useComputed, useSignal } from "@volynets/reflex-dom";
import type {
  SceneLayers,
  SceneSnapshot,
  StellariumSceneApi,
} from "../createStellariumScene";
import { LOCATIONS, type ObserverLocation } from "../astronomy/locations";
import { MAX_DATE, MIN_DATE } from "../astronomy/clock";
import type { LocalWeatherState } from "../weather/model";
import { DEFAULT_DISPLAY_PROFILE, validDisplayProfile, type DisplayProfile } from "../observation/lighting";
import type { NightEventsCalculator, StarCatalog } from "../clientRuntime";
import { DEFAULT_CALIBRATION, validCalibration, type DisplayCalibration, type ProjectionMode } from "../observation/projection";
import {
  translate,
  objectName,
  searchAliases,
  type Locale,
} from "../i18n/locale";

export type OpticsMode = "eye" | "camera" | "telescope";

export type SearchObject = {
  id: string;
  name: string;
  alias: string;
  kind: "star" | "body";
  magnitude: number | null;
};

const STAR_NAMES: Record<string, string> = {
  Sirius: "Sirius",
  Vega: "Vega",
  Arcturus: "Arcturus",
  Capella: "Capella",
  Rigel: "Rigel",
  Betelgeuse: "Betelgeuse",
  Procyon: "Procyon",
  Altair: "Altair",
  Deneb: "Deneb",
  Polaris: "Polaris",
  Aldebaran: "Aldebaran",
  Antares: "Antares",
  Spica: "Spica",
  Pollux: "Pollux",
  Fomalhaut: "Fomalhaut",
  Regulus: "Regulus",
  Castor: "Castor",
  Canopus: "Canopus",
};

const BODY_SEARCH_OBJECTS: SearchObject[] = [
  { id: "Sun", name: "Sun", alias: "Sun", kind: "body", magnitude: null },
  { id: "Moon", name: "Moon", alias: "Moon", kind: "body", magnitude: null },
  {
    id: "Mercury",
    name: "Mercury",
    alias: "Mercury",
    kind: "body",
    magnitude: null,
  },
  { id: "Venus", name: "Venus", alias: "Venus", kind: "body", magnitude: null },
  { id: "Mars", name: "Mars", alias: "Mars", kind: "body", magnitude: null },
  {
    id: "Jupiter",
    name: "Jupiter",
    alias: "Jupiter",
    kind: "body",
    magnitude: null,
  },
  {
    id: "Saturn",
    name: "Saturn",
    alias: "Saturn",
    kind: "body",
    magnitude: null,
  },
  {
    id: "Uranus",
    name: "Uranus",
    alias: "Uranus",
    kind: "body",
    magnitude: null,
  },
  {
    id: "Neptune",
    name: "Neptune",
    alias: "Neptune",
    kind: "body",
    magnitude: null,
  },
];

const DEFAULT_LAYERS: SceneLayers = {
  atmosphere: true,
  constellations: true,
  grid: false,
  landscape: true,
  labels: true,
  milkyWay: true,
};

const utcInputValue = (date: Date) => date.toISOString().slice(0, 19);

export const LAYERS: { key: keyof SceneLayers; name: string; hint: string }[] =
  [
    {
      key: "atmosphere",
      name: "Atmosphere",
      hint: "Twilight and light absorption",
    },
    {
      key: "constellations",
      name: "Constellations",
      hint: "Constellation lines",
    },
    { key: "grid", name: "Coordinate grid", hint: "Azimuth and altitude" },
    { key: "landscape", name: "Landscape", hint: "Observer’s horizon" },
    { key: "labels", name: "Object labels", hint: "Stars and planets" },
    { key: "milkyWay", name: "Milky Way", hint: "Diffuse galactic background" },
  ];

export const createAppModel = defineModel(
  (
    ctx,
    initialDate: Date,
    initialLocation: ObserverLocation,
    initialLocale: Locale = "en",
  ) => {
    const locale = useSignal<Locale>(initialLocale);
    const languagePreference = useSignal<Locale | "auto">("auto");
    const snapshot = useSignal<SceneSnapshot | null>(null);
    const currentDate = useSignal(initialDate);
    const observer = useSignal(initialLocation);
    const dateDraft = useSignal(utcInputValue(initialDate));
    const searchQuery = useSignal("");
    const searchObjects = useSignal(BODY_SEARCH_OBJECTS);
    const focusedObject = useSignal<string | null>(null);
    const responsiveReady = useSignal(false);
    const eventCalculator = useSignal<{
      calculate: NightEventsCalculator;
    } | null>(null);
    // Keep the same server and client first render; set viewport defaults after hydration.
    const leftOpen = useSignal(true);
    const settingsOpen = useSignal(true);
    const timeScale = useSignal(1);
    const optics = useSignal<OpticsMode>("eye");
    const projection = useSignal<ProjectionMode>("human-wide");
    const displayCalibration = useSignal<DisplayCalibration>({ ...DEFAULT_CALIBRATION });
    const displayProfile = useSignal<DisplayProfile>({ ...DEFAULT_DISPLAY_PROFILE });
    const exposure = useSignal(0);
    const limitingMagnitude = useSignal(6.5);
    const layers = useSignal<SceneLayers>({ ...DEFAULT_LAYERS });
    const latitude = useSignal(String(initialLocation.latitude));
    const longitude = useSignal(String(initialLocation.longitude));
    const elevation = useSignal(String(initialLocation.elevation));
    const validation = useSignal("");
    const sceneError = useSignal("");
    const weatherEnabled = useSignal(true);
    const weatherState = useSignal<LocalWeatherState>({ status: "loading", sample: null, fetchedAt: null });
    let refreshWeather: (() => void) | undefined;
    let scene: StellariumSceneApi | undefined;
    let resumeRate = 1;

    const date = useComputed(() => snapshot()?.date ?? currentDate());
    const sun = useComputed(() =>
      snapshot()?.bodies.find((body) => body.id === "Sun"),
    );
    const moon = useComputed(() =>
      snapshot()?.bodies.find((body) => body.id === "Moon"),
    );
    const selected = useComputed(() => snapshot()?.selected ?? null);
    const selectedName = useComputed(() => {
      const object = selected();
      return object ? objectName(locale(), object.name) : "";
    });
    const searchResults = useComputed(() => {
      const query = searchQuery()
        .trim()
        .toLocaleLowerCase(locale())
        .normalize("NFKD")
        .replace(/\p{M}/gu, "");
      return query
        ? searchObjects()
            .filter((object) =>
              `${searchAliases(object.name)} ${object.alias}`
                .toLocaleLowerCase(locale())
                .normalize("NFKD")
                .replace(/\p{M}/gu, "")
                .includes(query),
            )
            .slice(0, 7)
        : [];
    });
    const eventDay = useComputed(() => date().toISOString().slice(0, 10));
    const events = useComputed(() => {
      const calculate = eventCalculator()?.calculate;
      return calculate
        ? calculate(new Date(`${eventDay()}T12:00:00Z`), observer())
        : null;
    });
    const lightState = useComputed(() => {
      const altitude = sun()?.altitude;
      if (altitude === undefined) return "Preparing the sky";
      const visibility = snapshot()?.eclipseVisibility ?? 1;
      if (altitude > 0 && visibility < 0.01) return "Total eclipse";
      if (altitude > 0 && visibility < 0.999) return "Solar eclipse";
      return altitude > 0
        ? "Daytime sky"
        : altitude > -6
          ? "Civil twilight"
          : altitude > -12
            ? "Nautical twilight"
            : altitude > -18
              ? "Astronomical twilight"
              : "Astronomical night";
    });

    const setRate = (value: number) => {
      if (value !== 0) resumeRate = value;
      timeScale(value);
      scene?.setTimeScale(value);
    };
    const changeDate = (value: Date) => {
      if (!Number.isFinite(value.getTime())) {
        validation("Enter a valid date and time.");
        return;
      }
      if (value.getTime() < MIN_DATE || value.getTime() > MAX_DATE) {
        validation("Choose a date between 1900 and 2100.");
        return;
      }
      validation("");
      snapshot(null);
      currentDate(value);
      scene?.setDate(value);
      dateDraft(utcInputValue(value));
    };
    const changeLocation = (location: ObserverLocation) => {
      const previous = observer();
      const changed = previous.latitude !== location.latitude || previous.longitude !== location.longitude || previous.elevation !== location.elevation;
      const known = LOCATIONS.find(
        (value) =>
          value.latitude === location.latitude &&
          value.longitude === location.longitude &&
          value.elevation === location.elevation,
      );
      if (known) location = { ...location, name: known.name };
      observer(location);
      if (changed) {
        weatherState({ status: weatherEnabled() ? "loading" : "disabled", sample: null, fetchedAt: null });
        scene?.setWeather(null);
      }
      latitude(String(location.latitude));
      longitude(String(location.longitude));
      elevation(String(location.elevation));
      scene?.setLocation(location);
      validation("");
    };
    const applyCustomLocation = () => {
      const lat = Number(latitude());
      const lon = Number(longitude());
      const height = Number(elevation());
      if (
        [latitude(), longitude(), elevation()].some(
          (value) => value.trim() === "",
        ) ||
        ![lat, lon, height].every(Number.isFinite) ||
        Math.abs(lat) > 90 ||
        Math.abs(lon) > 180 ||
        height < -500 ||
        height > 10000
      ) {
        validation(
          "Latitude: −90…90°, longitude: −180…180°, elevation: −500…10,000 m.",
        );
        return;
      }
      changeLocation({
        name: "My observatory",
        latitude: lat,
        longitude: lon,
        elevation: height,
      });
    };
    const focus = (id: string) => {
      focusedObject(id);
      scene?.selectObject(id);
      scene?.focusObject(id);
      searchQuery("");
      leftOpen(true);
    };
    const changeLayer = (key: keyof SceneLayers, enabled: boolean) => {
      layers((previous) => ({ ...previous, [key]: enabled }));
      scene?.setLayers({ [key]: enabled });
    };
    const attachScene = (value: StellariumSceneApi) => {
      scene = value;
      value.setTimeScale(timeScale());
      value.setLayers(layers());
      value.setOptics(optics());
      value.setDisplayCalibration(displayCalibration());
      value.setDisplayProfile(displayProfile());
      value.setProjection(projection());
      value.setExposure(exposure());
      value.setLimitingMagnitude(limitingMagnitude());
      value.setWeather(weatherState().sample);
      const focusedId = focusedObject();
      if (focusedId) value.focusObject(focusedId);
    };
    const disposeScene = () => {
      scene?.dispose();
      scene = undefined;
    };
    ctx.onDispose(disposeScene);

    return {
      weather: {
        enabled: ctx.read(() => weatherEnabled()),
        state: ctx.read(() => weatherState()),
        setEnabled: ctx.action((value: boolean) => {
          weatherEnabled(value);
          if (!value) {
            weatherState({ status: "disabled", sample: null, fetchedAt: null });
            scene?.setWeather(null);
          }
        }),
        setState: ctx.action((value: LocalWeatherState) => {
          weatherState(value);
          scene?.setWeather(value.sample);
        }),
        setRefresh: ctx.action((value: (() => void) | undefined) => { refreshWeather = value; }),
        refresh: ctx.action(() => refreshWeather?.()),
      },
      i18n: {
        preference: ctx.read(() => languagePreference()),
        setPreference: ctx.action((value: Locale | "auto") =>
          languagePreference(value),
        ),
        locale: ctx.read(() => locale()),
        setLocale: ctx.action((value: Locale) => {
          locale(value);
          scene?.setLocale(value);
        }),
        translate: ctx.read(() => {
          const value = locale();
          return (source: string, values?: Record<string, string | number>) =>
            translate(value, source, values);
        }),
        objectName: ctx.read(() => {
          const value = locale();
          return (name: string) => objectName(value, name);
        }),
      },
      sky: {
        snapshot: ctx.read(() => snapshot()),
        date: ctx.read(() => date()),
        sun: ctx.read(() => sun()),
        moon: ctx.read(() => moon()),
        selected: ctx.read(() => selected()),
        selectedName: ctx.read(() => selectedName()),
        events: ctx.read(() => events()),
        lightState: ctx.read(() => translate(locale(), lightState())),
      },
      search: {
        query: ctx.read(() => searchQuery()),
        setQuery: ctx.action((value: string) => searchQuery(value)),
        results: ctx.read(() => searchResults()),
        focus: ctx.action(focus),
      },
      observer: {
        current: ctx.read(() => observer()),
        latitude: ctx.read(() => latitude()),
        longitude: ctx.read(() => longitude()),
        elevation: ctx.read(() => elevation()),
        validation: ctx.read(() => translate(locale(), validation())),
        change: ctx.action(changeLocation),
        applyCustom: ctx.action(applyCustomLocation),
        setLatitude: ctx.action((value: string) => latitude(value)),
        setLongitude: ctx.action((value: string) => longitude(value)),
        setElevation: ctx.action((value: string) => elevation(value)),
      },
      time: {
        dateDraft: ctx.read(() => dateDraft()),
        scale: ctx.read(() => timeScale()),
        changeDate: ctx.action(changeDate),
        setRate: ctx.action(setRate),
        setFromSnapshot: ctx.action((value: SceneSnapshot) => {
          snapshot(value);
          if(value.projection) projection(value.projection);
          timeScale(value.timeScale);
          if (document.activeElement?.id !== "date-utc")
            dateDraft(utcInputValue(value.date));
        }),
        goToNow: ctx.action(() => {
          changeDate(new Date());
          setRate(1);
        }),
        shiftDate: ctx.action((days: number) =>
          changeDate(new Date(date().getTime() + days * 86400000)),
        ),
        togglePlayback: ctx.action(() =>
          setRate(timeScale() === 0 ? resumeRate : 0),
        ),
        reverse: ctx.action(() =>
          setRate(-(Math.abs(timeScale()) || Math.abs(resumeRate))),
        ),
        selectRate: ctx.action((rate: number) =>
          setRate((timeScale() < 0 ? -1 : 1) * rate),
        ),
      },
      settings: {
        displayProfile: ctx.read(() => displayProfile()),
        setDisplayProfile: ctx.action((value: DisplayProfile) => {
          if (!validDisplayProfile(value)) return;
          displayProfile({ ...value });
          scene?.setDisplayProfile(value);
        }),
        projection: ctx.read(() => projection()),
        displayCalibration: ctx.read(() => displayCalibration()),
        setProjection: ctx.action((value: ProjectionMode) => {
          projection(value);
          scene?.setProjection(value);
        }),
        setDisplayCalibration: ctx.action((value: DisplayCalibration) => {
          if(!validCalibration(value)) return;
          displayCalibration({ ...value });
          scene?.setDisplayCalibration(value);
        }),
        layers: ctx.read(() => layers()),
        optics: ctx.read(() => optics()),
        exposure: ctx.read(() => exposure()),
        limitingMagnitude: ctx.read(() => limitingMagnitude()),
        changeLayer: ctx.action(changeLayer),
        setOptics: ctx.action((value: OpticsMode) => {
          optics(value);
          scene?.setOptics(value);
        }),
        setExposure: ctx.action((value: number) => {
          exposure(value);
          scene?.setExposure(value);
        }),
        setLimitingMagnitude: ctx.action((value: number) => {
          limitingMagnitude(value);
          scene?.setLimitingMagnitude(value);
        }),
      },
      panels: {
        leftOpen: ctx.read(() => leftOpen()),
        settingsOpen: ctx.read(() => settingsOpen()),
        responsiveReady: ctx.read(() => responsiveReady()),
        setLeftOpen: ctx.action((value: boolean) => leftOpen(value)),
        setSettingsOpen: ctx.action((value: boolean) => settingsOpen(value)),
        toggleLeft: ctx.action(() => {
          const opening = !leftOpen();
          leftOpen(opening);
          if (opening && window.innerWidth <= 760) settingsOpen(false);
        }),
        toggleSettings: ctx.action(() => {
          const opening = !settingsOpen();
          settingsOpen(opening);
          if (opening && window.innerWidth <= 760) leftOpen(false);
        }),
        setResponsiveDefaults: ctx.action(() => {
          leftOpen(window.innerWidth > 760);
          settingsOpen(window.innerWidth >= 1100);
          responsiveReady(true);
        }),
      },
      scene: {
        error: ctx.read(() => translate(locale(), sceneError())),
        setError: ctx.action((message: string) => sceneError(message)),
        attach: ctx.action(attachScene),
        dispose: ctx.action(disposeScene),
        setEventCalculator: ctx.action((calculate: NightEventsCalculator) =>
          eventCalculator({ calculate }),
        ),
        setSearchCatalog: ctx.action((stars: StarCatalog) =>
          searchObjects([
            ...BODY_SEARCH_OBJECTS,
            ...stars.map((star) => ({
              id: `star:${star.hip}`,
              name: STAR_NAMES[star.name] ?? star.name,
              alias: `${star.name} HIP ${star.hip}`,
              kind: "star" as const,
              magnitude: star.magnitude,
            })),
          ]),
        ),
        onSelect: ctx.action((id: string | null) => {
          focusedObject(id);
          leftOpen(true);
          if (window.innerWidth <= 760) settingsOpen(false);
        }),
        clearSelection: ctx.action(() => {
          focusedObject(null);
          scene?.selectObject(null);
          searchQuery("");
        }),
        focusSelected: ctx.action(() => {
          const object = selected();
          if (object) scene?.focusObject(object.id);
        }),
        setFov: ctx.action((value: number) => scene?.setFov(value)),
        resetHumanView: ctx.action(() => scene?.resetHumanView()),
        handleShortcut: ctx.action((code: string) => {
          if (code === "Space") setRate(timeScale() === 0 ? resumeRate : 0);
          if (code === "Escape") {
            focusedObject(null);
            scene?.selectObject(null);
            searchQuery("");
          }
        }),
      },
    };
  },
);

export type AppModel = ReturnType<typeof createAppModel>;

export { LOCATIONS };
