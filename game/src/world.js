// world.js — the archipelago: procedural islands over a teal sea, the home
// runway plateau, the cargo village, trees, houses and drifting clouds.
// Everything is a pure function of position plus a seeded scatter, so the
// terrain the renderer draws is exactly the terrain the physics collides
// with.

import { WORLD, clamp } from './config.js';
import { fbm, makeRandom } from './random.js';

// Island peaks. The home island (last, around the runway) and the cargo
// island are flattened where the game needs flat ground.
export const ISLANDS = [
  { x: -900, z: -300, r: 720, peak: 210 },
  { x: 950, z: -500, r: 640, peak: 165 },
  { x: -1150, z: 800, r: 820, peak: 260 },
  { x: 1250, z: 700, r: 700, peak: 190 },
  { x: -650, z: 1900, r: 680, peak: 230 },
  { x: 780, z: 1750, r: 620, peak: 120 }, // cargo village island
  { x: -1500, z: 2900, r: 900, peak: 300 },
  { x: 1450, z: 3000, r: 860, peak: 275 },
  { x: 0, z: 2650, r: 780, peak: 95 }, // home island, runway plateau
  { x: -300, z: 4200, r: 1000, peak: 320 },
  { x: 1100, z: 4500, r: 900, peak: 260 },
  { x: -1800, z: 1200, r: 760, peak: 240 },
  { x: 1900, z: 1600, r: 780, peak: 220 },
];

const smooth = (t) => t * t * (3 - 2 * t);

function islandHeight(island, x, z) {
  const dx = x - island.x;
  const dz = z - island.z;
  const d = Math.hypot(dx, dz) / island.r;
  if (d >= 1) return 0;
  const cone = Math.pow(1 - d, 1.35);
  const ridges = 0.72 + 0.55 * fbm(x * 0.0016 + island.x * 0.01, z * 0.0016, 3);
  return island.peak * cone * ridges;
}

export function heightAt(x, z) {
  let h = 0;
  for (const island of ISLANDS) {
    const ih = islandHeight(island, x, z);
    if (ih > h) h = ih;
  }
  // Flatten the runway plateau: blend toward runway height near the strip.
  const rw = WORLD.runway;
  const dx = Math.abs(x - rw.x);
  const dz = Math.abs(z - rw.z);
  // Fully flat over the strip and its shoulders, blending out beyond.
  const beyondX = Math.max(0, dx - (rw.width / 2 + 55)) / 210;
  const beyondZ = Math.max(0, dz - (rw.length / 2 + 70)) / 260;
  const rwT = smooth(clamp(Math.max(beyondX, beyondZ), 0, 1));
  if (rwT < 1) h = rw.height + (h - rw.height) * rwT;
  // Flatten the cargo clearing so the target rings sit on level grass.
  const ct = WORLD.cargoTarget;
  const cd = Math.hypot(x - ct.x, z - ct.z);
  const ctT = smooth(clamp(Math.max(0, cd - ct.radius * 1.15) / (ct.radius * 1.5), 0, 1));
  if (ctT < 1) h = 26 + (h - 26) * ctT;
  return h;
}

export function onRunway(x, z, margin = 0) {
  const rw = WORLD.runway;
  return (
    Math.abs(x - rw.x) <= rw.width / 2 + margin &&
    Math.abs(z - rw.z) <= rw.length / 2 + margin
  );
}

// Colour ramp for a terrain quad, by height and steepness. One warm dawn
// palette: deep sea, lagoon, sand, grass, pine, rock, snow.
export function terrainColour(h, slope, jitter) {
  if (h < 1.5) return jitter > 0.5 ? '#17677e' : '#1a7089';
  if (h < 4) return '#2b93a4'; // lagoon shallows
  if (h < 9) return '#e8cf9a'; // sand
  if (slope > 0.85) return h > 150 ? '#8d8578' : '#7a7f63';
  if (h < 55) return jitter > 0.5 ? '#58a24c' : '#4f9a48';
  if (h < 115) return jitter > 0.5 ? '#3e7d43' : '#37753e';
  if (h < 185) return '#5d7a52';
  if (h < 245) return '#8d8578';
  return '#f2ede2'; // snow cap
}

// Seeded scatter: pine trees on green slopes, houses in the two villages,
// clouds at cruising height. Generated once per level seed.
export function scatterWorld(seed) {
  const rng = makeRandom(seed * 7919 + 13);
  const trees = [];
  for (let i = 0; i < 2600 && trees.length < 900; i++) {
    const island = rng.pick(ISLANDS);
    const a = rng.range(0, Math.PI * 2);
    const d = Math.sqrt(rng.next()) * island.r * 0.92;
    const x = island.x + Math.cos(a) * d;
    const z = island.z + Math.sin(a) * d;
    const h = heightAt(x, z);
    if (h < 16 || h > 150) continue;
    if (onRunway(x, z, 90)) continue;
    const ct = WORLD.cargoTarget;
    if (Math.hypot(x - ct.x, z - ct.z) < ct.radius + 40) continue;
    trees.push({ x, z, h, s: rng.range(0.75, 1.5), tone: rng.next() });
  }

  const houses = [];
  const village = (cx, cz, count, spread) => {
    for (let i = 0; i < count; i++) {
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(spread * 0.35, spread);
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      if (onRunway(x, z, 70)) continue;
      const h = heightAt(x, z);
      if (h < 8) continue;
      houses.push({
        x, z, h,
        w: rng.range(16, 26),
        tone: rng.pick(['#f4e3c2', '#eec9a3', '#f7efe0', '#e8b48c']),
        roof: rng.pick(['#b5522f', '#9c4527', '#c96a3a', '#7d5a43']),
      });
    }
  };
  village(WORLD.cargoTarget.x, WORLD.cargoTarget.z, 16, 260);
  village(230, 2400, 12, 220); // home village beside the strip
  village(-260, 2950, 8, 200);

  const clouds = [];
  for (let i = 0; i < 46; i++) {
    clouds.push({
      x: rng.range(-2600, 2600),
      y: rng.range(430, 720),
      z: rng.range(-1400, 5200),
      s: rng.range(90, 230),
      drift: rng.range(1.5, 4),
      puffs: rng.int(4, 7),
      seed: rng.range(0, 100),
    });
  }

  const lighthouse = { x: 420, z: 2050, h: heightAt(420, 2050) };
  return { trees, houses, clouds, lighthouse };
}
