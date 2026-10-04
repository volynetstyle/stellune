# Stellune on the device

Open **О планетарии Stellune → Небо всегда с вами** in the object panel.
The complete production bundle downloads automatically, including all lazy
JavaScript chunks, the star catalog, and the Moon texture. Wait for the offline
ready status before disconnecting. Installation adds a browser-managed app or
home-screen shortcut; it is not a desktop executable.

The installation button opens the browser install prompt when available and
otherwise explains the browser menu and Safari home-screen flow. A secure
origin (HTTPS or localhost), service workers, and WebGL2/HDR support are required.

Observation location, UTC date, playback speed, sky layers, optics, exposure,
and limiting magnitude are saved locally once per second and when the page is
hidden. Restoration happens after hydration and before the scene starts. The
last simulated time is resumed, without advancing it for time spent away.
Lab mode does not read or overwrite the observation profile.

Settings can be exported to a versioned JSON file and imported on another
device. Imports are size-limited and validated before changing any setting.
No account or cloud synchronization is involved. The storage protection button
requests persistent browser storage, which the browser may decline. Clearing
site data removes both preferences and the offline bundle.

## Updates

The build creates a rendered `offline.html` shell and a generated `sw.js` whose
cache version hashes both the worker template and every production asset.
Installation finishes only when every asset is downloaded. Failed installations
delete their incomplete cache and keep the active version available. Navigations
and known assets use local caches first. The previous bundle is retained for
already open tabs. A downloaded update waits for **Обновить Stellune**; the
current profile is saved before the worker activates and reloads the app.

Offline readiness means the bundle is complete at the time of the check; browser
storage remains subject to browser/device policy. Offline testing uses the real
production bundle and Cloudflare Pages Functions served by Wrangler.

```text
pixi run pnpm test:offline
```

The CI offline job checks disconnected reloads, restored observation state,
settings export/import, and the install prompt handler before deployment.
