// The browsers and graphics processors that the built app is opened in by CI (.github/workflows/platforms.yml), what
// each has shown, and what nobody has tried. `state` is what was seen, not a promise: a cell that shows less fails the
// report (checks/platform-report.mts), and one that shows more asks for its line here to be changed.
export interface Cell {
  cell: string;
  /** The machine of GitHub; absent for a phone. */
  on?: string;
  /** A real one at BrowserStack, for as short as can be: one scene of the published site (checks/phones.mts). */
  phone?: { device: string; os: string };
  /** As in checks/platform.mts. */
  browser: 'chrome' | 'edge' | 'firefox' | 'safari' | 'ios' | 'android';
  /** Of platform-page.ts; all of them if absent. */
  scenes?: readonly string[];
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
    note: 'No adapter in the simulator; real ones are in PHONES',
  },
  {
    cell: 'android-chrome-emulator',
    on: 'ubuntu-latest',
    browser: 'android',
    flags: any,
    title: 'Chrome for Android, emulator',
    gpu: 'SwiftShader through gfxstream, Vulkan',
    state: 'refuses',
    note: 'No adapter in the emulator, with any flags, on Lavapipe neither; real ones are in PHONES',
  },
];

const phone = (cell: string, gpu: string, device: string, os: string, shown: Partial<Cell>): Cell => ({
  cell,
  browser: device.startsWith('iPhone') ? 'safari' : 'chrome',
  phone: { device, os },
  scenes: ['day'],
  title: device,
  gpu,
  state: 'works',
  scarce: true,
  ...shown,
});
/** One of each family of graphics processors. */
export const PHONES: readonly Cell[] = [
  phone('phone-adreno-6xx', 'Adreno 6xx, Vulkan', 'Samsung Galaxy Tab A9 Plus', '14.0', {
    adapter: 'qualcomm/adreno-6xx',
    state: 'broken',
    note: 'The sky has a pale belt over the horizon and steps in its light, without an error: 8.4 of 255 from the reference in the mean (2026-12-27)',
  }),
  phone('phone-adreno-7xx', 'Adreno 7xx, Vulkan', 'Samsung Galaxy S23', '13.0', { adapter: 'qualcomm/adreno-7xx' }),
  phone('phone-adreno-8xx', 'Adreno 8xx, Vulkan', 'Samsung Galaxy S25', '15.0', { adapter: 'qualcomm/adreno-8xx' }),
  phone('phone-mali-g78', 'Mali-G78, Vulkan', 'Google Pixel 6', '12.0', { adapter: 'arm/valhall' }),
  phone('phone-mali-g715', 'Mali-G715, Vulkan', 'Google Pixel 9', '16.0', { adapter: 'arm/valhall' }),
  phone('phone-powervr', 'PowerVR, Vulkan', 'Google Pixel 10', '16.0', { adapter: 'img-tec/d-series' }),
  phone('phone-galaxy-s26', 'not known', 'Samsung Galaxy S26', '16.0', {
    state: 'refuses',
    note: 'Chrome gives this phone no adapter, nor one in compatibility mode',
  }),
  phone('phone-iphone-26', 'Apple, Metal', 'iPhone 17', '26', { adapter: 'apple/apple' }),
  phone('phone-iphone-27', 'Apple, Metal', 'iPhone 18 Pro', '27', { adapter: 'apple/apple' }),
];

/** What the matrix is meant to have and has not. */
export const UNTESTED: readonly { what: string; why: string }[] = [
  {
    what: 'Mali Bifrost, Immortalis and Xclipse; WebView and Firefox on Android',
    why: 'the first have no known phone in PHONES, the others are not opened by checks/phones.mts',
  },
  { what: 'Safari on a real Mac', why: "GitHub's are virtual machines, and there it gives no adapter" },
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
