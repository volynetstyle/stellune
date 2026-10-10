import { devices, type Project } from '@playwright/test';

const chromiumPath = process.env.STELLUNE_CHROMIUM_PATH;
export const chromiumLaunchOptions = chromiumPath
  ? { executablePath: chromiumPath }
  : { channel: 'chromium' };
const chromiumLaunch = chromiumPath ? { launchOptions: { executablePath: chromiumPath } } : {};

export const projects: Project[] = [
  {
    name: 'desktop-chromium',
    use: {
      ...devices['Desktop Chrome'],
      channel: 'chromium',
      ...chromiumLaunch,
      viewport: { width: 1440, height: 900 },
    },
    metadata: { deviceProfile: 'desktop', emulated: true },
  },
  {
    name: 'desktop-firefox',
    use: {
      ...devices['Desktop Firefox'],
      viewport: { width: 1440, height: 900 },
    },
    metadata: { deviceProfile: 'desktop', emulated: true },
  },
  {
    name: 'desktop-webkit',
    use: {
      ...devices['Desktop Safari'],
      viewport: { width: 1440, height: 900 },
    },
    metadata: { deviceProfile: 'desktop', emulated: true },
  },
  {
    name: 'mobile-chromium',
    use: { ...devices['Pixel 5'], channel: 'chromium', ...chromiumLaunch },
    metadata: { deviceProfile: 'Pixel 5', emulated: true },
  },
  {
    name: 'mobile-webkit',
    use: { ...devices['iPhone 13'] },
    metadata: { deviceProfile: 'iPhone 13', emulated: true },
  },
];
