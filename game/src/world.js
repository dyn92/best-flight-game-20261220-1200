// world.js — geography of the Dawn Courier archipelago.
//
// The terrain is described by a fixed set of island peaks sitting in a
// teal sea, plus two artificially levelled patches: the home runway
// plateau and the clearing around the cargo village. Height is a pure
// function of (x, z), so the ground the pilot sees drawn is precisely
// the ground the flight model collides with. A seeded scatter pass
// then dresses the islands with pines, village houses and clouds.

import { WORLD, clamp } from './config.js';
import { fbm, makeRandom } from './random.js';

// Peak table: centre, radius and summit height for every island. The
// cargo island and the home island (the one carrying the runway) get
// flattened locally inside heightAt; everywhere else the raw peaks rule.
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

// Classic smoothstep easing, used to feather the flattened patches
// into the surrounding hillside instead of leaving a cliff edge.
const easeCurve = (t) => t * t * (3 - 2 * t);

// Height contributed by a single island at a point: a cone profile
// (steeper than linear near the shore) modulated by fractal noise so
// ridgelines look eroded rather than machined. Zero outside the radius.
function peakContribution(island, x, z) {
  const offsetX = x - island.x;
  const offsetZ = z - island.z;
  const normalisedDist = Math.hypot(offsetX, offsetZ) / island.r;
  if (normalisedDist >= 1) return 0;
  const coneProfile = Math.pow(1 - normalisedDist, 1.35);
  const ridgeNoise = 0.72 + 0.55 * fbm(x * 0.0016 + island.x * 0.01, z * 0.0016, 3);
  return island.peak * coneProfile * ridgeNoise;
}

export function heightAt(x, z) {
  // Overlapping islands never stack: the tallest contribution wins.
  let ground = 0;
  for (const island of ISLANDS) {
    ground = Math.max(ground, peakContribution(island, x, z));
  }

  // Carve the runway plateau. Inside the strip plus a shoulder margin
  // the ground is pinned to runway height; beyond that it blends back
  // to the natural hillside over a couple of hundred metres.
  const strip = WORLD.runway;
  const acrossGap = Math.max(0, Math.abs(x - strip.x) - (strip.width / 2 + 55)) / 210;
  const alongGap = Math.max(0, Math.abs(z - strip.z) - (strip.length / 2 + 70)) / 260;
  const stripBlend = easeCurve(clamp(Math.max(acrossGap, alongGap), 0, 1));
  if (stripBlend < 1) ground = strip.height + (ground - strip.height) * stripBlend;

  // Same treatment for the cargo clearing, levelled at 26 so the
  // target rings rest on flat grass.
  const clearing = WORLD.cargoTarget;
  const clearingDist = Math.hypot(x - clearing.x, z - clearing.z);
  const clearingBlend = easeCurve(
    clamp(Math.max(0, clearingDist - clearing.radius * 1.15) / (clearing.radius * 1.5), 0, 1),
  );
  if (clearingBlend < 1) ground = 26 + (ground - 26) * clearingBlend;

  return ground;
}

export function onRunway(x, z, margin = 0) {
  const strip = WORLD.runway;
  const withinWidth = Math.abs(x - strip.x) <= strip.width / 2 + margin;
  const withinLength = Math.abs(z - strip.z) <= strip.length / 2 + margin;
  return withinWidth && withinLength;
}

// Dawn palette lookup for one terrain quad. Elevation picks the band
// (sea, lagoon, sand, grass, pine, rock, snow); steep faces break out
// of the green bands into scrub or bare rock; the jitter value flips
// between two close shades so large flat areas don't look airbrushed.
export function terrainColour(elevation, steepness, jitter) {
  if (elevation < 1.5) return jitter > 0.5 ? '#17677e' : '#1a7089';
  if (elevation < 4) return '#2b93a4'; // lagoon shallows
  if (elevation < 9) return '#e8cf9a'; // sand
  if (steepness > 0.85) return elevation > 150 ? '#8d8578' : '#7a7f63';
  if (elevation < 55) return jitter > 0.5 ? '#58a24c' : '#4f9a48';
  if (elevation < 115) return jitter > 0.5 ? '#3e7d43' : '#37753e';
  if (elevation < 185) return '#5d7a52';
  if (elevation < 245) return '#8d8578';
  return '#f2ede2'; // snow cap
}

// Deterministic dressing for one level seed: pines scattered over the
// green slopes, houses clustered into three villages, and a layer of
// drifting clouds at cruising height. The draw order of the seeded
// stream matters — reordering it would reshuffle every placement.
export function scatterWorld(seed) {
  const dice = makeRandom(seed * 7919 + 13);

  // Pines: rejection-sample points on random islands, keeping only
  // spots in the tree band that stay clear of the strip and the
  // cargo clearing.
  const trees = [];
  for (let attempt = 0; attempt < 2600 && trees.length < 900; attempt++) {
    const island = dice.pick(ISLANDS);
    const bearing = dice.range(0, Math.PI * 2);
    const radial = Math.sqrt(dice.next()) * island.r * 0.92;
    const x = island.x + Math.cos(bearing) * radial;
    const z = island.z + Math.sin(bearing) * radial;
    const h = heightAt(x, z);
    if (h < 16 || h > 150) continue;
    if (onRunway(x, z, 90)) continue;
    const clearing = WORLD.cargoTarget;
    if (Math.hypot(x - clearing.x, z - clearing.z) < clearing.radius + 40) continue;
    trees.push({ x, z, h, s: dice.range(0.75, 1.5), tone: dice.next() });
  }

  // Houses: ring-shaped clusters around a village centre, skipping
  // anything that would land on the strip or in the water.
  const houses = [];
  const raiseVillage = (centreX, centreZ, count, spread) => {
    for (let placed = 0; placed < count; placed++) {
      const bearing = dice.range(0, Math.PI * 2);
      const radial = dice.range(spread * 0.35, spread);
      const x = centreX + Math.cos(bearing) * radial;
      const z = centreZ + Math.sin(bearing) * radial;
      if (onRunway(x, z, 70)) continue;
      const h = heightAt(x, z);
      if (h < 8) continue;
      houses.push({
        x, z, h,
        w: dice.range(16, 26),
        tone: dice.pick(['#f4e3c2', '#eec9a3', '#f7efe0', '#e8b48c']),
        roof: dice.pick(['#b5522f', '#9c4527', '#c96a3a', '#7d5a43']),
      });
    }
  };
  raiseVillage(WORLD.cargoTarget.x, WORLD.cargoTarget.z, 16, 260);
  raiseVillage(230, 2400, 12, 220); // home village beside the strip
  raiseVillage(-260, 2950, 8, 200);

  const clouds = [];
  for (let i = 0; i < 46; i++) {
    clouds.push({
      x: dice.range(-2600, 2600),
      y: dice.range(430, 720),
      z: dice.range(-1400, 5200),
      s: dice.range(90, 230),
      drift: dice.range(1.5, 4),
      puffs: dice.int(4, 7),
      seed: dice.range(0, 100),
    });
  }

  const lighthouse = { x: 420, z: 2050, h: heightAt(420, 2050) };
  return { trees, houses, clouds, lighthouse };
}
