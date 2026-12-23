// Written by `pnpm data:roots` (tools/build-roots.mts). Do not edit.
//
// The files of data the app asks for by name. This module is part of the scripts, so a release knows its data exactly:
// these files by this list, and through the manifests among them every star tile and ephemeris chunk.
import type { Asset } from './asset.ts';

/** Bytes and SHA-256, by path under public/. */
export const ROOTS = {
  'data/encyclopedia.json': [273863, 'e64d5a16e6d05fb2a6297f27a6ad0af355f55a2eb071f70a76a959fc6fdafaef'],
  'data/ephemeris/manifest.json': [4242, '886030106c1419bbdc7f5c8461ee4c680b9b741217f3b489901ba02013ce9866'],
  'data/landscapes/field.avif': [545, 'bcdff728d6c345779e130b52e8e4a60572b490bb327a03c3cc35fd79faf82634'],
  'data/landscapes/field.json': [2279, '03ca247c6070b86859e826dee8a5903906642b67ffcf2add847bf1115a7b88d9'],
  'data/landscapes/grandbarachois.avif': [1329979, '841db4f436823e617a1d2025958db2ea2666d268541657b11a785d2475c56d5e'],
  'data/landscapes/grandbarachois.json': [30193, 'd5b1cdf4ca7f96933fd409a9939fb4b16788c8ffdd20abb7584b33b2dec0a4f0'],
  'data/landscapes/rogland.avif': [7932491, '6541c3e38ab5dc55b2d9b25eb7ba706a19e11f5bbf74fd5ea7c6a2fe25cf0e20'],
  'data/landscapes/rogland.json': [29486, 'd79fa22d018137ce783dccce5bf62353c966f150b47fb9c580478dab66c9c245'],
  'data/landscapes/snowfield.avif': [545, '87178ac75f90ac6e2e87e62fa2b7132cb355b26527af441fc06a110a77444977'],
  'data/landscapes/snowfield.json': [2304, '7343c0ab80e111263c545fd5eb507a32944a5a025cb16b5a62c45fcad2f8c8cb'],
  'data/milkyway.avif': [1522887, '5cb93baaf5360ef1187124fccda09c3f501a34d915c2ca80a4fc1799dc15f7a4'],
  'data/sky/atlas.bin': [210514, 'a0c5e832bc262e2fb8e37184f87a45742b0c20ad6a0db9b9aee20d357b06ea98'],
  'data/sky/catalog.bin': [421428, '1b9b99b0de874faad0a52dfbbf3148081ed7c04a827540ef809901a75c686d76'],
  'data/sky/star-numbers.bin': [1807036, '537c7b88da77e940f7e3cf6851fc75bdc63716e73d6e170003eeb1236462465b'],
  'data/sky/stars.json': [265706, 'a3e519f4fbfc1ba69f09a20969e618a9e2e55891d8eb75393e005a052652240c'],
  'textures/moon.webp': [1162772, 'c5f1da0f5f35293807aa746bc29660b5d9d5a68d9f735275e579af85585d0de8'],
} as const;
export type RootId = keyof typeof ROOTS;

export const root = (id: RootId): Asset => ({ id, bytes: ROOTS[id][0], sha256: ROOTS[id][1] });
