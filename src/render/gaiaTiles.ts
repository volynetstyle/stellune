import { CAPACITY, SIDE, STRIDE, unpack } from '../astro/gaia.ts';
import { DEG, dot, mul, transpose, type Mat3, type Vec3 } from '../astro/vec.ts';
import type { StarCatalog } from './assets.ts';

const root = import.meta.env.BASE_URL + 'data/gaia/';
const slack = 0.01;
const radius = Math.sqrt(3) / SIDE + slack + 0.009; // space motion, aberration, drift
const centre = (n: number) => ((n % SIDE) * 2 + 1) / SIDE - 1;
interface Tile {
  id: number;
  centre: Vec3;
  data?: DataView;
  records?: Float32Array;
  loading?: AbortController;
  retry?: number;
}
export class GaiaTiles {
  readonly active: Tile[] = [];
  readonly groups = new Uint32Array(CAPACITY / 64 + 128);
  count = 0;
  private available?: Tile[];
  private loading = false;
  private retry = 0;
  private dirty = false;
  private packed?: Float32Array<ArrayBuffer>;
  private selected?: Uint32Array<ArrayBuffer>;
  private size = 0;

  // Packed CPU slots retain their tile and row IDs for on-demand picking.
  visit(fn: (records: Float32Array, index: number, data: DataView) => void) {
    for (let i = 0; i < this.size; i++) {
      const slot = this.selected![i]!,
        tile = this.active[slot >>> 24]!;
      fn(tile.records!, slot & 0xffffff, tile.data!);
    }
  }
  private last?: { look: Vec3; up: Vec3; cone: number; horizon: number };
  private readonly cache = new Map<number, Tile>();

  private async index() {
    this.loading = true;
    try {
      const response = await fetch(root + 'manifest.json');
      if (!response.ok) throw Error('Gaia index unavailable');
      const { files } = await response.json();
      this.available = Object.keys(files)
        .filter((id) => /^\d+$/.test(id))
        .map((key) => {
          const id = +key;
          return { id, centre: [centre(id), centre(Math.floor(id / SIDE)), centre(Math.floor(id / SIDE ** 2))] };
        });
    } catch {
      this.retry = performance.now() + 30000;
    } finally {
      this.loading = false;
    }
  }

  private async load(tile: Tile) {
    const controller = (tile.loading = new AbortController());
    try {
      const response = await fetch(root + tile.id + '.bin', { signal: controller.signal });
      if (!response.ok) throw Error('Gaia tile unavailable');
      const bytes = await response.arrayBuffer();
      if (controller.signal.aborted || !bytes.byteLength || bytes.byteLength % STRIDE) return;
      tile.data = new DataView(bytes);
      tile.records = unpack(tile.data);
      this.dirty = true;
    } catch {
      if (!controller.signal.aborted) tile.retry = performance.now() + 30000;
    } finally {
      if (tile.loading === controller) tile.loading = undefined;
    }
  }

  // Only the small sky patch inside a zoomed view can use the faint extension.
  // Keep GPU addresses stable while the working set and its data are unchanged.
  select(device: GPUDevice, stars: StarCatalog, rotation: Mat3, forward: Vec3, cone: number, horizon: number) {
    if (cone > 9 * DEG || forward[2] + cone < horizon) {
      if (!this.last) return false;
      this.last = undefined;
      for (const tile of this.active) tile.loading?.abort();
      this.active.length = this.count = this.size = 0;
      return true;
    }
    if (!this.available) {
      if (!this.loading && performance.now() >= this.retry) void this.index();
      return false;
    }
    const look = mul(transpose(rotation), forward),
      up = rotation[2],
      old = this.last;
    if (
      !old ||
      cone !== old.cone ||
      horizon !== old.horizon ||
      dot(look, old.look) < 1 - slack ** 2 / 2 ||
      dot(up, old.up) < 1 - slack ** 2 / 2
    ) {
      this.last = { look, up, cone, horizon };
      this.dirty = true;
      const reach = (2 * Math.sin(cone / 2) + radius) ** 2;
      const next = this.available.filter(
        ({ centre: c }) =>
          dot(c, up) >= horizon - radius &&
          (c[0] - look[0]) ** 2 + (c[1] - look[1]) ** 2 + (c[2] - look[2]) ** 2 <= reach,
      );
      for (const t of this.active)
        if (!next.includes(t)) {
          t.loading?.abort();
          t.loading = undefined;
          this.dirty = true;
        }
      for (const t of next) {
        if (!this.active.includes(t)) this.dirty = true;
        this.cache.delete(t.id);
        this.cache.set(t.id, t);
        if (!t.records && !t.loading && performance.now() >= (t.retry ?? 0)) void this.load(t);
      }
      this.active.splice(0, this.active.length, ...next);
      while (this.cache.size > Math.max(32, next.length)) {
        const t = this.cache.values().next().value!;
        this.cache.delete(t.id);
        t.records = t.data = undefined;
      }
    }
    if (!this.dirty) return false;
    this.dirty = false;
    const packed = (this.packed ??= new Float32Array(CAPACITY * 9));
    const selected = (this.selected ??= new Uint32Array(CAPACITY));
    // Filter inside intersecting tiles as well. Cache a rotation margin so a
    // stationary or slowly turning camera only dispatches the previous groups.
    const limit = Math.cos(cone + slack + 0.009);
    let size = 0;
    this.count = 0;
    for (let t = 0; t < this.active.length; t++) {
      const r = this.active[t]!.records;
      if (!r) continue;
      for (let i = 0; i < r.length && size < CAPACITY; i += 9) {
        const x = r[i]!,
          y = r[i + 1]!,
          z = r[i + 2]!;
        if (
          x * look[0] + y * look[1] + z * look[2] < limit ||
          x * up[0] + y * up[1] + z * up[2] < horizon - slack - 0.009
        )
          continue;
        for (let j = 0; j < 9; j++) packed[size * 9 + j] = r[i + j]!;
        selected[size++] = (t << 24) | (i / 9);
      }
    }
    this.size = size;
    if (size) device.queue.writeBuffer(stars.buffer, stars.count * 36, packed, 0, size * 9);
    for (let i = 0; i < size; i += 64) this.groups[this.count++] = (stars.count + i) | (Math.min(64, size - i) << 24);
    return true;
  }
}
