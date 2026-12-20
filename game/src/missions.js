// missions.js — a sortie is three jobs: thread the rings, drop the crate on
// the village, land at home. This file builds each sortie (rings, drones,
// balloons, pickups) from the level number and judges each job.
//
// Everything is deterministic per level: the same sortie number always
// lays out the same course, so a pilot can learn a route and beat their
// own score on it. Difficulty comes from the level number alone — more
// rings, tighter rings, more drones, then wind, gusts and finally storm.

import { MISSIONS, SCORE, WORLD, clamp } from './config.js';
import { makeRandom } from './random.js';
import { heightAt } from './world.js';

// Balloon envelope colours, picked per balloon from the seeded stream.
const BALLOON_HUES = ['#e4572e', '#f2a03d', '#4f9da6', '#c94f7c', '#7fb069'];

export function buildSortie(level, refits = {}) {
  const rng = makeRandom(20261220 + level * 131);
  const ringCount = 4 + Math.min(4, level); // 5 rings on sortie 1, up to 8
  const rings = [];
  let x = 0;
  let y = 330;
  let z = 60;
  for (let i = 0; i < ringCount; i++) {
    // Each ring steps forward from the last, wandering sideways and up or
    // down within a band a small plane can always reach.
    z += rng.range(430, 560);
    x = clamp(x + rng.range(-420, 420), -750, 750);
    y = clamp(y + rng.range(-90, 110), 210, 520);
    rings.push({ x, y, z, r: 46 - Math.min(10, level * 2) + (refits.rings || 0) * 5, done: false, pulse: rng.range(0, 6) });
  }
  // Ring facing: along the course, so a pilot flying the line sees circles.
  // The normal runs from the previous point (or the start) to the next one
  // (or the drop zone after the final ring); checkRing uses it to detect
  // the exact moment the plane crosses the ring's plane.
  rings.forEach((ring, i) => {
    const prev = i === 0 ? { x: 0, y: 330, z: -700 } : rings[i - 1];
    const next = rings[i + 1] || { x: WORLD.cargoTarget.x, y: 300, z: WORLD.cargoTarget.z };
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    ring.nx = dx / len;
    ring.ny = dy / len;
    ring.nz = dz / len;
  });

  // Patrol drones orbit near the rings, so the hazard sits on the line the
  // pilot wants to fly. More of them every sortie.
  const drones = [];
  const droneCount = 2 + level;
  for (let i = 0; i < droneCount; i++) {
    const near = rings[Math.min(rings.length - 1, i)];
    drones.push({
      cx: near.x + rng.range(-260, 260),
      cy: near.y + rng.range(-50, 70),
      cz: near.z + rng.range(-160, 260),
      orbit: rng.range(70, 150),
      speed: rng.range(0.35, 0.6) * (rng.chance(0.5) ? 1 : -1),
      phase: rng.range(0, Math.PI * 2),
      x: 0, y: 0, z: 0,
    });
  }

  // Balloons are scenery with a collision radius: pretty, and best avoided.
  const balloons = [];
  for (let i = 0; i < 5 + level; i++) {
    balloons.push({
      x: rng.range(-1100, 1100),
      y: rng.range(240, 480),
      z: rng.range(-200, 3400),
      r: rng.range(26, 40),
      hue: rng.pick(BALLOON_HUES),
      bob: rng.range(0, 6),
    });
  }

  // Pickups sit at fixed spots on the route: fuel early, a repair midway,
  // a star up high for pilots who climb, and spare fuel before the drop.
  const pickups = [
    { kind: 'fuel', x: -320, y: 350, z: 1150, taken: false },
    { kind: 'repair', x: 420, y: 390, z: 2050, taken: false },
    { kind: 'star', x: 0, y: 470, z: 1550, taken: false },
    { kind: 'fuel', x: 260, y: 300, z: 3000, taken: false },
  ];

  return {
    level,
    missionIndex: 0,
    rings,
    ringIndex: 0,
    drones,
    balloons,
    pickups,
    crate: null, // { x, y, z, vx, vy, vz, chute, landed, score }
    crateDropped: false,
    // Weather ramps in gently: sortie 1 is calm, then a steady wind, then
    // gusts on top, and a storm from sortie 4.
    wind: {
      x: level <= 1 ? 0 : rng.range(-5, 5) * (level - 1),
      z: level <= 1 ? 0 : rng.range(-2.5, 2.5) * (level - 1),
    },
    gust: level <= 2 ? 0 : (level - 2) * 2.4,
    storm: level >= 4,
    startedAt: 0,
    stats: { rings: 0, centreHits: 0, cargoScore: 0, landingScore: 0 },
  };
}

export const currentMission = (sortie) => MISSIONS[sortie.missionIndex];

// Where the objective arrow should point, and how far it is.
export function objective(sortie, plane) {
  const mission = currentMission(sortie);
  let target;
  let label;
  if (mission.id === 'rings') {
    target = sortie.rings[sortie.ringIndex];
    label = `RING ${sortie.ringIndex + 1} OF ${sortie.rings.length}`;
  } else if (mission.id === 'cargo') {
    target = { x: WORLD.cargoTarget.x, y: 300, z: WORLD.cargoTarget.z };
    label = sortie.crateDropped ? 'CRATE AWAY…' : 'DROP ZONE — SPACE TO DROP';
  } else {
    target = { x: WORLD.runway.x, y: WORLD.runway.height + 60, z: WORLD.runway.z - 500 };
    label = 'HOME RUNWAY — LAND SLOW AND GENTLE';
  }
  const dx = target.x - plane.x;
  const dy = target.y - plane.y;
  const dz = target.z - plane.z;
  return { target, label, distance: Math.hypot(dx, dy, dz), bearing: Math.atan2(dx, dz) };
}

// Returns points scored this frame (0 unless a ring was threaded).
// `prev` is the plane's position last frame: the crossing is judged where
// the segment prev→plane pierces the ring's plane, not where the plane
// happens to be sampled, so a fast pass through the middle still counts.
export function checkRing(sortie, plane, prev) {
  if (currentMission(sortie).id !== 'rings') return 0;
  const ring = sortie.rings[sortie.ringIndex];
  if (!ring) return 0;
  const side = (p) =>
    (p.x - ring.x) * ring.nx + (p.y - ring.y) * ring.ny + (p.z - ring.z) * ring.nz;
  const before = side(prev);
  const after = side(plane);
  if (before === 0 || Math.sign(before) === Math.sign(after)) return 0;
  const t = Math.abs(before) / (Math.abs(before) + Math.abs(after));
  const cx = prev.x + (plane.x - prev.x) * t;
  const cy = prev.y + (plane.y - prev.y) * t;
  const cz = prev.z + (plane.z - prev.z) * t;
  const offCentre = Math.hypot(cx - ring.x, cy - ring.y, cz - ring.z);
  if (offCentre > ring.r) return 0;
  ring.done = true;
  sortie.ringIndex += 1;
  sortie.stats.rings += 1;
  // Dead centre pays the full bonus; grazing the rim pays almost none.
  const centreBonus = Math.round(SCORE.ringCentreBonus * (1 - offCentre / ring.r));
  if (offCentre < ring.r * 0.35) sortie.stats.centreHits += 1;
  if (sortie.ringIndex >= sortie.rings.length) sortie.missionIndex = 1;
  return SCORE.ring + centreBonus;
}

// Release the crate: it leaves with the plane's velocity (slightly damped)
// and a small drop below the fuselage. One crate per sortie.
export function dropCrate(sortie, plane) {
  if (currentMission(sortie).id !== 'cargo' || sortie.crateDropped) return false;
  const f = { x: Math.sin(plane.heading), z: Math.cos(plane.heading) };
  sortie.crate = {
    x: plane.x, y: plane.y - 6, z: plane.z,
    vx: f.x * plane.speed * 0.92, vy: plane.vy, vz: f.z * plane.speed * 0.92,
    chute: false, landed: false, score: 0,
  };
  sortie.crateDropped = true;
  return true;
}

// One physics step for a falling crate, shared by the real crate and the
// drop prediction so the marker can never lie about where it will land.
// Gravity pulls until the fall is fast enough to pop the chute, which
// caps the descent and bleeds off forward speed.
function stepFallingCrate(crate, dt) {
  crate.vy -= 26 * dt;
  if (crate.vy < -16) crate.chute = true;
  if (crate.chute) {
    crate.vy = Math.max(crate.vy, -14);
    crate.vx *= 1 - 0.32 * dt;
    crate.vz *= 1 - 0.32 * dt;
  }
  crate.x += crate.vx * dt;
  crate.y += crate.vy * dt;
  crate.z += crate.vz * dt;
}

// Steps the falling crate; returns its score once it lands, else null.
export function stepCrate(sortie, dt) {
  const crate = sortie.crate;
  if (!crate || crate.landed) return null;
  stepFallingCrate(crate, dt);
  const ground = heightAt(crate.x, crate.z);
  if (crate.y > ground + 3) return null;
  crate.y = ground + 3;
  crate.landed = true;
  const ct = WORLD.cargoTarget;
  const dist = Math.hypot(crate.x - ct.x, crate.z - ct.z);
  crate.score =
    dist <= ct.radius * 0.4 ? SCORE.cargoBullseye
    : dist <= ct.radius ? SCORE.cargoNear
    : dist <= ct.radius * 2.2 ? SCORE.cargoFar
    : 0;
  sortie.stats.cargoScore = crate.score;
  sortie.missionIndex = 2;
  return crate.score;
}

// Where the crate would land if dropped right now: the same physics as
// stepCrate, run ahead. The renderer marks the spot so a good drop is a
// judgement the pilot can learn, not a guess.
export function predictDrop(plane) {
  const f = { x: Math.sin(plane.heading), z: Math.cos(plane.heading) };
  const crate = {
    x: plane.x, y: plane.y - 6, z: plane.z,
    vx: f.x * plane.speed * 0.92, vy: plane.vy, vz: f.z * plane.speed * 0.92,
    chute: false,
  };
  const dt = 1 / 20;
  for (let i = 0; i < 600; i++) {
    stepFallingCrate(crate, dt);
    if (crate.y <= heightAt(crate.x, crate.z) + 3) break;
  }
  return { x: crate.x, z: crate.z };
}

// Drones fly a lazy circle around their anchor, bobbing as they go.
export function stepDrones(sortie, time) {
  for (const drone of sortie.drones) {
    const a = drone.phase + time * drone.speed;
    drone.x = drone.cx + Math.cos(a) * drone.orbit;
    drone.z = drone.cz + Math.sin(a) * drone.orbit;
    drone.y = drone.cy + Math.sin(time * 1.7 + drone.phase) * 14;
  }
}
