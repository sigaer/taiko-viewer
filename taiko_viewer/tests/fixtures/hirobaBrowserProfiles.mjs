import { chromium, firefox, webkit, devices } from 'playwright-core';

// These are browser-engine simulations, never Android/iOS device certification.
export const hirobaBrowserProfiles = {
  'android-chromium': { engine: chromium, description: 'Chromium with Android device emulation',
    launch: { executablePath: process.env.HIROBA_CHROMIUM_EXECUTABLE || '/usr/bin/chromium', args: ['--no-sandbox'] },
    context: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } } },
  'android-firefox': { engine: firefox, description: 'Desktop Firefox engine with Android UA, touch and viewport (not Firefox Android)',
    launch: {}, context: { viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2,
      userAgent: 'Mozilla/5.0 (Android 14; Mobile; rv:151.0) Gecko/151.0 Firefox/151.0' } },
  'iphone-webkit': { engine: webkit, description: 'Linux WebKit with iPhone device emulation (not iOS Safari)',
    launch: process.env.HIROBA_WEBKIT_EXECUTABLE ? { executablePath: process.env.HIROBA_WEBKIT_EXECUTABLE } : {},
    context: { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } } }
};

export function hirobaBrowserProfile(name) {
  const profile = hirobaBrowserProfiles[name];
  if (!profile) throw Error(`Unknown Hiroba browser profile: ${name}`);
  return profile;
}
