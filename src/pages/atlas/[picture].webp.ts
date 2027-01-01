// The pictures of the atlas in smaller sizes (src/site/picture.ts). Their addresses say what they are, so the offline copy keeps
// them with the other pictures (tools/build/pwa.ts).
import { join } from 'node:path';
import type { APIRoute, GetStaticPaths } from 'astro';
import sharp from 'sharp';
import { objects } from '../../site/catalog.ts';
import { WIDTHS } from '../../site/picture.ts';

export const getStaticPaths = (() =>
  objects.flatMap(({ id }) =>
    WIDTHS.map((width) => ({ params: { picture: `${id}-${width}` }, props: { id, width } })),
  )) satisfies GetStaticPaths;

export const GET: APIRoute<{ id: string; width: number }> = async ({ props: { id, width } }) => {
  const bytes = await sharp(join(process.cwd(), 'public/atlas', id + '.webp'))
    .resize({ width })
    .webp({ quality: 84, effort: 6 })
    .toBuffer();
  return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'image/webp' } });
};
