import { chromium } from '@playwright/test';
import { sha256, writeProjectFile } from './lib/project.ts';
import { fetchChecked } from './lib/http.ts';
import { chromiumLaunchOptions } from './testing/projects.ts';

/** Rebuild self-hosted visual maps and their measured linear-light normalization. */
const sources: Record<string, string> = {
  Mercury: 'mercury',
  Venus: 'venus_atmosphere',
  Earth: 'earth_daymap',
  Mars: 'mars',
  Jupiter: 'jupiter',
  Saturn: 'saturn',
  Uranus: 'uranus',
  Neptune: 'neptune',
  Moon: 'moon',
};
const browser = await chromium.launch(chromiumLaunchOptions);
const page = await browser.newPage();
const manifest: Record<string, unknown> = {};
try {
  for (const [body, source] of Object.entries(sources)) {
    const url = `https://www.solarsystemscope.com/textures/download/2k_${source}.jpg`;
    const response = await fetchChecked(url, { label: `${body}: HTTP` });
    const bytes = Buffer.from(await response.arrayBuffer());
    const levels = await page.evaluate(
      async (data) => {
        const image = await createImageBitmap(await (await fetch(data)).blob());
        const results = [];
        for (const width of [256, 1024, 2048]) {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = width / 2;
          const context = canvas.getContext('2d')!;
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
          const linear = (value: number) =>
            value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4;
          let sum = 0;
          for (let i = 0; i < pixels.length; i += 4)
            sum +=
              linear(pixels[i]!) * 0.2126 +
              linear(pixels[i + 1]!) * 0.7152 +
              linear(pixels[i + 2]!) * 0.0722;
          results.push({
            width,
            meanLuminance: sum / (pixels.length / 4),
            data: canvas.toDataURL('image/jpeg', width === 256 ? 0.75 : 0.85).split(',')[1]!,
          });
        }
        image.close();
        return results;
      },
      `data:image/jpeg;base64,${bytes.toString('base64')}`,
    );
    manifest[body] = {
      source: url,
      attribution: 'Solar System Scope / INOVE',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      quality: 'visual-reference',
      sourceSha256: sha256(bytes),
      levels: await Promise.all(
        levels.map(async ({ width, meanLuminance, data }, index) => {
          const file = `${body.toLowerCase()}-${width}.jpg`,
            output = Buffer.from(data, 'base64');
          await writeProjectFile(`public/planetary/textures/${file}`, output);
          return {
            level: index + 1,
            width,
            url: `/planetary/textures/${file}`,
            meanLuminance,
            bytes: output.length,
          };
        }),
      ),
    };
    console.log(`${body}: ${levels.map((level) => level.width).join(' / ')} px`);
  }
  await writeProjectFile(
    'public/planetary/appearances.json',
    JSON.stringify(manifest, null, 2) + '\n',
  );
} finally {
  await browser.close();
}
