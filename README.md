# Stellune

A photorealistic sky as seen by one person standing at one place on Earth: WebGPU, spectral light transport,
JPL ephemerides, and a model of the human eye.

```
pnpm install
pnpm dev            # http://127.0.0.1:5180
pnpm build          # static output in dist/
pnpm preview        # serve the built site
pnpm format         # lay out the code (Prettier)
pnpm lint           # ESLint, with types; both are checked in CI
```

## Static site and client runtime

Astro (`astro.config.ts`) makes one HTML document for each page of `src/pages`, from the layouts and components beside them.
The home page, atlas at `/objects/`, individual entries, lessons under `/learn/` and
`/about/` contain their text, links and social metadata at build time.
Atlas entries are in `src/site/catalog.ts`, observing lessons in Markdown in `src/content/learn`. The artwork comes from
[NASA SVS](https://svs.gsfc.nasa.gov/5587/) and the [NASA Image Library](https://images.nasa.gov/).
Each entry links to the source and credits its creators.
`src/pages/atlas` makes the smaller sizes of the pictures: a page takes the one that its screen needs.

The pages of the atlas change one into another in place: Astro's router fetches the next page, and the browser moves between
two snapshots (`src/site/turn.ts`, `src/site/styles/motion.css`). Only layers fade and move, so nothing is laid out or drawn
again meanwhile; a picture that both pages have flies as the reader sees it, and its own size takes its
place when it has come. The next click counts at any moment. A page of another release, a failed request or a browser without
scripts gets an ordinary page load. `src/site/ui.ts` runs once in a document and binds each page as it comes. `/sky/` is a
document of its own with a policy and a graphics processor of its own: links to it carry `data-astro-reload`, and the
browser's own transition leads there and back. `pnpm check:motion` holds all this.

`/sky/` is the only way into the planetarium and opens the current sky. `/sky/?s=…` opens a shared scene: some forty
characters hold its time, view, place, air and switches to the last digit (`src/app/state/compact.ts`). The same can be
written out as parameters (`t`, `az`, `el`, `fov`, `lat`, …), as the lessons and the checks do.
The static shell loads the WebGPU engine and observing data in the browser. Left alone, only the
sky and a quiet time bar stay: the hours appear while the time moves or a pointer is on the bar, the
compass with the azimuth and elevation while the view turns, the field of view while it changes
(`src/app/timeline/attention.ts`), and the top row for a pointer at the top edge,
a tap or the keyboard (`src/app/ui/presence.ts`). Press / to
search, H for settings, L for labels or Space to pause. Dragging ends object tracking.
The speed of time stands by the play button while it is not the clock's own, and Now is gold while the sky is another one.
On the hours a gold mark is a sunrise or a sunset and a blue one an end of astronomical twilight (`src/app/timeline/daylight.ts`).
The crescent toggle applies a red filter and remembers the choice on this device.

Serve `dist/` at the origin root with directory indexes and redirects from `/sky` to
`/sky/` and the equivalent for other routes. Preserve query strings. Future server-backed
sessions, accounts and galleries can be routed separately from these files.
Old scene links at the root still forward to the planetarium.

Every picture has the display's own resolution, in motion too. Production decides when to draw from the spacing of the
animation callbacks and the time the GPU takes for a frame (`src/app/runtime/presentation.ts`). No more than two frames wait for
the GPU, so the sky stays close to the finger on a slow device.

- In motion, and for 225 ms after it, up to 45–60 pictures a second on 60/90/120 Hz displays, and as many as the GPU
  finishes when that is less.
- At rest about 30 a second, or 20 or 15 on a GPU that a frame keeps busy for longer.
- Ten seconds after the last touch, a sky in which nothing can be seen to twinkle, as by day, is drawn again only when
  it has turned by a quarter of a pixel, and at least four times a second.
- The GPU is given what no frame waits for, the tables of another place and the skies that will be needed next, after the
  frames and only as much as they leave time for: 70 % of the time between two of them, with the frame, as the last
  ones took it, and 85 % while the reader waits for a place or a landscape. So nothing that moves is held up by it, whatever the device and however warm it is.

The view moves once for each frame drawn (`src/app/input/gesture.ts`). The point that was taken stays under the finger exactly,
and each frame shows a touch at its average age, between its samples, so the motion is even when the screen samples
touches at another rate than it draws. A sky let go in motion slows down with a time constant of 325 ms, the notches of
a mouse wheel are spread over about 180 ms, and a trackpad zooms directly. Neither the glide nor the spreading happens
under `prefers-reduced-motion`.

A phone can take the GPU from a tab in the background, or end the page. `src/app/runtime/recover.ts` opens the same scene again.
If the GPU stops again soon, or for the third time in ten minutes with the page in view, the page asks first and offers a
report to copy: the reason the browser gives, the graphics processor, and what it was given and finished
(`src/app/runtime/loss.ts`). The report is sent nowhere; that the processor stopped, and during which work, is measured (see Measures).
Without WebGPU the page says which release has it, and leads to the atlas.

Use `?presentation=native` for uncapped native rendering. Development defaults to it for measurements. Use
`?presentation=adaptive` to exercise the policy there.

The build keeps the original HTML, CSS and JavaScript files and writes smaller Brotli and gzip copies alongside
them. A host that supports precompressed files can select `.br` or `.gz` by `Accept-Encoding` and send the
corresponding `Content-Encoding` with `Vary: Accept-Encoding`. Static hosts can serve the originals directly.

Open the app in a browser with WebGPU. A link such as `/sky/?t=2026-12-12T14:50:00Z&look=moon&fov=3&rate=0`
shows a waxing crescent from Kyiv. Scene parameters include `az`, `el`, `lat`, `lon`, `h`, `aod`, `ozone`, `p` (hPa) and `temp` (K) at sea level,
`look=<designation>` (`sun`, `moon`, a planet, `Sirius`, `M31`, `HD 209458`, `Gaia DR4 …`), `land=<landscape>` (the names in `src/app/places/landscapes.ts`; otherwise the landscape follows the region) and `rate`. The switches `terrain`, `milkyway`, `refraction`, `glare`, `mesopic`,
`chromatic`, `eye` and `labels` accept `0` or `1`. For a known epoch, supply IERS `dut1` in seconds and
`xp`, `yp` in arcseconds. For calibrating the eye, `scotopic=x,y` sets the white of rod vision and `cone=warm,cool`
the luminances in cd/m² where the cones keep half a stimulus's chroma (`src/render/display.ts`).

## Hosting

The site is files, served by Cloudflare Pages with no code of ours in between: every location answers from its own
cache, and requests for files are neither counted nor limited, whatever the number of readers. One address, `/t`, has code
(see Measures). The limits that do hold are of
files: 20,000 on the free plan (there are some 8,700) and 25 MiB each (the largest has 6.3 MB).

- `public/_headers` keeps `/assets/`, whose names have a hash in them, for a year. Everything else is asked for again with its
  ETag, as Pages does by itself: files of data keep their names when they change. The service worker holds what a visit has read.
- `404.html` makes a missing file a 404. Without it Pages would answer with the home page.
- `STELLUNE_ORIGIN` at build time is the address in the canonical links, the sitemap and the pictures of link previews. It is
  `https://stellune.pages.dev` unless set.
- `pnpm check:host <address>` compares what a host sends with `dist/`, byte for byte.

The job `cloudflare` of `ci.yml` publishes master when the checks have passed: as a preview, which `check:host` reads, and then to
the readers. It runs once the repository has the variable `CLOUDFLARE_ACCOUNT_ID` and the secret `CLOUDFLARE_API_TOKEN` (a token
with Account / Cloudflare Pages / Edit and nothing else). The project's own builds from Git stay off (Settings, Build, Branch
control: no automatic deployments for production, None for previews), for they know nothing of the checks. To go back to an earlier release, choose it in the dashboard under
Deployments.

When the site is up there, set the variable `MOVED_TO` to its address with the last slash. From the next push to master on, GitHub
Pages holds only `tools/moved.mts`: each page leads to the same page and scene at the new address, the front page to the sky,
and the installed copy of the old one is removed. What a reader has saved in the browser belongs to the address and stays behind.

For a domain of one's own, with its zone at Cloudflare:

1. Add it to the project under Custom domains. Cloudflare makes the DNS record, proxied, and the certificate. Add `www` with a
   redirect rule to the bare name, and turn on DNSSEC.
2. Set the variable `STELLUNE_ORIGIN`, and `MOVED_TO` with it.
3. Leave off all that rewrites pages: Email Address Obfuscation, Rocket Loader, Automatic HTTPS Rewrites, and the automatic
   setup of Web Analytics. The service worker refuses files that differ from their hash, so with any of these the app
   would not install. Make no Cache Rules: they would keep old data after a release.
4. Turn on Always Use HTTPS, TLS 1.3, HTTP/3 and 0-RTT.

## Measures

Two things are measured, and only at the site's own address: a copy elsewhere, a preview or a check sends nothing.

- **Cloudflare Web Analytics** counts pages, countries, browsers and Core Web Vitals. It needs the variable `STELLUNE_BEACON`, the token of
  the site from Web Analytics, set up by hand and not automatically. It is not loaded where the address of the page or of the one
  before holds a scene, for a scene has a place in it (`src/site/measured.ts`).
- **Visits to the planetarium**, one of twenty: the time until the sky is ready, the time between pictures in motion, the kind of
  graphics processor, how the visit ended. A processor that stops is always told. `src/app/runtime/measure.ts` sends them to
  `functions/t.ts`, which writes them to Workers Analytics Engine (`wrangler.jsonc`) for three months. `src/services/visit.ts`
  is the list of all that is kept.

`pnpm visits [days]` prints what they say: how visits end, the 50th, 75th and 95th percentile until the sky by graphics processor,
network, browser, country and release, the evenness of motion, and where processors stop. It needs `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_ANALYTICS_TOKEN` (Account / Account Analytics / Read), in the environment or in `.env`.

The free plan takes 100,000 requests to `/t` and as many rows a day. With one visit in twenty that is some two million visits; `ONE_OF` in
`measure.ts` changes it, and each row says for how many it stands. Beyond the limit messages are lost and nothing else happens:
`public/_routes.json` keeps every other address away from the code.

A reader turns it off in the settings, or with Global Privacy Control. The About page says all this in short.

## Being found

Whoever looks for the next eclipse or a bright star does not know the name of this site, so there are pages that answer them:
the calendar of each year with its Moon and planets, the eclipses, the stars, the constellations and the observing guides.
`src/site/almanac.ts` computes them while the site is built, from the ephemeris and the catalogue of the planetarium, and the
pages of `src/pages` tell them in the words of `src/site/guide.ts`; each row leads to that very sky. `tests/almanac.test.ts`
holds them against the tables of the USNO and NASA, and `pnpm check:pages` reads every built page as a search engine does. The years are this one and the next two, so the site is to be
built at least once a year; no address is ever taken back.

`src/layouts/Document.astro` gives each page its title, description, schema.org data and picture. `tools/build/release.ts` writes
`sitemap.xml` from the pages that are there. After a release `tools/indexnow.mts` tells Bing, Yandex and others which pages have changed. Google wants the
sitemap once, in its Search Console; `public/google….html` is the proof that the site is ours and has to stay.

## Installed app and offline copy

The production site installs as an app and works without a connection after one visit. `src/pwa/sw.ts` keeps the pages,
scripts and styles of one release, each checked against its build hash, and the observing data that the visits have
read. "Save for offline" in the settings downloads the rest in four packs: the wide sky for this decade and the next,
the faint stars for close views, the landscapes that no region asks for, and the ephemerides for 1900–2100. Data caches are named after their content, so a
release downloads again only what has changed.

A new release waits until "Update" is pressed and then reopens the same scene. If any of its files is damaged or
missing, the previous release stays. `tools/build/pwa.ts` writes `sw.js` and `offline.json`. The dev server has neither.
`pnpm data:icons` draws the icons and the install pictures again.

## Camera and display

The Sun and Moon have angular radii α = asin(R/d) at topocentric distance d. The camera starts at a vertical
field of 70°. Zoom is rectilinear up to 60° and transitions toward stereographic at 120°. The readout shows
the Moon's physical diameter in arcminutes and its displayed pixel diameter at the centre of the frame.

In wide views the Sun and the Moon keep a minimum diameter of about 24 CSS pixels at the frame centre.
This approximates the [half-degree disc](https://science.nasa.gov/mission/hubble/multimedia/hubble-glossary/)
at the [CSS reference distance](https://www.w3.org/TR/css-values-4/#reference-pixel) of 28 inches.
The minimum tracks their distances, and fades out while the two are near each other in the sky, so that an eclipse has
the physical discs. At the horizon it stays: a larger disc touches the skyline with its upper and its lower limb when
the body does, and until it is some diameters up it stands beside its place by less than its own radius (`discLift` in
`src/render/display.ts`).
Closer views magnify the physical disc. Sky lighting, shadows and photometry always use the physical radius.

`DisplaySurface` follows the canvas device-pixel box and browser pixel ratio, scaling both axes together
at the GPU texture limit. It uses Display P3 only when both the screen and WebGPU canvas report support.
The fallback is sRGB. Both use the same D65 white, automatic exposure, luminance curve and SDR transfer.
Screen diagonal, eye distance and peak luminance cannot be inferred reliably from CSS pixels. The app
does not ask for them or override exposure from stored preferences or links.

## The idea

The observer never moves, so the image depends only on direction and time. Each piece of work is done at the rate
its cause changes, and no faster:

| When | What is computed |
| --- | --- |
| Once per place | The atmosphere medium and its optical top; the refraction tables and what each ray to the eye meets on its way; the light of the Sun inside the air, bent by it; multiple-scattering LUTs; the line of sight of every row of the sky map, bent by the air, and the night's own light along it; a table of the zodiacal light, black bodies and nebulae through the air at each elevation; the landscape of the region (when it changes: decoded, mipmapped and encoded on the GPU to BC7, or to ASTC on phones) |
| Once per place, ahead of need | The sky lit by the Sun at 45 heights, by 256 elevations and 33 azimuths from the Sun, in pieces between the frames: first the heights that the Sun and the Moon are about to come to. |
| When the Sun or Moon moves measurably | Four of those skies around the height of each source are mixed into one and laid around its azimuth: the 8×8 tiles of the 512×256 sky map that are in view and not behind opaque ground, and the 2,048 hemisphere samples used for exposure. No ray is integrated for it. |
| When the camera moves | Newly visible sky tiles and a list of star catalogue cells that can intersect the view, including margins for motion and refraction. |
| When the view or sky changes | The scene pass renders sky, landscape, Milky Way and zodiacal light. The Sun, the Moon, nebulae and dark clouds need all 16 bands in every pixel, so a second pipeline draws them in the rectangles they can reach. |
| While the eye is adapting | Exposure, colour adaptation and illumination. A stationary wide view reuses the settled meter, and a magnified one its sums of the scene and the Moon. |
| Every visible frame | The GPU projects candidate stars and planets, draws visible points with scintillation, and applies glare, tone mapping and temporal dithering. |

The sky of one source depends on three angles only, the elevation of the view, its azimuth from the source and the
height of the source, because the observer stands still and the air is alike all around. So the integrals over the lines
of sight belong to the place and not to the time, and every frame of fast time, or of a drag along the time bar, has the
light of its own instant. The Moon takes the same skies in its own colours. The light that the aerosol scatters once is
kept without its phase function, the sharpest thing in the sky, which every pixel of the map then gets exactly. A frame
that needs a sky not made yet makes it at once. If a hand throws the time further than there is time for that, every
second height stands in for it for a few frames, which shows the light of the instant within 3.3 % over 95 % of the sky.

Before a frame is shown, the tiles that the camera has uncovered are filled. Manual time changes reset adaptation
immediately. The hemisphere samples keep exposure independent of camera direction in wide views.

What takes long comes while the sky goes on: a landscape, the maps of the Milky Way and the Moon, the tables of another
place. The GPU gets that work after the frames, in portions that fit into the time they leave (`src/render/turns.ts`), so
a landscape of some 20 megapixels is copied and compressed 64 rows and a few columns of blocks at a time. When it is there the
picture does not jump. The last one stays over the new one and gives way to it in half a second or so
(`src/render/fade.ts`), at the full rate of frames even if the time stands still and a picture would otherwise stay for a
quarter of a second. The same holds for stars whose tile has arrived. If the camera turns meanwhile, the last picture is read
where its light came from, which is exact, as the observer does not move. A picture that nothing is arriving in is the same to
the last bit as without all this.

The skies are integrated in 16 spectral bands, four at a time, and kept as the logarithms of XYZ and scotopic luminance in
16 bits, within 0.03 %. They are mixed as fourth roots, which change so evenly in twilight that few heights are enough.

## Physics

- **Time and frames.** JPL DE440s, cut into per-decade chunks with the original Chebyshev records, unmodified.
  The chain includes TT/TDB/UT1, IAU 2006 frame bias and precession, the 77 terms of
  [IAU 2000B nutation](https://github.com/liberfa/erfa/blob/master/src/nut00b.c), GAST, polar motion and
  WGS84 geodetic ENU. It accounts for light time, solar gravitational deflection, aberration and parallax.
- **Atmosphere.** A spectral model in 16 bands of 25 nm over 380–780 nm:
  - Air is a hydrostatic US Standard 1976 column with Rayleigh cross sections from Bodhaine 1999.
  - Ozone uses [Bremen cross sections at 233 K](https://doi.org/10.5194/amt-7-625-2014).
  - Aerosol has a boundary layer, the free troposphere's background ([OPAC](https://doi.org/10.1175/1520-0477(1998)079%3C0831:OPOAAC%3E2.0.CO;2)) and a stratospheric layer.

  The top is not fixed at 100 km. It is derived as the altitude above which singly scattered twilight sunlight, on
  the most demanding (grazing) ray, stays below a tenth of the natural night sky. That gives about 208 km. The sky
  is integrated along 256 lines of sight, which the air bends, by 64 steps each. Multiple scattering keeps the phase functions: each order of the light field is
  stored as spherical harmonics over height and Sun angle and scattered into a 4D density table (Bruneton-style),
  including the light passed between the sky and the ground. Scaled half floats keep twilight values. Airglow is evaluated in two emitting shells at 90 and 275 km
  with the van Rhijn slant factor and a diffuse night component.
- **Refraction.** Ray integration through the same air column, tabulated per place. One set of rays gives where a thing is
  seen and how much of its light is left: at the horizon the bent ray meets more air than a straight line, and a disc
  is seen flattened and gives less light. Sunlight and moonlight on their way to the air that scatters them are bent by the
  same rules, which sets the height of the Earth's shadow, and with it the brightness and colour of twilight. The line of
  sight through the lit air is bent too. Only light on its way from one scattering to the next stays straight.
- **Sun.** Spectral irradiance at the actual distance, with limb darkening.
- **Moon.** [Kieffer & Stone (2005)](https://doi.org/10.1086/430185) ROLO coefficients from 18 filters
  bracket the visible spectrum, scaled by 1.073 to the SI-traceable [air-LUSI](https://doi.org/10.18434/mds2-3397)
  measurements (stable within 1% over four phases; NIST Whipple 2012 confirms it independently to 0.3% on average).
  Integrating the interpolated reflectance over each 25 nm band sets the
  absolute level. The pattern is a map of the surface's reflectance from the
  [LROC WAC mosaic](https://doi.org/10.17189/a6a1-mw73) under one law for the whole Moon: Hapke's (2012), with the median of
  [Sato et al. (2014)](https://doi.org/10.1002/2013JE004580). DSCOVR EPIC images of ten dates, 4°–14° from full, differ from
  it by 0.038 mag RMS per 1′ patch; nothing independent has tested it at larger phase angles. The integration resolves the
  lit chord even for thin crescents. The night side is lit by an Earth of measured brightness, colour and phase ([Robinson 2025](https://arxiv.org/abs/2507.22258)). The Moon occludes the background.
  The scene stores the Moon's transmitted XYZ separately from the night sky. For SDR, the sunlit
  surface and its optical glare share a local exposure based on the mean luminance of that surface
  through the air, and shown as its fourth root however low the Moon stands, until the eye's own exposure serves both. So a
  crescent keeps its phase down to the horizon. This keeps [lunar maria](https://science.nasa.gov/moon/viewing-tips/) visible at full
  Moon and prevents changes in the disc's pixel area from driving the eyepiece meter. Earthshine would be black at that
  exposure, though the eye sees it beside a thin crescent. It is shown by its contrast with the sky and with the Moon's own
  stray light: plain at a crescent, lost in the glare from half Moon on. How light it is shown is a choice of the display.
- **Every source of Gaia DR4.** In a view of about a degree, or of one or two minutes of arc in the thick of the Milky Way (0.6′ in the core of ω Centauri), the planetarium
  reads all sources there from ESA's own Parquet files, 2,000,033,276 in the whole sky (`src/astro/archive.ts`). An index of 3.7 MB
  (`pnpm data:archive`) says which bytes; up to six pages of 20,000 sources are drawn, 1 MB each. They are asked for while the view still closes in, and
  their stars come out of the glow of the Milky Way as they take over its light. Each can be chosen, and found by
  its number (`Gaia DR4 4057481717933351296`). Their light leaves the Milky Way while they are drawn as points. Without a connection, or with
  the browser's data saver on, the sky ends at the survey below. `pnpm check:archive` reads the real archive.
- **Stars.** One survey of 1,950,303 stars (`public/data/sky`, `src/astro/survey.ts`): HYG v3.8 and Gaia DR4 to
  G 11.5, normalized once by `tools/build-sky.mts`. Each star is wholly from one catalogue: a star of HYG that Gaia measured well
  is taken from Gaia and keeps its names, bright, fast and unresolved ones stay HYG's (the Hipparcos solution), and every other
  source is a star of its own. The two are in different files, as their licences ask. No star is there
  twice: a source without a motion is matched where it was seen in J2017.5, and a star of HYG that has the light of a pair is taken
  from Gaia once its companion is a star too. Gaia's V and colour come from the source's own spectrum, else
  from G and BP−RP by the medians of 886,667 stars that have a spectrum. Stars are
  tiled by HEALPix in five magnitude levels, Stellarium-style, those of HYG always in the 12 base pixels and Gaia's by level: V < 6 in the 12 base pixels, V < 8 at order 1, V < 9
  at order 2, V < 10.5 at order 3, the rest at order 4. A tile is the GPU records as they are uploaded, then the Gaia
  source_id, G, BP−RP, radial velocity and provenance of each star; a star's id is its tile's first id plus its row.
  The first three levels are drawn in every view, the fourth in views narrower than 25° and the last narrower than
  9°; a view loads only the tiles it intersects. Rendered with Planck spectra, a Moffat point-spread function, the
  Crumey 2014 visibility threshold, and scintillation. Proper motion, parallax and aberration are applied on the GPU.
- **From the eye to a telescope.** Below a field of 1° the view becomes that of a telescope above the air: the blur of the
  air goes with the fourth power of the field, so that a planet a few arcseconds wide shows its surface (`seeing=` or `psf=`
  in the URL keeps the air). The light and the colour that the air takes stay taken.
- **Surfaces of planets.** Mars, Jupiter with the Great Red Spot in its place, Saturn with its rings, Uranus and Neptune are drawn
  from maps of what they reflect, measured by Hubble, Mars Global Surveyor and Cassini. The light is Stellune's own: the
  phase, the darkening toward the limb in each colour, the rings' shadow on the globe and the globe's on the rings.
  A map only moves light over the disc, and the magnitude stays the published one
  ([spec/planets.md](spec/planets.md)). `maps=0` in the URL leaves the discs even.
- **Surfaces of stars.** On a star the view goes on below 0.002° until its disc opens. The angular size
  follows from the magnitude and colour temperature alone, and agrees with interferometry within about 10 % for most
  bright stars. What the disc shows is a **procedural reconstruction, not an observation**, and the app says so in the
  view (`src/physics/photosphere.ts`): granules sized by temperature and gravity after Trampedach et al. (2013), a few
  giant cells on a red supergiant after Chiavassa et al. (2009), broad unevenness, spots and faculae that drift faster
  at the equator on cool dwarfs, limb darkening. Temperature sets brightness and colour together. The seed is the
  star's own catalogue direction, so a star looks the same every time. The disc sends exactly the light of the point it replaces.
- **Objects.** An object is a number (`src/astro/catalog.ts`): the survey's stars first, then the Sun, the Moon, the
  planets, the constellations, the deep-sky objects and the exoplanet hosts fainter than the survey. What each is, is
  called and relates to (every designation in every catalogue, its extent, the other components of a multiple system,
  the planets of a host, neighbouring deep-sky objects) is compiled offline into columns (`tools/build-catalog.mts`,
  `public/data/sky/catalog.bin`); relations are id ranges, and a new catalogue extends the compiler, not the app.
  Positions are ICRS astrometry at J2000 or a Solar System body from the ephemeris. Catalogues are cross-identified
  when the data are built, by exact keys: a host from the NASA Exoplanet Archive is matched by name and position to its star in the
  survey and becomes that star, not a second point. Designations reduce to one key
  (`src/astro/designations.ts`): "α¹ Centauri", "Alpha-1 Cen" and "alp1cen" are one, as are "Gliese 559 A" and
  "GJ 559A". Search, a tap on a drawn point, an atlas mark, a relation and `look=` all reach the same id. HIP,
  HD and HR numbers resolve through sorted columns; a Gaia DR4 source_id through the HEALPix pixel in its bits,
  which names the survey tiles to read. The atlas layers are bucketed by the same HEALPix pixels
  (`public/data/sky/atlas.bin`).
- **Milky Way.** All the light of the stars that are not drawn. The 1,998,085,310 sources of Gaia DR4 from G 11.5 on are summed one by
  one in V, with their colour (`tools/harvest-gaia.sh`, `tools/build-milkyway.mts`), and nothing is calibrated afterwards. Each is spread
  over the width that holds sixty stars of its brightness, so that the map shows dark clouds and no blurred stars. The survey's own levels
  have a small map each, and the scene adds what no point of the view gives (`src/render/starlight.ts`): levels drawn only in narrower
  views, tiles still on their way, and stars under the eye's threshold. So the light of every star is in the sky once at any zoom.
  Starlight that the dust of the Galaxy scatters, at most about a third more in [Masana et al. (2021)](https://arxiv.org/abs/2101.01500), is
  not modelled.
- **Zodiacal light.** Logarithmic interpolation of [Leinert et al. (1998), Table 16](https://aas.aanda.org/articles/aas/pdf/1998/01/ds1449.pdf#page=36)
  in S10, with a bounded extrapolation near the Sun.
- **Landscape.** A photographed panorama without its sky gives the ground's albedo and its coverage of each
  direction; Stellune lights it. The landscape stands for the kind of region (`src/app/places/landscapes.ts`): deserts,
  temperate land, and flat ground of snow at the poles or of grass elsewhere. Four more, photographed by day, are chosen
  by name. Albedo comes from the photograph's own sky where it has one (all of Poly Haven and Open HDRI) and otherwise
  from a white anchor (the brightest 1 % of the ground is white paint). What the light of the day left in a photograph
  stays in its albedo: shadows, slopes toward the Sun, haze before far hills. North comes from the stars in the
  photograph (Rogland, ±0.02° by jackknife), by day from the Sun and from the skyline against terrain heights
  (`tools/landscape/north.mts`, to a degree or two), or from the package. The land is then lowered, by up to 18° and
  smoothly with azimuth, until its broad skyline lies on the horizon (`tools/landscape/level.mts`): the hills of a
  place that is not the observer's would hide the lowest sky. Trees and houses keep their height. An RGB → spectrum basis of two logistic edges turns the albedo into 16 bands. The ground is
  Lambertian, lit by the sky irradiance on a horizontal surface and by the Sun (and the Moon after sunset) above its
  horizon. The scene pass reads it with at most one texture sample per pixel and none above the horizon.
- **Eye.**
  - The eye gets the light on its retina and its own last state. Nothing in it knows a planet or a field of view. To the
    naked eye the light is the sky hemisphere's, independent of the camera. Magnified M times (against the reference
    viewing distance of CSS), 1/M² of that view stays on the retina and the frame takes its place.
  - The frame is metered as the retina gets it (`src/render/shaders/meter.wgsl`): scattered by the optics of the eye, then
    the mean log luminance under a Gaussian of 0.165° of the magnified image. This is model 7 of
    [Vangorp et al. (2015)](https://doi.org/10.1145/2816795.2818086) as its authors run it in
    [HDR-VDP-3](https://github.com/gfxdisp/hdrvdp). The gaze rests on each place in proportion to its light, which is
    an assumption.
  - The luminance that the eye is adapted to is shown mid-grey at 50 cd/m². Above, it gets lighter with its cube root,
    the luminance-level adaptation of CIECAM02. Venus stays brighter than Uranus although each has the eyepiece to itself.
  - CIE MES2 mesopic vision for luminance.
  - Colour by stimulus. A pixel keeps its chroma when the adapted state is cone-driven (MES2 m) or when its own
    photopic luminance is enough for the cones, L / (L + σ). σ is lower for reds and yellows than for greens and
    blues, after [Shin, Yaguchi & Shioiri (2004)](https://annex.jsap.or.jp/photonics/opticalreview/TOC-Lists/vol11/11d0265tx.htm).
    The twilight glow, the Moon, planets and bright stars stay coloured at night while the dark sky does not.
    What the cones do not carry is shown at the scotopic white, a blue-shift convention ([Thompson, Shirley &
    Ferwerda 2002](https://ftp.math.utah.edu/pub/tex/bib/idx/jgraphtools/7/1/1-12.html)), not a measurement. σ and
    the white are calibration (`src/render/display.ts`), not part of the contract.
  - [CIE 146 disability glare](https://www.cie.co.at/publications/cie-collection-glare-2002). Near the Moon,
    24 flux-weighted regions distribute stray light over the illuminated crescent and earthshine.
  - CAT02 chromatic adaptation. Its CIECAM02 degree weakens with the same cone response to the adapting light, so it
    fades out toward scotopic vision instead of holding at 0.82. Its time course is measured
    ([Rinner & Gegenfurtner 2000](https://doi.org/10.1016/S0042-6989(00)00050-X)): 60 % at once, from the surroundings,
    and 20 % each with a half-life of 67 ms and 19.6 s, from the retina itself.
  - A magnified view has a white of its own at every place (`src/render/shaders/white.wgsl`), so a warm disc and the blue
    sky behind it do not share one. It is found in the frame it is applied to. The fast part follows the light at the
    place. The slow part follows the gaze, which wanders meanwhile, and is the eye's memory: zoom from a blue dawn to Venus
    and the dawn fades from its colour over a minute. The part at once fades with the surroundings. The Moon's light counts
    here too. The colour shown is what the eye makes of the measured spectrum. The spectrum does not change.

- **Labels.** A name helps to find what the scene already holds and adds no light of its own. Names are placed in order
  of importance (the selected object, the Moon and the Sun, planets, named stars, the atlas), each at the cheapest of
  eight sectors around its object: never over another name or a body, away from light, detail, the ground and the edge
  (`src/app/sky/placement.ts`). A name keeps its place until another is clearly better, and is left out when none is good.
  From 65° inward more stars have one: each that is the brightest within a distance on the screen, which gives about a
  dozen on a phone (`src/app/sky/prominence.ts`). Turning the view does not change which. A name chooses its object as the
  object itself does.
  The picture behind them is the displayed frame, reduced on the GPU to 128 × 64 cells and read back at most twice a
  second (`src/render/backdrop.ts`). Text takes the least opacity that reads over it, then a thin dark edge. Its trace
  of colour comes from the object's spectrum, not from the screen (`src/app/sky/tint.ts`). A name goes when the adapted
  eye could no longer see the object. The weights, contrasts and the visibility limit are design choices, not
  measurements.

## Layout

```
src/astro/      time scales, ephemeris reader, Earth orientation, apparent places, satellites, the catalogue of objects by id
src/physics/    atmosphere medium, refraction, spectral constants, sources, lunar photometry
src/render/     frame scheduling, persistent GPU resources, passes, projection, timer, WGSL shaders
src/app/        the planetarium: main.ts wires it; its page is src/pages/sky.astro
  runtime/      world loading, real air (liveAir.ts), the clock, moves between places, frame cadence, device loss, dev harness
  state/        settings and what the app reports (Quant signals), the scene as an address
  ui/           panels, the object card, search, icons: Quant JSX over the state, each part with its styles
  input/        pointer, wheel and keys; how the sky follows a finger
  sky/          names and atlas lines over the sky, their places and colours
  objects/      picking and tracking, what is said of an object
  timeline/     the time tape, its compass, sunrises and sunsets
  places/       the reader's place, what services know of it and of its air, time zones and landscapes
src/services/   the services outside the site: what each one gives (services.ts), and how it is asked (ask.ts)
src/jsx/        the JSX runtime: ownership for Quant under dom-expressions
src/pages/      every page by its address; src/layouts and src/components are what they are made of, src/content the lessons
src/site/       what the pages say: atlas, almanac, guides; their script and styles
src/pwa/        service worker, offline copy, updates and installation
spec/           the semantic contract (semantics.ts) and its freeze (freeze.json)
tools/          build scripts for the data in public/data (ephemeris, stars, Milky Way, landscapes, spectral tables)
checks/         headless Chrome: scene captures (check:gpu), angular invariant (check:angular), benchmarks, probes
tests/          vitest: astronomy against fixtures, physics, photometry, projection
```

The place comes from the device (rounded to 0.01° at once), from a search by name, or from numbers typed in. Its height
and air are read without a key from Open-Meteo (Copernicus DEM, weather, CAMS aerosol) and NASA POWER (ozone, monthly
means) and only after the reader asks: `src/app/places/sources.ts`. `src/physics/measuredAir.ts` turns the model's own
formulas round to get its sea-level settings. The Ångström exponent, albedo and asymmetry of the aerosol and the spectral
albedo of the ground stay the model's: no such service measures them. Open-Meteo's free service is for non-commercial use.
`pnpm check:place` plays the services.

The space station is in the sky at any time since 2021 that NASA has published its way for, whether a reader looks for it or not
(`src/app/objects/overhead.ts`). For the days around now that is a small file of the site, renewed each day by `.github/workflows/orbits.yml`
without a build. Any other day is read by `src/services/orbits.ts` from the branch `data/orbits` of this repository, once the time shown has stood a
moment. To choose it (search, or `?look=ISS`) adds its card with its passes, and a button there draws its path. These passes are found in the page (`src/app/objects/stationPass.ts`), and `pnpm check:station` shows
one with a trajectory from `tests/fixtures`. `pnpm check:awake` counts what the station asks of the app by where it is: frames, names and scenes
in a second. With `--build=../other` it counts another checkout beside this one.

`src/services/services.ts` lists every address outside the site, with how long its answers are good for and how they are
checked. The scripts of the built pages may connect to these and to the site alone (Content-Security-Policy,
`src/layouts/Document.astro`). Pictures of the object card come from Wikimedia Commons, as images and not through scripts.
`src/services/ask.ts` is the only way to them. It asks nothing before the reader does, shares one request between all who
wait for it and between tabs (Web Locks), tries once more after a failure that may pass, and leaves a service alone that
asks for it. Answers about the air stay on the device (Cache Storage) and stand in when the network fails. "Forget" stops
what is under way and deletes them in every tab.

`src/app/main.ts` wires the world, UI and clock together. The panels (`src/app/ui/*.tsx`) are Quant JSX: dom-expressions
compiles each element to a template and each dynamic expression to one Quant effect on its node (`tools/build/jsx.ts`),
over a small ownership layer (`src/jsx/rxcore.ts`), which also has `latest`: ask again when a signal changes, take
the answer to the last question alone, and abort the others. What else was proposed for that layer, and why it was not
added, is in `spec/rxcore-cases.md`. Components read signals (`state/settings.ts`, `state/shown.ts`, `objects/finder.ts`) and
call actions; a frame writes finished texts to signals, and an unchanged text goes no further.
`src/astro/scene.ts` compiles steady sources once at world load. Point spectra, equal-area
emission grids and radial extinction profiles reach the GPU through the existing points and
scene passes. Survey tiles still stream on demand, and `src/astro/sky.ts` supplies the moving sky.
`src/render/frame.ts` schedules the passes using the dirty graph in `state.ts`. Atmosphere, sky map,
scene, points and display own their respective resources. Display also handles adaptation.

The [rendering architecture contract](spec/architecture.md) defines ownership, invalidation,
physical equivalence and the evidence required to replace a rendering path. It distinguishes
current checks from proposed performance budgets and the M0–M10 migration plan.
See the [M0 measurement record](spec/m0.md) for the baseline and the [M2–M10 record](spec/m10.md)
for each stage's evidence, costs and open limits.
The [scene cost record](spec/scene-cost.md) gives the cost of each part of the scene pass, and the
[frame cost audit](spec/frame-cost.md) the cost of the whole frame, with the baseline for later changes.
What got worse on purpose is in the [accepted regressions](spec/regressions.md), with its size and reason.

Run `pnpm data:catalog` to rebuild both packed files. Deploy `catalog.bin`, `atlas.bin` and the
client together. Format v3 delta-encodes 32-bit integers and shares nonstellar directions with the catalogue.

## Semantic contract

[spec/semantics.ts](spec/semantics.ts) defines each quantity that passes between layers once. Each entry gives
its meaning, frame, unit and time scale, what it includes and excludes, the code that produces it and the oracle
that judges it. Tests and checks take their tolerances from it with `tolerance(id, case)`. No tolerance is written
in a test.

A tolerance is the sum of four terms. Each term is either derived from a published bound, measured against the
oracle or allocated as a reserve that has not been separated yet:

```
ε_allowed = ε_source + ε_model + ε_numeric + ε_approximation
```

Only the last three are Stellune's own error. `ε_source` covers the oracle's uncertainty and conventions. Some
entries have a requirement, which bounds only Stellune's own error. For example, positions on the sky must not
move a disc by more than 0.15 px at the deepest view (0.2° over 2160 rows, 0.05″). The oracles are ranked:

- **Reference:** an independent implementation of the same definition, such as ERFA/SOFA, JPL Horizons or the CIE
  tables.
- **Measurement:** an observation of the real sky or light.
- **Peer:** another model of the same thing, such as Horizons' standard refraction or Stellarium. A peer can reveal
  differences but cannot show that a result is correct.
- **Invariant:** a property that must hold for every input.

`pnpm test` lists the remaining debt: entries without a check, entries judged only by peers and allocated terms.

[spec/freeze.json](spec/freeze.json) stores each entry's version, a hash of its meaning, its oracles and its
tolerances. It also stores the SHA-256 of every input the results depend on: the ephemeris, catalogues, CIE tables,
generated band tables and reference fixtures. `pnpm test` fails when these disagree with the contract or data.
After a deliberate change, such as refetched fixtures, rebuilt data or a new budget, run `pnpm freeze`. Then review
the diff, where loosened tolerances are flagged. `pnpm freeze` refuses a changed meaning unless that entry's version
is bumped. Results produced under different versions are not comparable.

Horizons returns slightly different answers near the present after IERS updates its predictions. The fixtures are
therefore frozen copies. Refreshing them is a separate, reviewed change.

## Checks and CI

Run `pnpm check:site` after `pnpm build` to check the generated documents, direct URLs,
mobile navigation, loading of the WebGPU bundle, scene links and observing controls.
`pnpm check:panels` goes through the states of the interface as someone would, and looks for jumps and dead ends between
them, and reads what the card says of real skies; it also chooses objects by their names.
`pnpm check:mobile` runs the planetarium on a phone-sized touch screen, takes its GPU away, and opens the site in WebKit
and Firefox (`pnpm exec playwright-core install webkit firefox`).
`pnpm check:pwa` stops the server and opens the site again, downloads a pack, offers a damaged release and a good one.
Set `STELLUNE_BASE` for the build and the check to test a site under a path.
`pnpm check:host <address>` compares a host with the build (see Hosting).

CI checks a pull request by what it changes (`tools/ci/plan.mts`): words and unit tests get the build with its tests; the
interface, the pages and the services get what drives them in a browser as well; anything else gets everything. The frames
are compared with those of master for every change of code. A merge that leaves master with the very files that passed is not
checked again: its frames are kept for the next branches and the site is published. All of it runs on master every Monday,
and for any branch with `gh workflow run ci.yml --ref <branch>`. The render checks use WebGPU on
SwiftShader (`STELLUNE_GPU=swiftshader`), in jobs of about equal length on ARM runners; `check:gpu` runs in Google Chrome
on x86. A job runs all of its checks, also after one that fails, and lists their times in its summary. `--shard=1/2`
gives a job half of a check's cases. Every job keeps `checks/out/` as an artifact, and the `ci` job sums up the matrix.
The app itself keeps the light of the last three places on the device (`src/app/runtime/keptAir.ts`). The tables are made
of it in one pass in place of eight, the same to the last bit (`pnpm check:kept-air`). It is found by the browser, the
processor, the programs and all that they read, so whatever changes, it is computed anew.

The atmosphere tables of a place are computed once and kept from run to run in `.tmp/kept` (`checks/kept.ts`); the checks
whose subject they are compute them each time. SwiftShader judges correctness. Frame times need a real GPU.

`pnpm check:oracle` runs the [Observation Oracle](spec/observation.md), the contract freeze, WGSL
model probes and WebGPU sprite checks. It tests light transport before perception, including absolute
XYZV illuminance through the atmosphere, conservation across zoom and resolution, and exposure
integration. The reference and its synthetic scenes stay outside the application bundle.

`pnpm check:models` runs the production WGSL for star directions, the MES2 coefficient and pixel-integrated
point flux against double-precision calculations. See [validation results and limits](spec/validation.md)
for the sample, references and measured errors.

`pnpm check:photometry` measures WebGPU output against the [ASTM G173 solar spectrum](https://www.nlr.gov/grid/solar-resource/spectra-am1.5),
[Paranal twilight observations](https://www.aanda.org/articles/aa/pdf/2006/31/aa4992-06.pdf#page=5) and
[moonlight measured near Vienna](https://doi.org/10.1093/astrogeo/atx025). It also checks the displayed crescent,
full Moon contrast and clipping across zoom levels, automatic exposure and fractional pixel scaling.
The comparison to V surface brightness uses an approximate
photopic zero point of 108000 cd/m².

`pnpm check:cycle` follows a moonless dusk, night and dawn and a full-Moon night from Kyiv. At the zenith, the
horizon toward and away from the Sun, the Moon and Arcturus it prints the light (absolute XYZ, xy, luminance) and the
display (XYZ, xy, luminance, chroma). It checks the observer's invariants (`eye.colour`). With a baseline from
`pnpm check:cycle --record` on the same GPU, it also requires the physical sky pass to be unchanged
(`sky.radiance.stability`) and photopic scenes to display as before. Record the baseline before a change to the eye or
the display.

`pnpm check:angular` renders the analytic disc coverage (`?geometry=1`) of the Sun and the Moon. It checks
the physical radii and the displayed lunar radius separately. It covers FOVs
from 0.5° to 140°, three viewport shapes, and the disc both centred and off-axis. It rebuilds rays from the pixels
and requires the following:

- Every limb crossing lies within 0.15 px of α from the centre.
- Every partly covered pixel puts the limb at α to within 0.01 px, or within 0.05″ where a pixel is only an arcsecond
  or two (float32 is the limit there).

`pnpm check:invariants` is for a change of representation that must not change the sky. Record with
`pnpm check:invariants --record` before the change, then run it after each step on the same GPU. It compares:

- every `check:gpu` scene and the atlas layers, wide and zoomed, with the scintillation clock frozen;
- the scene, points and mask targets, bit for bit (points within the half-float rounding of their blend order, with
  nothing moved);
- the adaptation state;
- the page as shown, to one code value of dither;
- the search rows, the info panels, the relations and picking by tap.

`pnpm check:invariants --base=../base` compares with another checkout instead (with its own `pnpm install`), both
rendered in one run. CI does this for every pull request, on SwiftShader, against the commit the branch left master at.
A commit that changes the sky or the catalogue on purpose names what it changes on a line of its message (`Changes-sky: jupiter, noon`); any other difference fails. Speed is not compared there: that needs a real GPU (`pnpm bench:ab`).

`pnpm check:relations` needs no reference at all. It requires one page to agree with itself: a whole turn in azimuth is
no turn, the eye, the glare and the gamut of the screen change the picture and not the light, frames without time leave
the sky alone, and a sky does not remember the ones seen before it.

`pnpm check:field` integrates the surface kernel of the points pass at chosen pixels and compares it with a Float64
quadrature: discs from 0.02 px to larger than the view, thin crescents, a flattened Uranus, and synthetic Jupiter and
granulation fixtures that carry detail finer than a pixel. Deliberate faults must be detected. `pnpm check:observer`
compares whole planet images in the running app with an independent observer that starts from the ephemeris.
`pnpm check:starlight` sums the stars and the glow of a part of the sky at fields from 100° to 12° and compares them with the sum over the
files, star by star. `pnpm check:planet-maps` follows every ray for the planets with a map: the belts, the limb, the phase, the rings and both shadows.
`pnpm check:halo` follows a bright disc through seeing, the eye and the display at zooms from 0.2° to 0.0025°, with the air
kept: the seeing keeps the air's width, the eye adapts as the published model says, and the exposure of a resolved disc holds.
`pnpm check:white` compares the white of every place of a magnified view with a Float64 model on every pixel, for the
Moon, planets by night and by day, and a dusk, and in the first frame after a turn or on a new target. The eye must paint
no pattern on a disc.

`pnpm check:invalidation` counts the projections, modulations and meter runs each isolated change causes.
`pnpm check:work` checks that invisible detail, sources out of view and added models cost no extra evaluations.
`pnpm check:scale` compares one sky on two pixel grids, and `pnpm check:mutations` runs it against faulty shaders.

`pnpm check:envelope` counts what a frame asks of the GPU at rest, in a turn and under a new sky (passes, workgroups,
draws, writes, bytes) and the memory the app keeps, and holds them to [spec/envelope.json](spec/envelope.json). They do
not depend on the machine, so CI requires them. The [M11 contract](spec/m11.md) says what a change may do and what is
lost when something fails.

`pnpm check:alloc` measures what a steady frame allocates on the JS heap: clock stopped, clock running, daylight, and the
camera turning. It fails above each scene's ceiling. The ceilings come down until a frame allocates nothing but the
WebGPU objects it cannot avoid.

`pnpm check:unseen` plays the app on three modelled devices, with a clock, timers and a GPU of its own: time thrown about
right after the page has opened, the maps that the first night brings, and other air, another place and another landscape in
motion and at rest. It prints when the pictures come, and fails if a frame is late by what is prepared meanwhile, or if that takes too long. It computes no pixel and
measures no real GPU.

`pnpm check:arrivals` compares every frame of a change with the last picture and the new one, mixed in Float64: at rest,
with one change after another, in a view that turns and zooms, and under stars in an eyepiece. It also holds a landscape that was
compressed in portions of any size against the one compressed at once, to the last bit.

`pnpm bench:runtime` times the JavaScript for sky observation, star directions, inverse refraction and lunar lighting.
It warms each case for three rounds, then reports the median and p90 in microseconds over eleven rounds and a checksum.
Compare the same inputs in fresh Node processes on the same machine. Check the numerical tests when checksums differ.

`pnpm bench [seconds]` takes GPU timestamps per pass. `pnpm bench:points <revision>` compares just the point shader
with the working tree in both orders, on a wide star field and Venus. It refuses a revision with other records or
bindings. `pnpm bench:ab <checkout>` compares complete builds as A, B, A again and reports the drift of A.
`pnpm bench:parts` takes parts out of the shaders one at a time, or compares several checkouts, and with `--picture` says
whether every pixel stayed the same. `pnpm bench:baseline` records one build whole: GPU time of each pass, calls, memory,
the main thread, allocations and reference frames ([frame cost audit](spec/frame-cost.md)).
`pnpm bench:start --base=<checkout>` opens two builds from their `dist/` as a first visit, and reports when each stage
before the first frame was reached. With `--visit=again` both have been open before in the same profile.
On SwiftShader these timings show relative cost. Real GPU numbers come from the `bench-gpu` job of the performance
workflow, which runs when a self-hosted runner labelled `[self-hosted, gpu]` exists and the repository variable
`GPU_RUNNER` is `true`.

### What a commit costs

[The performance workflow](.github/workflows/perf.yml) measures a commit against an earlier one: a pull request
from a branch `perf/**` or with the label `perf` against where it left master, and master, every Monday, against the last
commit measured there. The table is in the summary of the run. By hand, `gh workflow run perf.yml --ref <branch> -f base=<commit>`.

| Part | What is compared |
|---|---|
| `frame` | the main thread's time and the heap's garbage of a frame, by scene, with an object chosen and with the settings open; what a second of the clock costs the panels |
| `memory` | what the page holds at rest after a collection (JS heap, the browser's own, array buffers, nodes, listeners, GPU memory), and what each session with the panels and each journey to another place leaves behind |
| `start` | bytes of the scripts, styles and pages, raw and compressed; the functions of `bench:runtime` |
| `gpu` | the calls, bytes and memory of `check:envelope` |

Each job measures the old build, the new one and the old one again on one machine, so a run knows how much a number moves
by itself. What is timed or sampled is measured on three machines, and is called a change only if every one of them shows
it, the same way, beyond that and beyond 3 % ([checks/compare.ts](checks/compare.ts)). Sizes, calls and GPU memory are
exact. The runners have no GPU: the times compare builds and are no device's. The workflow reports and does not fail for a
slower build. Limits are held by the checks of CI: `check:envelope`, `check:alloc` and `check:leaks`.

`pnpm check:leaks` does and undoes the same things in one page, again and again: the panels, the search, chosen objects,
days gone through, and journeys to another place. None may leave a node, a listener or a byte of GPU memory behind, nor
more than 512 bytes of the scripts' objects a time; if they do, it says which. The code that V8 compiles as functions
become hot lies in the same heap and is told apart from them. With `--mutate` it leaves something of each kind behind,
which must be found.

To compare two checkouts on one's own machine: `pnpm bench:compare frame --base=../base` (or `memory`, `start`, `gpu`),
then `pnpm bench:report checks/out`.

### Browsers and graphics processors

[The platforms workflow](.github/workflows/platforms.yml) opens the built app in every browser and on every graphics
processor that GitHub's machines have: every Monday, since browsers change without us, and by hand (`gh workflow run platforms.yml`). [spec/platforms.ts](spec/platforms.ts) lists these cells with what each has
shown, and what is not tested at all. The table is in the summary of the run.

The page looks at itself: it opens three scenes in a frame of a fixed size, notes the adapter, the errors and a picture,
and sends them to [checks/platform.mts](checks/platform.mts). So a platform needs nothing but to open a link, whether a
desktop browser, a simulator or a phone on a cable (`pnpm build && pnpm check:platform --browser=android`).

A cell works only if the adapter is the one in its name, nothing has failed, and all three pictures agree with those of
SwiftShader. The other states are that the app says why it cannot draw, that another adapter has drawn, that something is
broken, and that no answer came. The workflow fails when a cell shows less than is recorded.

GitHub's Macs draw on Apple's processors. All its other machines draw on the CPU: they test the browser, its WebGPU and
its shader compiler, and say nothing of the drivers of Intel, AMD or NVIDIA.

Real phones, one of each family of graphics processors, are asked only by hand, since their minutes at BrowserStack are
counted: `gh workflow run platforms.yml --ref <branch> -f phones=all`, or the names of some. They open the build of that
branch through a tunnel, so that a change can be tried before it is published; `pnpm check:phones [cell]` asks them for
the published site. Each opens one scene, gives its adapter and picture and is let go, which takes about 20 seconds
([checks/phones.mts](checks/phones.mts)). The keys are the secrets `BROWSERSTACK_USERNAME` and `BROWSERSTACK_ACCESS_KEY`.

Everything the checks drive runs on the development server only: `?bench`, `?geometry`, the `stellune` handle with its
readbacks (`src/render/inspect.ts`), the pass timer and the shader compilation messages are behind
`import.meta.env.DEV`, and the shaders' `// #if DEV` blocks are dropped from production along with their comments
(`tools/build/wgsl.ts`). The optimizer traces references across fragments from every shader stage, directive and
override. `tools/build/fields.ts` selects internal TypeScript properties for a shared esbuild name map. A name
also used by an unrelated type stays intact. `pnpm check:site` exercises the production build, checks for
development code and verifies that the compressed files expand to the shipped bytes.

## Where it comes from

This rebuild merges two earlier projects:

- **From Stellune:** the spectral medium, the ephemeris and Earth-orientation chain, integrated refraction, the CIE
  data, and the eye (metering independent of the camera, mesopic vision, glare).
- **From ReflexWorld:**
  - Its principles: the world is independent of the camera, cost follows information, and work is recomputed only
    when its causes change.
  - The LUT architecture and WebGPU execution.
  - GPU procedural terrain.
  - The ROLO coefficients with the corrected sign of d2.

What was dropped:

- ReflexWorld's RGB haze.
- Any fixed 100 km atmosphere.
- Per-frame sky integration.
- Ray marches without a step bound.
- Every display-side trick that changed the physics.

## Known limitations

- The shipped ephemeris spans 1900–2100. DUT1 and both pole coordinates default to zero. The last known
  leap-second offset is held for future dates.
- Outside the ROLO phase range of 1.55°–97°, brightness follows approximate opposition and crescent laws.
  The model omits Earth's shadow on the Moon and the dimming of the landscape during a solar eclipse.
- The landscape is a likeness of the region, not the observer's horizon. It is lit by the sky irradiance at the
  observer, not per point: it casts no shadows on itself, its slopes do not face the Sun,
  and there is no air between the eye and it. Water is Lambertian and does not reflect the sky. Light and shadow
  of the day it was photographed stay in the albedo.
- Airglow is multiply scattered only through the night-diffuse term.
- Adaptation metering does not include the zodiacal light or the Milky Way.
- The eye's pooling was measured at one point of fixation on 0.1–5000 cd/m². Its use below that, as at night, is an
  extrapolation.
- An eyepiece is an ideal magnifier: it has no aperture, so the image keeps its surface brightness at every zoom. The
  parts of chromatic adaptation were measured on uniform fields of 45° × 64° at 26 cd/m².
- The colour contrast between a disc and the sky around it in the eyepiece is not modelled. A surface takes it as a whole
  from what lies next to it, with little reach past 1° ([Brenner et al. 2003](https://doi.org/10.1016/S0042-6989(03)00167-6)).
  That takes the outlines of things and the weight of a far darker surround, which is not measured. Applied to every place
  of the view alike it turns a blue day sky grey at once.
- The exposure is one for the whole view. The Moon has its own on the display, and its light does not darken the sky
  beside it. An exposure per place was tried on synthetic scenes: it draws a lighter ring around a disc where the reach
  of the disc's light ends, and it brightens the ground of a magnified day view up to twofold.
- A star's stimulus is its drawn pixel, so a star keeps more colour in narrow views. The eye's photochromatic
  interval for point sources, rod-driven hue and photochemical dark adaptation are not modelled. Without rod-driven
  hue, the weakened chromatic adaptation leaves moonlit ground a little warm.
- The surface of a star is made up. Its size takes the star for a black body: red supergiants come out too small
  (Betelgeuse 23 mas, measured 42) because TiO bands, dust and extinction are left out. One limb law serves all
  colours, faculae do not brighten toward the limb, gravity comes from a rough mass, the pattern repeats after twelve
  lifetimes of a cell, and at most four stars of a view open into discs.
- The clouds of the giant planets are those of one day, which their card names: they do not drift, except that the Great Red
  Spot is where it is seen at the moment shown. Mercury and Venus are even discs. The colour of Venus and Mars follows the phase, and no
  colour follows the season. The magnitude model omits the longitude corrections for
  Mars. [spec/planets.md](spec/planets.md) says what is measured, what is refused and what may come next.

## Data and licences

Code: [PolyForm Strict 1.0.0](LICENSE), source-available for noncommercial use, without changes or redistribution. Images
and video made with the published Stellune may be used commercially, and versions up to `ab34cafe` stay under MIT:
[LICENSING.md](LICENSING.md). The data keep their own licences, recorded per file in
[public/data/licenses.json](public/data/licenses.json) (checked by `tests/licenses.test.ts`). Scientific data come
from the best source that may be redistributed (public domain, CC0, CC BY, CC BY-SA), with attribution; share-alike
applies to the derived file, not to the code. Replaceable assets such as landscapes add no obligations: public
domain, CC0 or Stellune's own. Nothing GPL-only or of unclear licence is bundled, and nothing non-commercial but Gaia, whose
data are [CC BY-NC 3.0 IGO](https://www.cosmos.esa.int/web/gaia-users/license): its stars and the Milky Way may be used and passed
on for non-commercial purposes only. They share no file with HYG, which is share-alike (`tests/licenses.test.ts`).

- **Ephemeris:** JPL DE440s (NASA/JPL, NAIF), public domain.
- **Space station:** the trajectory that NASA's Johnson Space Center publishes, public domain. What is known
  of it, how a forecast ages and what its estimated brightness rests on is in [spec/satellites.md](spec/satellites.md). `pnpm data:orbits --store <directory>` keeps it,
  and [a workflow](.github/workflows/orbits.yml) does so every day on the branch `data/orbits`.
- **Stars:** HYG v3.8 by David Nash (astronexus), CC BY-SA 4.0, with names and designations; Gaia DR4 (ESA/Gaia/DPAC)
  to G 11.5, CC BY-NC 3.0 IGO.
- **Brightness of the space station:** measured by this project on pictures of ESO's ALPACA and MASCOT (Paranal, programme 60.A-9300),
  CC BY 4.0.
- **Atlas:** d3-celestial (BSD-3-Clause) constellations and deep-sky objects; NASA Exoplanet Archive planetary systems.
- **Object cards:** what is seen now (distance, light time, phase, the air's transmission, and how well
  the naked eye sees it: `src/app/objects/sight.ts`, under a clear sky and over a flat horizon) is computed by Stellune. What does not change what
  an observer does may be said with expression, and what does is said in one way only: a remark
  (`src/app/objects/voice.ts`) stands only where the computed state makes it true, and the explanation under it keeps the
  plain words. What the
  object is comes from `public/data/encyclopedia.json`, built by `pnpm data:encyclopedia` and keyed by Wikidata item:
  descriptions and discoveries from Wikidata (CC0), physical parameters from JPL. Pictures load from Wikimedia Commons when
  a card opens, with their author and licence; without a network the card has no picture. The sentences about the Sun, the
  Moon, the planets and the objects of the atlas are Stellune's own (`src/app/objects/prose.ts`).
- **Spectra of the planets** (`src/physics/planetData.ts`): Karkoschka (1998), distributed by the NASA PDS
  Atmospheres Node, and the photometry of Mallama, Krobusek & Pavlov (2017), table 7. Rebuild with
  `pnpm data:sources karkoschka-1995low.tab && pnpm data:planets`.
- **Surfaces of the planets** (`public/textures`): Hubble OPAL, NASA, ESA, A. Simon (NASA GSFC), M. H. Wong (UC Berkeley) and
  the OPAL team, CC BY 4.0; Mars from MGS TES (NASA/JPL/Arizona State University) and Hubble WFPC2 (J. F. Bell III, NASA PDS);
  the rings from Cassini UVIS (NASA PDS) and Hubble. Rebuild with `pnpm data:planet-maps`; see
  [spec/planets.md](spec/planets.md) and [tools/data/textures.md](tools/data/textures.md).
- **Milky Way:** Gaia DR4, all of its sources (ESA/Gaia/DPAC), CC BY-NC 3.0 IGO.
- **CIE 1931 2° observer and CIE 1951 scotopic V′(λ):** CIE, CC BY-SA 4.0 (doi:10.25039/CIE.DS.xvudnb9b).
- **Moon's surface:** LROC WAC_EMP mosaic, NASA/GSFC/Arizona State University, public domain. See
  [tools/data/textures.md](tools/data/textures.md).
- **Landscapes** (`public/data/landscapes`, Stellune keeps only the colour of the ground):
  - Rogland Clear Night by Greg Zaal, [Poly Haven](https://polyhaven.com/a/rogland_clear_night), CC0.
  - [Autumn Hill View](https://polyhaven.com/a/autumn_hill_view) and [Pisztyk](https://polyhaven.com/a/pisztyk) by
    Grzegorz Wronkowski, Poly Haven, CC0, and [Pilgrim Farmland October
    Sun](https://openhdri.org/h/pilgrim-farmland-october-sun), Open HDRI, CC0.
  - [Spaichingen Hill](https://polyhaven.com/a/spaichingen_hill) by Andreas Mischok, Poly Haven, CC0.
  - Grand-Barachois (Stellarium landscape) by Pierre Bédard, public domain.
  - Flat field and flat snow: generated, MIT.

  Rebuild the star survey, then the atlas sources from it, then the catalogue from both: `pnpm data:sky --hyg
  <hyg_v38.csv.gz> --gaia <dir>`, `pnpm data:atlas <dir of the d3-celestial files and exo.csv>`, `pnpm data:catalog`. Then the starlight
  that it does not draw: `pnpm data:milkyway --light <dir>`. The directory is that of `tools/harvest-gaia.sh`. The sources stay in `tools/data/sky`; only the compiled catalogue is published.
  After any file in `public/data` was built again, `pnpm data:roots` records its size and SHA-256 for the app.

  Rebuild one with `pnpm data:landscape <id> --from <source> [--debug <dir>]`: the HDR or EXR for `rogland` and those by day, the unzipped
  Stellarium package for `grandbarachois`, nothing for `field` and `snowfield`. Sources are checked by
  SHA-256. `pnpm check:landscape` compares each texture as the GPU decodes it against its file. `pnpm check:hidden`
  fills every sky tile that the app did not make with 10²⁰ cd/m² and requires the same picture.
