// missions.js — the three jobs that make up a Dawn Courier sortie.
//
// Every sortie runs the same sequence: thread a line of rings, drop
// the mail crate onto the village, then bring the plane home to the
// runway. This module lays out a sortie from its level number alone
// (rings, patrolling drones, balloons, pickups, weather) and judges
// each job as it is flown. The layout is seeded, so a given sortie
// number always presents the identical course — routes can be learned
// and scores chased. Difficulty scales with the level: extra rings,
// narrower hoops, extra drones, then wind, gusts, and finally storm.

import { MISSIONS, SCORE, WORLD, clamp } from './config.js';
import { makeRandom } from './random.js';
import { heightAt } from './world.js';

// Envelope colours for the balloons, drawn from the seeded stream.
const ENVELOPE_COLOURS = ['#e4572e', '#f2a03d', '#4f9da6', '#c94f7c', '#7fb069'];

export function buildSortie(level, refits = {}) {
  const dice = makeRandom(20261220 + level * 131);

  // Ring course: each hoop sits a few hundred metres beyond the last,
  // wandering sideways and vertically inside a band the little plane
  // can always reach. Five hoops on the first sortie, eight at most;
  // they shrink as levels rise unless a refit widens them again.
  const hoopCount = 4 + Math.min(4, level);
  const hoopRadius = 46 - Math.min(10, level * 2) + (refits.rings || 0) * 5;
  const rings = [];
  let cursorX = 0;
  let cursorY = 330;
  let cursorZ = 60;
  for (let i = 0; i < hoopCount; i++) {
    cursorZ += dice.range(430, 560);
    cursorX = clamp(cursorX + dice.range(-420, 420), -750, 750);
    cursorY = clamp(cursorY + dice.range(-90, 110), 210, 520);
    rings.push({
      x: cursorX, y: cursorY, z: cursorZ,
      r: hoopRadius, done: false, pulse: dice.range(0, 6),
    });
  }

  // Orient each hoop along the course line — from the previous point
  // (the start, for the first) toward the next (the drop zone, after
  // the last) — so flying the line means seeing circles, and so the
  // crossing test knows which plane to intersect.
  rings.forEach((ring, index) => {
    const behind = index === 0 ? { x: 0, y: 330, z: -700 } : rings[index - 1];
    const ahead = rings[index + 1] || { x: WORLD.cargoTarget.x, y: 300, z: WORLD.cargoTarget.z };
    const spanX = ahead.x - behind.x;
    const spanY = ahead.y - behind.y;
    const spanZ = ahead.z - behind.z;
    const spanLength = Math.hypot(spanX, spanY, spanZ) || 1;
    ring.nx = spanX / spanLength;
    ring.ny = spanY / spanLength;
    ring.nz = spanZ / spanLength;
  });

  // Drones patrol in circles anchored near the hoops, putting the
  // hazard exactly where the pilot wants to be. One more per sortie.
  const drones = [];
  const patrolCount = 2 + level;
  for (let i = 0; i < patrolCount; i++) {
    const anchorRing = rings[Math.min(rings.length - 1, i)];
    const anchorX = anchorRing.x + dice.range(-260, 260);
    const anchorY = anchorRing.y + dice.range(-50, 70);
    const anchorZ = anchorRing.z + dice.range(-160, 260);
    const orbitRadius = dice.range(70, 150);
    const orbitSpeed = dice.range(0.35, 0.6) * (dice.chance(0.5) ? 1 : -1);
    const startPhase = dice.range(0, Math.PI * 2);
    drones.push({
      cx: anchorX, cy: anchorY, cz: anchorZ,
      orbit: orbitRadius, speed: orbitSpeed, phase: startPhase,
      x: 0, y: 0, z: 0,
    });
  }

  // Balloons: pretty, drifting, and solid. More of them each sortie.
  const balloons = [];
  for (let i = 0; i < 5 + level; i++) {
    balloons.push({
      x: dice.range(-1100, 1100),
      y: dice.range(240, 480),
      z: dice.range(-200, 3400),
      r: dice.range(26, 40),
      hue: dice.pick(ENVELOPE_COLOURS),
      bob: dice.range(0, 6),
    });
  }

  // Pickups never move: fuel early on the route, a repair kit midway,
  // a golden star high up for pilots willing to climb, and a spare
  // fuel can before the drop.
  const pickups = [
    { kind: 'fuel', x: -320, y: 350, z: 1150, taken: false },
    { kind: 'repair', x: 420, y: 390, z: 2050, taken: false },
    { kind: 'star', x: 0, y: 470, z: 1550, taken: false },
    { kind: 'fuel', x: 260, y: 300, z: 3000, taken: false },
  ];

  // Weather arrives in stages: a calm first sortie, a steady wind
  // from the second, gusts layered on from the third, storm from
  // the fourth.
  const windX = level <= 1 ? 0 : dice.range(-5, 5) * (level - 1);
  const windZ = level <= 1 ? 0 : dice.range(-2.5, 2.5) * (level - 1);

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
    wind: { x: windX, z: windZ },
    gust: level <= 2 ? 0 : (level - 2) * 2.4,
    storm: level >= 4,
    startedAt: 0,
    stats: { rings: 0, centreHits: 0, cargoScore: 0, landingScore: 0 },
  };
}

export const currentMission = (sortie) => MISSIONS[sortie.missionIndex];

// What the objective arrow should point at right now, with the label
// to show beside it, the straight-line distance, and the bearing.
export function objective(sortie, plane) {
  const job = currentMission(sortie);
  let target;
  let label;
  switch (job.id) {
    case 'rings':
      target = sortie.rings[sortie.ringIndex];
      label = `RING ${sortie.ringIndex + 1} OF ${sortie.rings.length}`;
      break;
    case 'cargo':
      target = { x: WORLD.cargoTarget.x, y: 300, z: WORLD.cargoTarget.z };
      label = sortie.crateDropped ? 'CRATE AWAY…' : 'DROP ZONE — SPACE TO DROP';
      break;
    default:
      target = { x: WORLD.runway.x, y: WORLD.runway.height + 60, z: WORLD.runway.z - 500 };
      label = 'HOME RUNWAY — LAND SLOW AND GENTLE';
      break;
  }
  const deltaX = target.x - plane.x;
  const deltaY = target.y - plane.y;
  const deltaZ = target.z - plane.z;
  return {
    target,
    label,
    distance: Math.hypot(deltaX, deltaY, deltaZ),
    bearing: Math.atan2(deltaX, deltaZ),
  };
}

// Judge a possible ring threading. `prev` is where the plane was last
// frame; the verdict is taken where the segment prev→plane pierces
// the hoop's plane, not at either sampled endpoint, so a fast pass
// straight through the middle still registers. Returns the points
// scored this frame — zero unless a hoop was threaded.
export function checkRing(sortie, plane, prev) {
  if (currentMission(sortie).id !== 'rings') return 0;
  const hoop = sortie.rings[sortie.ringIndex];
  if (!hoop) return 0;

  // Signed distance of a point from the hoop's plane, along its normal.
  const planeOffset = (point) =>
    (point.x - hoop.x) * hoop.nx + (point.y - hoop.y) * hoop.ny + (point.z - hoop.z) * hoop.nz;
  const offsetBefore = planeOffset(prev);
  const offsetAfter = planeOffset(plane);
  // No sign change means the segment never crossed the plane.
  if (offsetBefore === 0 || Math.sign(offsetBefore) === Math.sign(offsetAfter)) return 0;

  // Interpolate the exact piercing point and measure how far off the
  // centre of the hoop it landed.
  const fraction = Math.abs(offsetBefore) / (Math.abs(offsetBefore) + Math.abs(offsetAfter));
  const pierceX = prev.x + (plane.x - prev.x) * fraction;
  const pierceY = prev.y + (plane.y - prev.y) * fraction;
  const pierceZ = prev.z + (plane.z - prev.z) * fraction;
  const offCentre = Math.hypot(pierceX - hoop.x, pierceY - hoop.y, pierceZ - hoop.z);
  if (offCentre > hoop.r) return 0;

  hoop.done = true;
  sortie.ringIndex += 1;
  sortie.stats.rings += 1;
  // The centre bonus fades linearly from full at the middle to almost
  // nothing at the rim; inner-third passes count as centre hits.
  const centreBonus = Math.round(SCORE.ringCentreBonus * (1 - offCentre / hoop.r));
  if (offCentre < hoop.r * 0.35) sortie.stats.centreHits += 1;
  if (sortie.ringIndex >= sortie.rings.length) sortie.missionIndex = 1;
  return SCORE.ring + centreBonus;
}

// A freshly released crate: just below the fuselage, carrying the
// plane's velocity slightly damped, chute still packed.
function spawnCrate(plane) {
  const forwardX = Math.sin(plane.heading);
  const forwardZ = Math.cos(plane.heading);
  return {
    x: plane.x, y: plane.y - 6, z: plane.z,
    vx: forwardX * plane.speed * 0.92,
    vy: plane.vy,
    vz: forwardZ * plane.speed * 0.92,
    chute: false, landed: false, score: 0,
  };
}

// Let the crate go. Only during the cargo job, and only once.
export function dropCrate(sortie, plane) {
  if (currentMission(sortie).id !== 'cargo' || sortie.crateDropped) return false;
  sortie.crate = spawnCrate(plane);
  sortie.crateDropped = true;
  return true;
}

// One tick of falling-crate physics, shared verbatim by the real
// crate and by the drop prediction, so the landing marker can never
// disagree with reality. Gravity accelerates the fall until it is
// fast enough to pop the chute; under canopy the descent is capped
// and forward speed bleeds away.
function advanceFallingCrate(crate, dt) {
  crate.vy -= 26 * dt;
  if (crate.vy < -16) crate.chute = true;
  if (crate.chute) {
    crate.vy = Math.max(crate.vy, -14);
    const dragFactor = 1 - 0.32 * dt;
    crate.vx *= dragFactor;
    crate.vz *= dragFactor;
  }
  crate.x += crate.vx * dt;
  crate.y += crate.vy * dt;
  crate.z += crate.vz * dt;
}

// Advance the dropped crate; once it touches down, grade the delivery
// by distance from the village centre and hand back its score. Any
// frame before touchdown returns null.
export function stepCrate(sortie, dt) {
  const crate = sortie.crate;
  if (!crate || crate.landed) return null;
  advanceFallingCrate(crate, dt);
  const groundLevel = heightAt(crate.x, crate.z);
  if (crate.y > groundLevel + 3) return null;

  crate.y = groundLevel + 3;
  crate.landed = true;
  const village = WORLD.cargoTarget;
  const missDistance = Math.hypot(crate.x - village.x, crate.z - village.z);
  if (missDistance <= village.radius * 0.4) crate.score = SCORE.cargoBullseye;
  else if (missDistance <= village.radius) crate.score = SCORE.cargoNear;
  else if (missDistance <= village.radius * 2.2) crate.score = SCORE.cargoFar;
  else crate.score = 0;
  sortie.stats.cargoScore = crate.score;
  sortie.missionIndex = 2;
  return crate.score;
}

// Forecast where a crate released this instant would come to rest:
// the identical physics, fast-forwarded in twentieth-of-a-second
// steps until it meets the terrain. The renderer marks this spot so
// a good drop is a judgement the pilot can learn.
export function predictDrop(plane) {
  const ghost = spawnCrate(plane);
  const stepSeconds = 1 / 20;
  for (let tick = 0; tick < 600; tick++) {
    advanceFallingCrate(ghost, stepSeconds);
    if (ghost.y <= heightAt(ghost.x, ghost.z) + 3) break;
  }
  return { x: ghost.x, z: ghost.z };
}

// Drones circle their anchors at a lazy pace, bobbing gently as they
// go. Position is a pure function of the clock, so no state to drift.
export function stepDrones(sortie, time) {
  for (const drone of sortie.drones) {
    const angle = drone.phase + time * drone.speed;
    drone.x = drone.cx + Math.cos(angle) * drone.orbit;
    drone.z = drone.cz + Math.sin(angle) * drone.orbit;
    drone.y = drone.cy + Math.sin(time * 1.7 + drone.phase) * 14;
  }
}
