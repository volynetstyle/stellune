import { SURVEY_G } from '../../astro/archive.ts';
import { latest } from 'quant-dom';
import { computed, peek, read, set, signal } from 'reflex-quant';
import {
  bodyIds,
  bodyOf,
  direction,
  enrich,
  ensure,
  magnitude,
  objectName,
  objectType,
  observedBody,
  position,
  provenance,
  region,
  relations,
  shape,
  STATION,
  type Catalog,
  type ObjectId,
  type Relation,
} from '../../astro/catalog.ts';
import { horizontal, type Site } from '../../astro/earth.ts';
import type { Ephemeris, EphemerisChunk } from '../../astro/ephemeris.ts';
import { observeSkyAt, starDirection, type Sky } from '../../astro/sky.ts';
import { instant } from '../../astro/time.ts';
import { angle, DEG, mul, transpose, type Vec3 } from '../../astro/vec.ts';
import type { RenderState } from '../../render/frame.ts';
import { centrePixelAngle, project, unproject } from '../../render/projection.ts';
import { againWords, lookAgain, SHORT, type Again } from './again.ts';
import { describe } from './describe.ts';
import { article, type Article } from './encyclopedia.ts';
import { lastWish } from './lastWish.ts';
import { onTap } from '../input/pointer.ts';
import { turned, turnTime, type Heading } from '../input/turn.ts';
import { airFact, bodyFacts, sameFacts, stationFacts, type Fact } from './observed.ts';
import { passage, type Passage } from './passage.ts';
import { AROUND, brightStars, isRed, standsOut, type Rival } from './rivals.ts';
import {
  eastOfSun,
  endOfDay,
  FOUR_IMAGES,
  inTheSky,
  LOW,
  luxOf,
  luxOfMagnitude,
  moonSightOf,
  sightOf,
  veil,
  whereToLook,
  widestPixel,
  type Spread,
  type Verdict,
} from './sight.ts';
import { next, type Station } from './station.ts';
import { caption, phaseOf, type Observation } from './voice.ts';
import type { Labels } from '../sky/labels.ts';
import { movers } from '../sky/movers.ts';
import type { Overlays } from '../sky/overlays.ts';
import { standing, state } from '../state/settings.ts';
import { message, open, opened, selected } from '../state/shown.ts';

const HOUR = 3_600_000;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** The sky behind the object is read again after this time, ms, and stands for the sky of as long as this before and after. */
const READ_EVERY = 500,
  READ_HOLDS = 180_000;
/** What is said without weighing the light. */
const UNKNOWN: Verdict = { state: 'unknown', words: '', why: '' },
  /** Known in a moment: the card keeps the place for it (card.css). */
  PENDING: Verdict = { state: 'unknown', words: '\u00a0', why: '' },
  BELOW: Verdict = {
    state: 'below',
    words: 'Not visible now',
    why: 'It is below the horizon. The time when it rises is next to the arrow that points up.',
  },
  /** Of the space station. */
  AWAY: Verdict = {
    state: 'below',
    words: 'Not above you now',
    why: 'It goes around the Earth in an hour and a half, and over this place only now and then. Its next passes are below.',
  },
  SHADED: Verdict = {
    state: 'below',
    words: 'In the shadow of the Earth',
    why: 'The Sun does not shine on it there, and it has hardly any light of its own.',
  },
  NEVER: Verdict = {
    state: 'below',
    words: 'Not visible now',
    why: 'It does not rise above the horizon of this place today.',
  },
  SUN: Verdict = {
    state: 'sun',
    words: 'Never look at it without a solar filter',
    why: 'Direct sunlight harms the eye at once, even more so through binoculars or a telescope.',
  };
/** Of an object whose tile does not come. */
const MISSED = 'This object could not be loaded. Try again.';
/** What else is bright around a planet is weighed again after this time of the sky, ms. */
const RIVALS_HOLD = 60_000;
const ARCMIN = DEG / 60;
/** So near to the Moon, radians, an object is beside it. */
const BESIDE = 6 * DEG;
const MAGNITUDE = ' · mag ';
/** A passage, with what it was worked out for and the times between which it holds. */
interface Passing {
  id: ObjectId;
  site: Site;
  horizon: number;
  from: number;
  to: number;
  of: Passage | undefined;
}
/** The same of the time to look again. */
interface Waiting {
  id: ObjectId;
  site: Site;
  from: number;
  to: number;
  of: Again;
}
/** Whether a planet is told from all around it, with all that this was weighed for. */
interface Weighed {
  id: ObjectId;
  site: Site;
  /** The version of the atmosphere: other air takes more from what is low than from what is high. */
  air: number;
  refraction: boolean;
  revision: number;
  utcMs: number;
  alone: boolean;
}

/** By the clock of the place. */
const byClock = (utcMs: number) => new Date(state.zone.local(utcMs)).toISOString().slice(11, 16);
const DAY_MS = 24 * HOUR;
/** Everything but where it is that the words follow from: what is the same is not said again. */
type Seen = Omit<Observation, 'place' | 'where'> & {
  id: ObjectId;
  besideMoon: boolean;
  /** The widest pixel that shows it, radians, in steps of 2 %; none where that is no question. */
  widest: number | undefined;
};
const sameSeen = (a: Seen, b: Seen) =>
  (Object.keys(b) as (keyof Seen)[]).every((key) =>
    key === 'verdict'
      ? a.verdict.state === b.verdict.state && a.verdict.words === b.verdict.words && a.verdict.why === b.verdict.why
      : key === 'illuminated'
        ? phaseOf(a.illuminated) === phaseOf(b.illuminated)
        : a[key] === b[key],
  );

/** Picking and tracking: every way of choosing an object ends in select(). The card (src/app/ui/card.tsx) shows what is said
 *  of it here. Each text is worked out from what it reads, and again only once that has changed: a sky at rest costs
 *  nothing. */
export class Finder {
  /** The sky of the last frame. */
  private readonly sky = signal<Sky | undefined>(undefined);
  /** Grows with what the catalogue holds. It is no signal itself: a frame brings it here. */
  private readonly known = signal(0);

  /** The last tracked object: what the card holds, also while it fades. */
  readonly shown = computed<ObjectId | undefined>((last) => read(selected) ?? last);
  readonly relations = computed<readonly Relation[]>(() => {
    const id = read(this.shown);
    return id === undefined ? [] : relations(this.catalog, id);
  });
  readonly title = this.said((id) => {
    read(this.known);
    return objectName(this.catalog, id);
  }, '');
  /** Only a body's changes with the sky. Taken as it is written, or the lines around it are made anew every time. */
  private readonly bright = this.said<number | undefined>((id) => {
    read(this.known);
    const { catalog: c } = this;
    // That of the space station is said with what it rests on (observed.ts).
    if (!bodyOf(c, id)) return magnitude(c, id);
    const v = magnitude(c, id, read(this.sky));
    return v && Math.round(100 * v) / 100;
  }, undefined);
  private readonly details = this.said((id) => {
    read(this.known);
    const { catalog: c } = this,
      source = provenance(c, id),
      lines = describe(c, id, read(this.bright), region(c, id));
    return [...lines, source ? 'Source · ' + source : ''].filter(Boolean).join('\n');
  }, '');
  /** The first line says what it is; the others are numbers and sources. */
  readonly kind = computed(() => read(this.details).split('\n', 1)[0]!.split(MAGNITUDE)[0]!);
  /** The magnitude is among them: the heading says in words how well it is seen. */
  readonly notes = computed(() => read(this.details).replace(MAGNITUDE, '\nmag ').split('\n').slice(1).join('\n'));
  /** Where it is seen. A star has no place until its tile is here. */
  private readonly at = this.said<ReturnType<typeof horizontal> | undefined>((id) => {
    const sky = read(this.sky);
    read(this.known);
    // The air that bends its light.
    read(standing);
    const at = sky && direction(this.catalog, sky, id);
    return at && horizontal(this.renderer.apparent(at, state.options.refraction));
  }, undefined);
  readonly altitude = this.said(() => {
    const elevation = read(this.at)?.elevation;
    if (elevation === undefined) return '';
    return `${elevation < 0 ? 'Below horizon' : 'Altitude'} · ${(elevation / DEG).toFixed(2)}°`;
  }, '');
  /** Whether it is up, whether it is low, and which way it goes: these change a few times a day, and what hangs on them
   *  is not asked at every frame. */
  private readonly up = this.said<boolean | undefined>(() => {
    const at = read(this.at);
    read(standing);
    return at && Math.sin(at.elevation) >= this.renderer.horizonSin(state.options.refraction);
  }, undefined);
  private readonly low = this.said(() => {
    const at = read(this.at);
    return !!at && at.elevation < LOW * DEG;
  }, false);
  /** It climbs in the east; in the west it goes down, but to its set only if it has one. */
  private readonly rising = this.said<boolean | undefined>(() => {
    const at = read(this.at),
      passing = read(this.passage)?.of;
    if (!at || !passing) return undefined;
    return Math.sin(at.azimuth) > 0 || (passing.set === undefined ? undefined : false);
  }, undefined);
  /** Of the Sun: whether the Moon is before it. */
  private readonly covered = this.said((id) => {
    const sky = bodyOf(this.catalog, id) === 'sun' ? read(this.sky) : undefined;
    if (!sky) return false;
    const { sun, moon } = sky;
    return angle(sun.direction, moon.direction) < 0.95 * (sun.angularRadius + moon.angularRadius);
  }, false);
  /** The same in words: where to look, exactly and as people say it. */
  private readonly exact = this.said(() => {
    const at = read(this.at);
    if (!at) return '';
    if (!read(this.up)) return 'Below the horizon';
    return whereToLook(at.azimuth / DEG, at.elevation / DEG);
  }, '');
  private readonly roughly = this.said(() => {
    const at = read(this.at);
    return at ? inTheSky(at.azimuth / DEG, at.elevation / DEG) : '';
  }, '');
  /** When it rises and sets. The answer holds until it has set, and is not worked out again before. */
  private readonly passage = this.said<Passing | undefined>((id, last) => {
    const sky = read(this.sky),
      { site } = read(standing),
      { refraction } = state.options;
    read(this.known);
    // The space station comes and goes by another way (stationPass.ts).
    if (!sky || id === STATION || !direction(this.catalog, sky, id)) return undefined;
    const { utcMs, tdbSec } = sky.instant,
      radius = observedBody(this.catalog, sky, id)?.angularRadius ?? 0,
      table = refraction ? this.renderer.refractionTable : undefined,
      seen = Math.asin(this.renderer.horizonSin(refraction)),
      // The upper limb touches the horizon.
      horizon = seen - (table?.at(seen) ?? 0) - radius;
    const same = last?.id === id && last.site === site && Math.abs(last.horizon - horizon) < 1e-4;
    if (same && utcMs >= last.from && utcMs < last.to) return last;
    const chunk = this.ephemeris.ready(tdbSec);
    if (!chunk) return undefined;
    const of = passage((t) => this.course(chunk, site, id, t)!, site.latitude, horizon, utcMs);
    // What stays up or down is asked again in an hour: the Moon may not stay so.
    const risen = of?.rise !== undefined && of.rise <= utcMs ? of.rise : undefined;
    return { id, site, horizon, of, from: of?.before ?? risen ?? utcMs - HOUR, to: of?.set ?? utcMs + HOUR };
  }, undefined);
  /** Where it is at another time. The chunk of now also covers the days around it. */
  private course(chunk: EphemerisChunk, site: Site, id: ObjectId, utcMs: number) {
    return direction(this.catalog, observeSkyAt(chunk, site, instant(utcMs), {}), id);
  }
  private clock(of: 'rise' | 'set') {
    return computed(() => {
      const at = read(this.passage)?.of?.[of];
      return at === undefined ? '' : byClock(at + 30_000);
    });
  }
  /** By the clock of the place, to the nearest minute; empty for what does not rise or set. */
  readonly rises = this.clock('rise');
  readonly sets = this.clock('set');
  /** The light of the sky behind it, cd/m², as last read, and for which object and time. */
  private readonly behind = signal<{ id: ObjectId; utcMs: number; luminance: number } | undefined>(undefined);
  /** How well the naked eye sees it now (sight.ts); empty while that is not known. Weighed when the light of the sky
   *  has been read, against the sky of that moment, and not at the frames between: they have nothing new to weigh. */
  private readonly sight = this.said<Seen | undefined>((id, last) => {
    const { catalog: c, renderer } = this,
      up = read(this.up),
      low = read(this.low),
      behind = read(this.behind),
      sky = peek(this.sky),
      at = peek(this.at);
    read(this.known);
    read(standing);
    const body = bodyOf(c, id);
    const say = (verdict: Verdict, more: Partial<Seen> = {}) => {
      const now: Seen = {
        id,
        verdict,
        name: objectName(c, id),
        body,
        low,
        rising: undefined,
        time: undefined,
        illuminated: 1,
        waxing: false,
        alone: false,
        besideMoon: false,
        widest: undefined,
        ...more,
      };
      return last && sameSeen(last, now) ? last : now;
    };
    if (!sky || !at) return say(PENDING);
    if (id === STATION && !up) return say(AWAY);
    if (!up) return say(read(this.passage)?.of?.rise === undefined ? NEVER : BELOW);
    const rising = read(this.rising),
      sine = Math.sin(at.elevation);
    if (body === 'sun') return say({ ...SUN, state: read(this.covered) ? 'eclipse' : 'sun' }, { rising });
    const v = magnitude(c, id, sky);
    if (v === undefined && body !== 'moon') return say(id === STATION ? SHADED : UNKNOWN);
    // A sky that runs on faster than it is read keeps the last words.
    const { utcMs } = sky.instant;
    if (behind?.id !== id || Math.abs(behind.utcMs - utcMs) > READ_HOLDS) return last?.id === id ? last : say(PENDING);
    const moon = renderer.frame.lighting.moon.irradiance,
      moonLux = (s: number) =>
        s < renderer.horizonSin(state.options.refraction)
          ? 0
          : luxOf(
              (band) => moon[band]!,
              (band) => renderer.transmission(s, band),
            );
    const to = direction(c, sky, id)!,
      sun = sky.sun.direction,
      { latitude } = sky.site,
      illuminated = observedBody(c, sky, id)?.illuminatedFraction ?? 1,
      placed = {
        elevation: at.elevation / DEG,
        rising,
        sunElevation: Math.asin(sun[2]) / DEG,
        sunDistance: angle(sun, to) / DEG,
      },
      more = {
        rising,
        illuminated,
        time: endOfDay(sun, to, latitude),
        waxing: eastOfSun(sun, to, latitude),
      };
    const background = behind.luminance;
    if (body === 'moon')
      return say(
        moonSightOf({
          ...placed,
          lux: moonLux(sine),
          background,
          radius: sky.moon.angularRadius,
          illuminated,
          sunlight: renderer.frame.lighting.moonSunShare[6]!,
        }),
        more,
      );
    const toMoon = renderer.apparent(sky.moon.direction, state.options.refraction),
      moonlight = moonLux(toMoon[2]),
      fromMoon = angle(sky.moon.direction, to);
    const lux = this.after(v!, sine),
      { darkSkyLimit } = state.options,
      behindIt = background + veil(moonlight, angle(toMoon, renderer.apparent(to, state.options.refraction)) / DEG),
      spread = this.spread(id, v!, sine),
      verdict = sightOf({
        ...placed,
        lux,
        background: behindIt,
        darkSkyLimit,
        spread,
        special: objectName(c, id) === 'Einstein Cross' ? FOUR_IMAGES : undefined,
      }),
      // Nobody is to look for what is beside the Sun, and a patch of light does not thin out as a point does.
      widest = spread || verdict.state === 'near the Sun' ? undefined : widestPixel(lux, behindIt, darkSkyLimit);
    return say(verdict, {
      ...more,
      alone: this.alone(sky, id, v!, lux),
      besideMoon: moonlight > 0 && fromMoon < BESIDE && sky.moon.illuminatedFraction > 0.05,
      widest: widest && 1.02 ** Math.round(Math.log(widest) / Math.log(1.02)),
    });
  }, undefined);

  /** The light of a magnitude after the air, lux. */
  private after(v: number, sine: number) {
    return luxOfMagnitude(v, (band) => this.renderer.transmission(sine, band));
  }

  private member: { id: ObjectId; revision: number; v: number | undefined } | undefined;
  /** How far the light of a nebula, a cluster or a galaxy is spread, and the brightest star of an open cluster. */
  private spread(id: ObjectId, v: number, sine: number): Spread | undefined {
    const { catalog: c } = this,
      { survey } = c,
      outline = shape(c, id),
      to = position(c, id);
    if (!outline || !to) return undefined;
    if (this.member?.id !== id || this.member.revision !== survey.revision) {
      let brightest = Infinity;
      // A star brighter than the whole cluster stands before it.
      if (/open cluster/i.test(objectType(c, id)))
        brightStars(survey, to, (outline.major / 2) * ARCMIN, 6, (star) => {
          if (star > v) brightest = Math.min(brightest, star);
        });
      this.member = { id, revision: survey.revision, v: brightest < Infinity ? brightest : undefined };
    }
    const star = this.member.v;
    return {
      major: outline.major * ARCMIN,
      minor: outline.minor * ARCMIN,
      star: star === undefined ? undefined : this.after(star, sine),
    };
  }

  private weighed: Weighed | undefined;
  /** Whether a planet that people know by its light or its colour is likely to be told from all around it (rivals.ts). */
  private alone(sky: Sky, id: ObjectId, v: number, lux: number) {
    const { catalog: c, weighed } = this,
      { survey } = c,
      { site } = sky,
      { utcMs } = sky.instant,
      air = this.renderer.atmosphere.version,
      { refraction } = state.options,
      body = bodyOf(c, id);
    if (body !== 'venus' && body !== 'jupiter' && body !== 'mars') return false;
    // A fainter light has no colour to the eye.
    if (body === 'mars' && v > 1.3) return false;
    if (
      weighed?.id === id &&
      weighed.site === site &&
      weighed.air === air &&
      weighed.refraction === refraction &&
      weighed.revision === survey.revision &&
      Math.abs(weighed.utcMs - utcMs) < RIVALS_HOLD
    )
      return weighed.alone;
    const to = direction(c, sky, id)!,
      rivals: Rival[] = [];
    const add = (magnitude: number, at: Vec3, red: boolean) => {
      if (at[2] > 0) rivals.push({ lux: this.after(magnitude, at[2]), red });
    };
    for (const planet of sky.planets)
      if (planet.name !== body && angle(planet.direction, to) < AROUND) add(planet.magnitude, planet.direction, false);
    // The air takes more from what is low: what is fainter than this outside it is no rival under it either.
    const known = brightStars(
      survey,
      mul(transpose(sky.gcrsToEnu), to),
      AROUND,
      Math.min(6, v + 4),
      (star, kelvin, u) => add(star, mul(sky.gcrsToEnu, u), isRed(kelvin)),
    );
    const alone = standsOut(lux, body === 'mars' ? 'colour' : 'light', known ? rivals : undefined);
    this.weighed = { id, site, air, refraction, revision: survey.revision, utcMs, alone };
    return alone;
  }

  /** The angle of a pixel of the page in the middle of the view, as of the last frame. */
  private readonly pixel = signal(0);
  /** Whether the eye sees it in the sky and this view is too wide to show it. */
  private readonly lost = computed(() => {
    const widest = read(this.sight)?.widest;
    return widest !== undefined && read(this.pixel) > widest;
  });
  /** Of each object, which of its remarks have their turn: others every time that it is chosen, and on every day. */
  private readonly draws = new Map<ObjectId, number>();
  private readonly caption = this.said(
    (id, last) => {
      const seen = read(this.sight),
        place = read(this.exact),
        where = read(this.roughly),
        lost = read(this.lost);
      if (!seen) return last;
      const { verdict } = seen;
      // A moment before the light of the sky is known, what has a remark of its own is not given a direction first.
      const waits = verdict === PENDING && !seen.low && ['moon', 'venus', 'jupiter', 'mars'].includes(seen.body ?? '');
      return waits
        ? { above: PENDING.words, below: verdict.words, why: '' }
        : caption(
            { ...seen, place, lost, where: seen.besideMoon ? 'beside the Moon' : where },
            this.draws.get(id) ?? 0,
          );
    },
    { above: '', below: '', why: '' },
  );
  /** Over the name: where to look, or a remark on what everyone sees. */
  readonly place = computed(() => read(this.caption).above);
  readonly verdict = computed(() => read(this.caption).below);
  readonly pending = computed(() => read(this.verdict) === PENDING.words);
  /** When what the light hides now is up in a dark sky. The answer holds until then, or for an hour if there is none, and
   *  while the time is drawn back a little. Only what is read is worked out: the words are, once they are opened. */
  private readonly waiting = this.said<Waiting | undefined>((id, last) => {
    if (!read(this.sight)?.verdict.again) return last;
    if (id === STATION) return undefined;
    const sky = read(this.sky),
      { site } = read(standing);
    read(this.known);
    if (!sky) return undefined;
    const { utcMs, tdbSec } = sky.instant;
    if (last?.id === id && last.site === site && utcMs >= last.from && utcMs < last.to) return last;
    const chunk = this.ephemeris.ready(tdbSec);
    if (!chunk) return undefined;
    const of = lookAgain((t) => this.course(chunk, site, id, t)?.[2] ?? NaN, site, utcMs);
    return { id, site, of, from: utcMs - SHORT, to: !of ? -Infinity : of === 'never' ? utcMs + HOUR : of.from };
  }, undefined);
  /** What that takes, and when it is worth another look. */
  readonly why = computed(() => {
    const { why } = read(this.caption),
      again = read(this.sight)?.verdict.again;
    if (!again) return why;
    const of = read(this.waiting)?.of;
    return `${why} ${of ? againWords(of, byClock) : again}`;
  });
  /** What Stellune sees of it now. */
  readonly seen = this.said<readonly Fact[]>((id, last) => {
    const { catalog: c, renderer } = this,
      sky = read(this.sky),
      at = read(this.at);
    // The air that its light goes through.
    read(standing);
    if (!sky || !at) return [];
    const facts = id === STATION ? stationFacts(sky) : bodyFacts(c, id, sky),
      sine = Math.sin(at.elevation);
    if (sine >= renderer.horizonSin(state.options.refraction))
      facts.push(airFact((band) => renderer.transmission(sine, band)));
    return sameFacts(facts, last) ? last : facts;
  }, []);
  readonly article = signal<{ id: ObjectId; article: Article } | undefined>(undefined);

  constructor(
    private readonly catalog: Catalog,
    private readonly overlays: Overlays,
    private readonly labels: Labels,
    private readonly renderer: RenderState,
    private readonly ephemeris: Ephemeris,
    private readonly station: Station,
  ) {
    this.bindPointer(renderer.surface.canvas);
    latest(
      () => {
        const id = read(selected);
        if (id === undefined || peek(this.article)?.id === id) return;
        return article(objectName(catalog, id)).then((found) => found && { id, article: found });
      },
      (found) => found && set(this.article, found),
    );
  }

  /** Something said of the tracked object. Without one it stays as it was, for the card to fade with, and reads nothing. */
  private said<T>(say: (id: ObjectId, last: T) => T, first: T) {
    return computed<T>((last) => {
      const id = read(selected);
      return id === undefined ? last : say(id, last);
    }, first);
  }

  private learn() {
    const { revision, survey } = this.catalog;
    set(this.known, revision + survey.revision + survey.identifications);
  }

  /** What waits to be chosen. Whatever is chosen or let go meanwhile takes its place. */
  private readonly wish = lastWish(() => set(message, MISSED));
  private forget() {
    this.wish();
    if (peek(message) === MISSED) set(message, '');
  }

  clear() {
    this.forget();
    set(selected, undefined);
  }

  select(id: ObjectId) {
    this.forget();
    open();
    if (id === STATION) this.station.want();
    this.learn();
    // Before the card of it is made.
    if (peek(selected) !== id) this.draws.set(id, (this.draws.get(id) ?? Math.floor(Date.now() / DAY_MS) - 1) + 1);
    set(selected, id);
    void enrich(this.catalog, id).then(() => this.learn());
  }

  /** Selects a relation of the tracked object, once what it needs is fetched. */
  follow(id: ObjectId) {
    this.forget();
    this.wish(async () => {
      await ensure(this.catalog, id);
      return () => this.select(id);
    });
  }

  /** The object that the last frame had in its middle, where the sky map is filled. */
  private centred: ObjectId | undefined;
  private reading = false;
  private lastRead = -Infinity;
  private readonly before = { id: undefined as ObjectId | undefined, map: -1, utcMs: NaN };
  /** Reads the sky behind the tracked object from the map of the last frame, if it is another than was read. */
  private look() {
    const id = peek(selected),
      sky = peek(this.sky),
      { before, renderer } = this,
      now = performance.now();
    if (id === undefined || !sky || this.centred !== id || this.reading) return;
    const map = renderer.skyMap.version,
      { utcMs } = sky.instant;
    if (before.id === id && (now - this.lastRead < READ_EVERY || (before.map === map && before.utcMs === utcMs)))
      return;
    const to = direction(this.catalog, sky, id),
      seen = to && renderer.apparent(to, state.options.refraction);
    if (!seen || seen[2] < renderer.horizonSin(state.options.refraction)) return;
    this.reading = true;
    this.lastRead = now;
    before.id = id;
    before.map = map;
    before.utcMs = utcMs;
    renderer.skyMap
      .luminance(seen)
      .then(
        (luminance) => set(this.behind, { id, utcMs, luminance }),
        (error: Error) => console.warn(error.message),
      )
      .finally(() => (this.reading = false));
  }

  /** The object that the view goes with, and its way there. */
  private followed: ObjectId | undefined;
  /** Whether it is the space station, which is down: the view waits where its next pass is highest. */
  private waits = false;
  private turn: { from: Heading; start: number; time: number } | undefined;
  /** Whether the view is on its way to an object. */
  get turning() {
    return !!this.turn;
  }

  /** The object that the view goes with, but not one that it waits for. */
  get led() {
    return this.waits ? undefined : this.followed;
  }
  /** The object with a ring around it. */
  get marked() {
    return peek(selected);
  }

  /** Once a frame: tells the card of its sky, turns the view to the tracked object and keeps it in the middle. */
  track(sky: Sky) {
    // Before the sky of this frame: what is on the GPU is the last one.
    this.look();
    this.learn();
    set(this.sky, sky);
    set(this.pixel, centrePixelAngle(state.view.fov, Math.max(1, this.renderer.surface.cssHeight)));
    this.centred = undefined;
    const id = peek(selected),
      waits = id === STATION && !peek(this.up),
      at = id === undefined ? undefined : waits ? peek(next)?.highest : peek(this.at);
    if (!at) {
      // Let go, or not known yet where it is.
      this.followed = this.turn = undefined;
      return;
    }
    const { view } = state,
      now = performance.now();
    if (this.followed !== id || this.waits !== waits) {
      this.followed = id;
      this.waits = waits;
      const from = { azimuth: view.azimuth, elevation: view.elevation },
        time = calm.matches ? 0 : turnTime(from, at);
      this.turn = time ? { from, start: now, time } : undefined;
    }
    const { turn } = this,
      to = turn ? turned(turn.from, at, (now - turn.start) / turn.time) : at;
    if (to === at) {
      this.turn = undefined;
      this.centred = waits ? undefined : id;
    }
    view.azimuth = to.azimuth;
    view.elevation = to.elevation;
  }

  /** The body whose disc is under a pixel, the nearest if one covers another; nothing behind the ground. */
  private discAt(sky: Sky, x: number, y: number) {
    const { catalog: c, renderer } = this,
      { cssWidth, cssHeight } = renderer.surface;
    const ray = unproject(x, y, state.view, cssWidth, cssHeight);
    if (renderer.hides(ray, state.options.terrain)) return undefined;
    let hit: ObjectId | undefined,
      nearest = Infinity;
    for (const id of bodyIds(c)) {
      const body = observedBody(c, sky, id)!;
      const radius = bodyOf(c, id) === 'moon' ? renderer.frame.moonRadius : body.angularRadius;
      if (
        body.distanceKm < nearest &&
        angle(ray, renderer.apparent(body.direction, state.options.refraction)) <= radius
      ) {
        nearest = body.distanceKm;
        hit = id;
      }
    }
    return hit;
  }

  /** The object at a tap: on it, or on its name. */
  private pick(sky: Sky, x: number, y: number, reach: number): ObjectId | undefined {
    const { catalog: c, renderer } = this;
    const disc = this.discAt(sky, x, y);
    if (disc !== undefined) return disc;
    const { cssWidth: w, cssHeight: h } = renderer.surface;
    // A name is larger than a star, and what is under it was not meant.
    const name = this.labels.hit(x, y, reach / 2);
    if (name?.distance === 0) return name.target;
    let best = name?.distance ?? reach;
    let hit: ObjectId | undefined;
    for (const mark of this.overlays.hits) {
      const distance = Math.hypot(mark.x - x, mark.y - y);
      if (distance < best) {
        best = distance;
        hit = mark.target;
      }
    }
    if (hit !== undefined) return hit;
    hit = name?.target;
    const test = (dir: Vec3, penalty: number) => {
      const apparent = renderer.apparent(dir, state.options.refraction);
      const p = project(apparent, state.view, w, h);
      if (!p) return false;
      const distance = Math.hypot(p[0] - x, p[1] - y) + penalty;
      if (distance >= best || renderer.hides(apparent, state.options.terrain)) return false;
      best = distance;
      return true;
    };
    for (const body of bodyIds(c)) if (test(direction(c, sky, body)!, 0)) hit = body;
    for (const { id, direction, magnitude } of movers(sky)) if (magnitude !== undefined && test(direction, 0)) hit = id;
    const limit = state.options.eye ? state.options.darkSkyLimit + 0.5 : Infinity;
    const ray = mul(transpose(sky.gcrsToEnu), unproject(x, y, state.view, w, h));
    const near = Math.cos(Math.min(Math.PI, best * centrePixelAngle(state.view.fov, h) + 0.055));
    // A bright star is meant rather than a faint one, but where every source there is stands on screen the faint ones are meant too.
    const bright = renderer.stars.drawnShare.at(-1) ? SURVEY_G : 0;
    // The same records the GPU drew: the stars of the survey tiles in the dispatched groups.
    renderer.stars.visit((r, row, id) => {
      const o = row * 9;
      if (r[o]! * ray[0] + r[o + 1]! * ray[1] + r[o + 2]! * ray[2] < near) return;
      const m = r[o + 7]!;
      const penalty = Math.max(0, m - bright) * 0.48;
      if (m > limit || penalty >= best) return;
      const at = starDirection(sky, [r[o]!, r[o + 1]!, r[o + 2]!], [r[o + 3]!, r[o + 4]!, r[o + 5]!], r[o + 6]!);
      if (test(at, penalty)) hit = id;
    });
    return hit;
  }

  // Pick from exactly the groups dispatched to the GPU. This runs only on a
  // tap, after drag and multi-touch recognition, with cached CSS dimensions.
  private bindPointer(canvas: HTMLCanvasElement) {
    // The tracked object is let go by a drag or by a tap on empty sky, and not as soon as the finger comes down: a tap on
    // another object only changes what the card says, and two fingers zoom on the one there is, as a wheel does.
    const clear = () => this.clear();
    onTap(
      canvas,
      (e, down) => {
        // A touch that stops the gliding sky chooses nothing in it (src/app/input/controls.ts).
        const sky = peek(this.sky);
        if (down.defaultPrevented || !sky) return;
        const hit = this.pick(sky, e.clientX, e.clientY, e.pointerType === 'touch' ? 18 : 10);
        if (hit !== undefined) this.select(hit);
        // Beside a panel it closes that first, and the card under it is there again.
        else if (peek(opened)) open();
        else clear();
      },
      clear,
    );
    // A name says that it can be chosen (src/app/ui/sky.css).
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType === 'touch' || e.buttons) return;
        canvas.classList.toggle('named', !!this.labels.hit(e.clientX, e.clientY, 0));
      },
      { passive: true },
    );
  }
}
