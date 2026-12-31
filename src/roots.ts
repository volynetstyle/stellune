// Written by `pnpm data:roots` (tools/build-roots.mts). Do not edit.
//
// The files of data the app asks for by name. This module is part of the scripts, so a release knows its data exactly:
// these files by this list, and through the manifests among them every star tile and ephemeris chunk.
import type { Asset } from './asset.ts';

/** Bytes and SHA-256, by path under public/. */
export const ROOTS = {
  'data/encyclopedia.json': [273863, 'e64d5a16e6d05fb2a6297f27a6ad0af355f55a2eb071f70a76a959fc6fdafaef'],
  'data/ephemeris/manifest.json': [4242, '886030106c1419bbdc7f5c8461ee4c680b9b741217f3b489901ba02013ce9866'],
  'data/landscapes/autumnhill.avif': [3338713, '500e55fb8fc0c28e5fdde3430b724c1fef27169dad3855f74214e1d726f61cce'],
  'data/landscapes/autumnhill.json': [27773, '35a0c7e8092b5852fa93288d950f7a66fc4e51611a708183ce23ce6d35b5a16d'],
  'data/landscapes/field.avif': [545, 'bcdff728d6c345779e130b52e8e4a60572b490bb327a03c3cc35fd79faf82634'],
  'data/landscapes/field.json': [2279, '03ca247c6070b86859e826dee8a5903906642b67ffcf2add847bf1115a7b88d9'],
  'data/landscapes/grandbarachois.avif': [1246287, 'c6909fb142e495899fb5d3f82652917f6c412b51dae3c0e0bb91c9dea63f2987'],
  'data/landscapes/grandbarachois.json': [30344, '75d070f2322f9b52afa529b817c401218cdf885b24c9115761e454b163fab345'],
  'data/landscapes/pilgrim.avif': [4236654, '18999b92b56b06797b1e7b5c56910c39af38cff36c930ac30618bdc148985611'],
  'data/landscapes/pilgrim.json': [28294, 'b87bcc787ba47d0f51b070b2586ce77f2fb8d61fc71e6f01711f39a36501158d'],
  'data/landscapes/pisztyk.avif': [3058257, '4e03918b620dcb84a3eb32f5df511bdb27fb56aeba092f0ec0daa885ccf47c21'],
  'data/landscapes/pisztyk.json': [28087, 'c26b6d422e77c7922f1a0154cf90c996dad95c8b47c567719fcbe270e8c7ac98'],
  'data/landscapes/rogland.avif': [6317973, 'ceb802e80cda79dd1952c992b540d10986c226535765502e85c1b706aecda08b'],
  'data/landscapes/rogland.json': [27943, '32417ebe56e4aa5c93fefc0e1a346d5c76e196b9e9c0e936f982d4161b3c9796'],
  'data/landscapes/snowfield.avif': [545, '87178ac75f90ac6e2e87e62fa2b7132cb355b26527af441fc06a110a77444977'],
  'data/landscapes/snowfield.json': [2304, '7343c0ab80e111263c545fd5eb507a32944a5a025cb16b5a62c45fcad2f8c8cb'],
  'data/landscapes/spaichingen.avif': [4564868, 'c20cf4d7350361444b02ecdbde91c8105ccb7c6d9f4a1294ef0cb31f7b41414e'],
  'data/landscapes/spaichingen.json': [28639, '6cb1b9d8eb40cda0d16e7fa83e5a325c78c9961b897e9989f8f828e41bb20551'],
  'data/milkyway.avif': [509864, '0318ba3846e0a1af594a8ee9f9fd986663aeb9759e89a15abe423b6f91b5e99e'],
  'data/starlight-gaia.avif': [62767, '1bd349d57d1a0c921b530a21e204128b4cee6b2bc0fd74332808fb0736a87653'],
  'data/starlight-hyg.avif': [86545, '0a8dab4ab65fb93b39df2190944e269229af58128b22eeb3a44cee2c68c7a5da'],
  'data/sky/archive.json': [54112, '1d8639863bc8797e855efff507160891e7b84c244cc80e08e90502c27a762bf0'],
  'data/sky/atlas.bin': [208075, '1a4fe95c0b0c524ffe31637135627b44296fda07ab84a7dd8414ea1ef6fbe390'],
  'data/sky/catalog.bin': [416938, 'c0efe4ee33fec09b94a34db9b5ab25726654ef0e865d53600e64ccc4295c9bb6'],
  'data/sky/gaia.json': [265782, '2da70221bdc344f637a68fa837d47f99d14fb01a289531f6210f276eeebafdb9'],
  'data/sky/hosts-gaia.bin': [13524, 'e620c17ee68af6b238f039b41502d132a27450cfea8cac540ba7352d9f19840b'],
  'data/sky/hosts-hyg.bin': [4776, '265a22b27d21b00101f11daab62510b07e715d976ae0ca6228adbede18f70aaa'],
  'data/sky/hyg.json': [4037, '52ee068fd717e02169af3188c15609178c22182830e9109e66fa2263a6ce7e80'],
  'data/sky/star-numbers.bin': [1807036, '9b190ec927ee263dda8ef8a11ab61c9035a519c90bcfd2de3abd8fe4e5dcf4fd'],
  'textures/jupiter.avif': [184915, '5e4487c57fe1c3c89dc8913ff161cc2b62469703fb7211b1312d9aee9b0997fb'],
  'textures/mars.avif': [277705, '2260f6115e81f63e7701cc9101be6768e7187d32f3d9d00f2ab8ffc6d2a27b18'],
  'textures/moon.webp': [1162772, 'c5f1da0f5f35293807aa746bc29660b5d9d5a68d9f735275e579af85585d0de8'],
  'textures/neptune.avif': [2374, 'fdd00c25beb5a24bc216853ba2c0c4679c339ec55ad424b5b0dc0e28de55bca2'],
  'textures/saturn-rings.bin': [6144, '08997377c68225bcc6ae4c4db88a4848939946b76a98146364cade1b1896b9a8'],
  'textures/saturn.avif': [19884, 'a083161148cbe415de4ee7a58e1b5af93bf8f14e005aa3515765ab53ca325c30'],
  'textures/uranus.avif': [833, '2ff6d5fcdb1157108202cd83ee399710173205b5e6d5040c7270afaccbeea0aa'],
} as const;
export type RootId = keyof typeof ROOTS;

export const root = (id: RootId): Asset => ({ id, bytes: ROOTS[id][0], sha256: ROOTS[id][1] });
