import { projectPath } from './lib/project.ts';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = projectPath('artifacts/sky');
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const groups = [];
for (const entry of await readdir(root, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const cards = [];
  for (const file of (await readdir(resolve(root, entry.name)))
    .filter((name) => name.endsWith('.json'))
    .sort()) {
    const data = JSON.parse(await readFile(resolve(root, entry.name, file), 'utf8'));
    const image = `${entry.name}/${data.id}.png`;
    cards.push(
      `<article><a href="${escape(image)}"><img loading="lazy" src="${escape(image)}" alt="${escape(data.title)}"></a><h3>${escape(data.title)}</h3><p>${escape(data.preset.date)} · ${escape(data.preset.location.name)} · ${escape(data.preset.location.elevation)} m</p><p>AZ ${data.preset.view.azimuth.toFixed(1)}° · ALT ${data.preset.view.altitude.toFixed(1)}° · FOV ${data.preset.view.fov}°</p><p>${escape(data.environment.browser)} ${escape(data.environment.browserVersion)}</p><a href="${escape(`${entry.name}/${file}`)}">Scene and environment metadata</a></article>`,
    );
  }
  groups.push(
    `<section><h2>${escape(entry.name)}</h2><div class="grid">${cards.join('')}</div></section>`,
  );
}
await writeFile(
  resolve(root, 'index.html'),
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Stellune — sky verification</title><style>body{margin:32px;background:#0b101b;color:#dbe3ef;font:16px system-ui}h1,h2{font-weight:600}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:24px}article{padding:16px;background:#151e30;border-radius:12px}img{width:100%;border-radius:8px}a{color:#9cdfcd}p{font-size:13px;color:#a6b5cb}</style><h1>Stellune — visual sky verification</h1><p>Fixed scenarios. Screenshots require manual review and are not approved reference images. Mobile projects use emulation.</p>${groups.join('')}</html>`,
);
console.log(`Gallery: ${resolve(root, 'index.html')}`);
