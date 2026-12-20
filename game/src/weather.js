// weather.js — living weather over the archipelago: drifting storm cells
// that darken the sky, slant the rain, throw turbulence at the wing and
// occasionally split the dawn with lightning. Early sorties are calm; from
// sortie 4 the fronts roll in, and by HOME BY DAWN the whole sea is awake.
//
// The model is deliberately small and deterministic per level: a handful of
// cells, each a soft disc with a strength that breathes over time. The
// flight model only ever sees a turbulence vector and a rain factor, the
// renderer only ever sees streaks and a flash — weather never reaches into
// scoring, so a storm can make a sortie harder but never unfair.

import { clamp, lerp } from './config.js';
import { makeRandom } from './random.js';

// How stormy each campaign sortie is, 0 (glass calm) to 1 (the big blow).
// Mirrors the weather words in SORTIES: calm dawn, crosswind, gusting,
// then the fronts. Levels past the campaign keep the last value.
const STORMINESS = [0, 0.12, 0.3, 0.62, 0.7, 0.55, 0.85, 0.8, 1];

export function storminessFor(level) {
  const index = clamp(level - 1, 0, STORMINESS.length - 1);
  return STORMINESS[index];
}

// Build the weather for one sortie. Cells are seeded from the level so
// every pilot meets the same front in the same place, and screenshots of
// a storm sortie stage the same sky twice.
export function createWeather(level) {
  const storm = storminessFor(level);
  const rng = makeRandom(level * 31337 + 101);
  const cells = [];
  const cellCount = Math.round(storm * 5);
  for (let i = 0; i < cellCount; i++) {
    cells.push({
      // Cells sit over the course, not on the runway: the strip itself
      // stays landable, the road home is what gets rough.
      x: rng.range(-1500, 1500),
      z: rng.range(-400, 3400),
      radius: rng.range(520, 940),
      strength: rng.range(0.55, 1) * storm,
      driftX: rng.range(-6, 6),
      driftZ: rng.range(2, 9),
      phase: rng.range(0, Math.PI * 2),
      breathRate: rng.range(0.05, 0.11),
    });
  }
  return {
    level,
    storm,
    cells,
    time: 0,
    rain: 0, // 0..1, how hard it is raining on the plane right now
    turbulence: 0, // 0..1, how hard the air is shaking the wing
    flash: 0, // lightning brightness, decays fast
    nextStrike: 4 + rng.range(0, 9),
    strikeSeed: rng.range(0, 1000),
    drops: makeDrops(rng),
  };
}

// Rain streaks live in screen space: each drop is a short slanted line
// that falls, wraps, and leans with the wind. 260 drops is plenty to read
// as weather without turning the lagoon into static.
function makeDrops(rng) {
  const drops = [];
  for (let i = 0; i < 260; i++) {
    drops.push({
      x: rng.next(),
      y: rng.next(),
      speed: rng.range(0.55, 1.15),
      length: rng.range(0.012, 0.03),
      sway: rng.range(0, Math.PI * 2),
    });
  }
  return drops;
}

// Strength of one cell at a point: a smooth disc, strongest at the core,
// breathing slowly so a front is never a fixed wall.
function cellStrengthAt(cell, x, z, time) {
  const dx = x - cell.x;
  const dz = z - cell.z;
  const dist = Math.hypot(dx, dz);
  if (dist >= cell.radius) return 0;
  const falloff = 1 - dist / cell.radius;
  const breath = 0.82 + 0.18 * Math.sin(time * cell.breathRate * Math.PI * 2 + cell.phase);
  // A broad shoulder, not a spike: inside half the radius she is properly
  // in it, and the edge is a gradient she can feel coming.
  const shoulder = falloff < 0.5 ? falloff * 1.4 : 0.7 + (falloff - 0.5) * 0.6;
  return cell.strength * shoulder * breath;
}

// Advance the weather one frame and sample it at the plane. Returns the
// turbulence vector to add to the wind: a shove that changes direction a
// few times a second inside a cell, scaled by how deep in she is.
export function stepWeather(weather, plane, dt) {
  weather.time += dt;
  const t = weather.time;

  for (const cell of weather.cells) {
    cell.x += cell.driftX * dt;
    cell.z += cell.driftZ * dt;
    // Cells that drift off the course wrap back to the south, so a long
    // sortie never runs out of weather.
    if (cell.z > 4600) cell.z = -900;
    if (cell.x > 2400) cell.x = -2400;
    if (cell.x < -2400) cell.x = 2400;
  }

  let local = 0;
  for (const cell of weather.cells) {
    local = Math.max(local, cellStrengthAt(cell, plane.x, plane.z, t));
  }
  // Rain and turbulence ease toward the local strength instead of
  // snapping, so crossing a cell edge feels like flying into weather.
  weather.rain = lerp(weather.rain, clamp(local * 1.25, 0, 1), Math.min(1, dt * 0.9));
  weather.turbulence = lerp(weather.turbulence, clamp(local, 0, 1), Math.min(1, dt * 1.6));

  // Lightning: only inside real weather, a double-flash that decays in a
  // blink. The strike timer shortens as the storm deepens.
  weather.flash = Math.max(0, weather.flash - dt * 5.5);
  if (weather.storm > 0.45) {
    weather.nextStrike -= dt;
    if (weather.nextStrike <= 0) {
      weather.flash = 0.55 + weather.rain * 0.45;
      weather.nextStrike = 3 + Math.random() * (11 - weather.storm * 6);
      weather.strikeSeed = Math.random() * 1000;
    }
  }

  const shake = weather.turbulence;
  if (shake <= 0.02) return { x: 0, z: 0, lift: 0 };
  // Layered sines at incommensurate rates: never quite periodic, never
  // a single hard jolt. Peak shove is about 7 m/s sideways, 4 up/down.
  const gustX = Math.sin(t * 2.9) + 0.6 * Math.sin(t * 5.7 + 1.3) + 0.3 * Math.sin(t * 11.1);
  const gustZ = Math.cos(t * 2.3 + 0.7) + 0.6 * Math.sin(t * 6.4) + 0.3 * Math.cos(t * 9.7);
  const lift = Math.sin(t * 3.8 + 2.1) + 0.5 * Math.sin(t * 8.9);
  return {
    x: gustX * shake * 3.6,
    z: gustZ * shake * 3.6,
    lift: lift * shake * 2.4,
  };
}

// Screen-space rain. Streaks lean with the crosswind and stretch with
// airspeed, so the pilot can read both from the glass. Drawn after the
// scene, before the HUD: weather in front of the world, behind the panel.
export function drawRain(ctx, weather, w, h, windX, speed) {
  if (weather.rain <= 0.03) return;
  const slant = clamp(windX * 0.012, -0.35, 0.35);
  const stretch = 1 + clamp(speed / 130, 0, 0.9);
  const active = Math.floor(weather.drops.length * weather.rain);
  ctx.save();
  ctx.strokeStyle = 'rgba(190, 220, 240, 0.42)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  for (let i = 0; i < active; i++) {
    const drop = weather.drops[i];
    const fall = (drop.y + weather.time * drop.speed) % 1;
    const sway = Math.sin(weather.time * 1.7 + drop.sway) * 0.004;
    const x = ((drop.x + sway + fall * slant * 0.4) % 1) * w;
    const y = fall * h;
    const len = drop.length * h * stretch;
    ctx.moveTo(x, y);
    ctx.lineTo(x + slant * len, y + len);
  }
  ctx.stroke();
  // A soft grey veil while it pours: the horizon washes out a little.
  ctx.fillStyle = `rgba(70, 92, 112, ${(weather.rain * 0.16).toFixed(3)})`;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

// The lightning flash itself: a pale wash plus one jagged bolt silhouette
// high in the frame. The bolt is seeded per strike so it holds still for
// the few frames it lives instead of crawling.
export function drawLightning(ctx, weather, w, h) {
  if (weather.flash <= 0.02) return;
  ctx.save();
  ctx.fillStyle = `rgba(226, 238, 255, ${(weather.flash * 0.34).toFixed(3)})`;
  ctx.fillRect(0, 0, w, h);
  const rng = makeRandom(Math.floor(weather.strikeSeed) + 7);
  let x = w * rng.range(0.15, 0.85);
  let y = h * 0.04;
  ctx.strokeStyle = `rgba(240, 248, 255, ${(weather.flash * 0.9).toFixed(3)})`;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(x, y);
  const segments = 7;
  for (let i = 0; i < segments; i++) {
    x += rng.range(-26, 26);
    y += (h * 0.34) / segments;
    ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

// One-line weather report for the HUD and the debrief: what the pilot is
// actually flying through right now, not the forecast.
export function weatherReport(weather) {
  if (weather.storm <= 0.05) return 'CALM DAWN';
  if (weather.rain > 0.72) return 'IN THE FRONT — HEAVY RAIN';
  if (weather.rain > 0.38) return 'RAIN SQUALL';
  if (weather.turbulence > 0.3) return 'ROUGH AIR';
  if (weather.storm > 0.45) return 'STORM FRONT NEARBY';
  if (weather.storm > 0.2) return 'GUSTING';
  return 'LIGHT CROSSWIND';
}
