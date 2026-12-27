// The browsers and graphics processors that the built app is opened in by CI (.github/workflows/platforms.yml), what
// each has shown, and what nobody has tried. `state` is what was seen, not a promise: a cell that shows less fails the
// report (checks/platform-report.mts), and one that shows more asks for its line here to be changed.
export interface Cell {
  cell: string;
  /** The machine of GitHub. */
  on: string;
  /** As in checks/platform.mts. */
  browser: 'chrome' | 'edge' | 'firefox' | 'safari' | 'ios' | 'android';
  /** A version that the machine does not have, by the name that @puppeteer/browsers gives it, or `chrome@previous`: the
   *  one before the machine's. */
  get?: string;
  flags?: string;
  title: string;
  /** Who draws, and through which API of the system. */
  gpu: string;
  /** The adapter that must answer, `vendor/architecture`. Absent where there is none. */
  adapter?: string;
  /** Firefox names no adapter: it is known by its limits. */
  limits?: Record<string, number>;
  /** Absent until it has answered once. */
  state?: 'works' | 'refuses' | 'broken';
  /** GitHub does not always find such a machine. */
  scarce?: boolean;
  note?: string;
}

const any = '--enable-unsafe-webgpu --ignore-gpu-blocklist';
// Chrome's own SwiftShader, for the page and for WebGPU alike.
const swiftshader = `--no-sandbox ${any} --use-webgpu-adapter=swiftshader --use-vulkan=swiftshader --use-angle=swiftshader --enable-unsafe-swiftshader --enable-features=Vulkan --disable-gpu-watchdog`;
// Chrome takes WebGPU's adapter from the Direct3D device that draws the page, which here is WARP. Not by
// --use-angle=d3d11-warp: Chrome counts that as drawing in software, and gives WebGPU to SwiftShader.
const d3d12 = `--no-sandbox ${any} --use-gl=angle --use-angle=d3d11 --disable-gpu-sandbox`;

/** All others are compared with its pictures. */
export const REFERENCE = 'linux-chrome-swiftshader';
export const CELLS: readonly Cell[] = [
  {
    cell: REFERENCE,
    on: 'ubuntu-latest',
    browser: 'chrome',
    flags: swiftshader,
    title: 'Chrome, stable',
    gpu: 'SwiftShader, Vulkan',
    adapter: 'google/swiftshader',
    state: 'works',
  },
  {
    cell: 'linux-chrome-previous',
    on: 'ubuntu-latest',
    browser: 'chrome',
    get: 'chrome@previous',
    flags: swiftshader,
    title: 'Chrome, the stable one before',
    gpu: 'SwiftShader, Vulkan',
    adapter: 'google/swiftshader',
    state: 'works',
  },
  {
    cell: 'linux-chrome-canary',
    on: 'ubuntu-latest',
    browser: 'chrome',
    get: 'chrome@canary',
    flags: swiftshader,
    title: 'Chrome Canary',
    gpu: 'SwiftShader, Vulkan',
    adapter: 'google/swiftshader',
    state: 'works',
  },
  {
    cell: 'linux-firefox-lavapipe',
    on: 'ubuntu-latest',
    browser: 'firefox',
    title: 'Firefox, stable',
    gpu: 'Lavapipe, Vulkan',
    adapter: '/',
    limits: { maxStorageBufferBindingSize: 2 ** 27 },
    state: 'works',
  },
  {
    cell: 'linux-firefox-nightly',
    on: 'ubuntu-latest',
    browser: 'firefox',
    get: 'firefox@nightly',
    title: 'Firefox Nightly',
    gpu: 'Lavapipe, Vulkan',
    adapter: '/',
    limits: { maxStorageBufferBindingSize: 2 ** 27 },
    state: 'works',
  },
  {
    cell: 'windows-chrome-d3d12',
    on: 'windows-2025',
    browser: 'chrome',
    flags: d3d12,
    title: 'Chrome, stable',
    gpu: 'WARP, Direct3D 12',
    adapter: 'microsoft/warp',
    state: 'works',
  },
  {
    cell: 'windows-chrome-canary',
    on: 'windows-2025',
    browser: 'chrome',
    get: 'chrome@canary',
    flags: d3d12,
    title: 'Chrome Canary',
    gpu: 'WARP, Direct3D 12',
    adapter: 'microsoft/warp',
    state: 'broken',
    note: 'Version 162 has stopped answering in the middle of the scenes twice out of two (2026-12-27); on Linux it draws, and so does 159 here',
  },
  {
    cell: 'windows-edge-d3d12',
    on: 'windows-2025',
    browser: 'edge',
    flags: d3d12,
    title: 'Edge, stable',
    gpu: 'WARP, Direct3D 12',
    adapter: 'microsoft/warp',
    state: 'works',
  },
  {
    cell: 'windows-chrome-swiftshader',
    on: 'windows-2025',
    browser: 'chrome',
    flags: swiftshader,
    title: 'Chrome, stable',
    gpu: 'SwiftShader, Vulkan',
    adapter: 'google/swiftshader',
    state: 'works',
  },
  {
    cell: 'windows-firefox-d3d12',
    on: 'windows-2025',
    browser: 'firefox',
    title: 'Firefox, stable',
    gpu: 'WARP, Direct3D 12',
    adapter: '/',
    limits: { maxStorageBufferBindingSize: 2 ** 31 - 4 },
    state: 'works',
  },
  {
    cell: 'mac-chrome-metal',
    on: 'macos-26',
    browser: 'chrome',
    title: 'Chrome, stable',
    gpu: 'Apple silicon in a virtual machine, Metal',
    adapter: 'apple/',
    state: 'works',
    scarce: true,
  },
  {
    cell: 'mac-edge-metal',
    on: 'macos-latest',
    browser: 'edge',
    title: 'Edge, stable',
    gpu: 'Apple silicon in a virtual machine, Metal',
    adapter: 'apple/',
    state: 'works',
    scarce: true,
  },
  {
    cell: 'mac-firefox-metal',
    on: 'macos-latest',
    browser: 'firefox',
    title: 'Firefox, stable',
    gpu: 'Apple silicon in a virtual machine, Metal',
    adapter: '/',
    state: 'works',
    scarce: true,
  },
  {
    cell: 'mac-safari',
    on: 'macos-26',
    browser: 'safari',
    title: 'Safari',
    gpu: 'Apple silicon in a virtual machine, Metal',
    state: 'refuses',
    scarce: true,
    note: 'Safari gives no adapter on this virtual machine; a real Mac is not tested',
  },
  {
    cell: 'ios-safari-simulator',
    on: 'macos-26',
    browser: 'ios',
    title: 'Safari, iPhone simulator',
    gpu: 'Apple silicon in a virtual machine, Metal',
    state: 'refuses',
    scarce: true,
    note: 'No adapter in the simulator; a real iPhone is not tested',
  },
  {
    cell: 'android-chrome-emulator',
    on: 'ubuntu-latest',
    browser: 'android',
    flags: any,
    title: 'Chrome for Android, emulator',
    gpu: 'SwiftShader through gfxstream, Vulkan',
    state: 'refuses',
    note: 'No adapter in the emulator, with any flags, on Lavapipe neither; a real phone is not tested',
  },
];

/** What the matrix is meant to have and has not. */
export const UNTESTED: readonly { what: string; why: string }[] = [
  {
    what: 'Adreno 6xx, 7xx and 8xx, Mali Bifrost and Valhall, Immortalis, PowerVR, Xclipse, with Chrome, WebView and Firefox',
    why: 'needs phones: a device cloud, or one on a cable',
  },
  { what: 'Safari on a real iPhone, iPad and Mac', why: 'needs the devices' },
  {
    what: 'Intel, AMD and NVIDIA, Direct3D 12 and Vulkan',
    why: "needs a machine with the card: GitHub's have none, and rents them out to organisations only",
  },
  {
    what: 'Chrome on Lavapipe',
    why: "Chrome does not take it for WebGPU, only its own SwiftShader; Firefox's cells draw on it",
  },
  {
    what: 'WebGPU on OpenGL ES (chrome://flags/#force-webgpu-adapter)',
    why: 'Chrome gives only the compatibility mode there, the app asks for the whole of WebGPU and says that it cannot',
  },
];
