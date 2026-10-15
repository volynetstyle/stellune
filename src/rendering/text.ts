import * as THREE from 'three';
import { prepareProjection } from './camera/projection.ts';
import { DEG } from '../core/math/math.ts';
import { sphericalToCartesian } from '../adapters/three/coordinates.ts';
import type { Locale } from '../data/localization/locale.ts';

export function createDirectionLabels(locale: Locale = 'en') {
  const group = new THREE.Group();
  const labels: Array<[string, number]> = [
    [locale === 'uk' ? 'Пн' : 'N', 0],
    [locale === 'uk' ? 'Сх' : 'E', 90],
    [locale === 'uk' ? 'Пд' : 'S', 180],
    [locale === 'uk' ? 'Зх' : 'W', 270],
  ];

  for (const [text, azimuth] of labels) {
    const sprite = createTextSprite(text, {
      color: 'rgba(255, 91, 91, 0.92)',
      fontSize: 58,
      width: 128,
      height: 128,
    });

    sprite.position.copy(sphericalToCartesian(360, azimuth * DEG, 1.8 * DEG));
    group.add(sprite);
  }

  return group;
}

export function createTextSprite(
  text: string,
  options: {
    color: string;
    fontSize: number;
    width: number;
    height: number;
  },
) {
  const canvas = document.createElement('canvas');
  canvas.width = options.width;
  canvas.height = options.height;

  const context = canvas.getContext('2d')!;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.font = `700 ${options.fontSize}px system-ui, -apple-system, BlinkMacSystemFont, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.shadowColor = 'rgba(0,0,0,0.9)';
  context.shadowBlur = 10;
  context.fillStyle = options.color;
  context.fillText(text, canvas.width / 2, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    }),
  );

  sprite.scale.set(options.width / 18, options.height / 18, 1);
  sprite.userData['screenSize'] = new THREE.Vector2(32, 32);
  prepareProjection(sprite);
  return sprite;
}
