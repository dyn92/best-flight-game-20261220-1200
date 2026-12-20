// birds.js — gulls over the lagoon. Three loose flocks circle the
// thermals above the islands, wheeling and gliding, scattering a little
// when the courier blasts through. They are pure atmosphere — no
// collision, no score — but they sell altitude and speed better than any
// gauge: a gull flashing past the wingtip is the sky telling you how
// fast you are really going.
//
// Each flock is a centre that drifts in a slow circle, with birds on
// individual orbits around it. Wingbeat is a sine per bird, phase-offset
// so the flock never flaps in unison like a chorus line.

import { clamp } from './config.js';
import { makeRandom } from './random.js';

// Flock anchors: over the cargo village, the home island shore, and the
// lagoon on the ring run — the three places the pilot looks most.
const ANCHORS = [
  { x: 620, y: 300, z: 1500 },
  { x: -260, y: 260, z: 2300 },
  { x: 180, y: 380, z: 420 },
];

export function createBirds(level) {
  const rng = makeRandom(level * 104729 + 17);
  const flocks = ANCHORS.map((anchor, index) => {
    const birds = [];
    const count = 7 + rng.int(0, 5);
    for (let i = 0; i < count; i++) {
      birds.push({
        orbit: rng.range(36, 130),
        angle: rng.range(0, Math.PI * 2),
        speed: rng.range(0.14, 0.3) * (rng.chance(0.5) ? 1 : -1),
        height: rng.range(-26, 34),
        bobPhase: rng.range(0, Math.PI * 2),
        flapPhase: rng.range(0, Math.PI * 2),
        flapRate: rng.range(6.5, 9.5),
        size: rng.range(0.8, 1.25),
        scatter: 0,
      });
    }
    return {
      anchor,
      birds,
      driftPhase: rng.range(0, Math.PI * 2),
      driftRate: rng.range(0.02, 0.045),
      index,
    };
  });
  return { flocks, time: 0 };
}

// Where a bird is right now, in world space. The flock centre itself
// wanders in a wide slow circle around its anchor, so the birds are
// never quite where the pilot left them last sortie.
function birdPosition(flock, bird, time) {
  const cx = flock.anchor.x + Math.sin(time * flock.driftRate + flock.driftPhase) * 190;
  const cz = flock.anchor.z + Math.cos(time * flock.driftRate * 0.8 + flock.driftPhase) * 190;
  const a = bird.angle + time * bird.speed;
  const radius = bird.orbit * (1 + bird.scatter * 1.6);
  return {
    x: cx + Math.cos(a) * radius,
    y: flock.anchor.y + bird.height + Math.sin(time * 0.9 + bird.bobPhase) * 7
      + bird.scatter * 26,
    z: cz + Math.sin(a) * radius,
    heading: a + (bird.speed > 0 ? Math.PI / 2 : -Math.PI / 2),
  };
}

// Advance the flocks and let the plane startle nearby birds: inside
// 90 m they burst outward and climb, then settle back over a few
// seconds. The scatter is per bird, so a near miss parts the flock
// around the wing instead of moving it as one lump.
export function stepBirds(birds, plane, dt) {
  birds.time += dt;
  for (const flock of birds.flocks) {
    for (const bird of flock.birds) {
      const pos = birdPosition(flock, bird, birds.time);
      const dist = Math.hypot(pos.x - plane.x, pos.y - plane.y, pos.z - plane.z);
      if (dist < 95 && !plane.landed) {
        bird.scatter = clamp(bird.scatter + dt * 2.4, 0, 1);
      } else {
        bird.scatter = clamp(bird.scatter - dt * 0.16, 0, 1);
      }
    }
  }
}

// Draw every bird in range as a little flapping gull: white body, grey
// wings that beat through a shallow arc, black wingtips. Far birds are
// a two-stroke chevron; near ones get a body and a tail fan.
export function drawBirds(ctx, cam, birds) {
  const time = birds.time;
  ctx.save();
  ctx.lineCap = 'round';
  for (const flock of birds.flocks) {
    for (const bird of flock.birds) {
      const pos = birdPosition(flock, bird, time);
      const p = cam.project(pos.x, pos.y, pos.z);
      if (!p || p.z > 2600) continue;
      const span = clamp(4.6 * bird.size * p.s, 2.5, 64);
      if (span < 3) continue;
      // Wingbeat: fast shallow beats, with a glide pause built into the
      // sine by squaring the part of the cycle near the top.
      const beat = Math.sin(time * bird.flapRate + bird.flapPhase);
      const lift = beat > 0 ? beat * beat : beat;
      const wingY = -lift * span * 0.34;
      const bodyY = Math.abs(lift) * span * 0.05;
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.95)';
      ctx.lineWidth = clamp(span * 0.09, 1, 4.5);
      ctx.beginPath();
      ctx.moveTo(p.x - span / 2, p.y + wingY);
      ctx.quadraticCurveTo(p.x - span * 0.18, p.y + bodyY - span * 0.06, p.x, p.y + bodyY);
      ctx.quadraticCurveTo(p.x + span * 0.18, p.y + bodyY - span * 0.06, p.x + span / 2, p.y + wingY);
      ctx.stroke();
      if (span > 13) {
        // Body and tail for birds close enough to read as birds.
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(p.x, p.y + bodyY, span * 0.16, span * 0.07, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#39424c';
        ctx.beginPath();
        ctx.arc(p.x - span / 2, p.y + wingY, Math.max(1, span * 0.035), 0, Math.PI * 2);
        ctx.arc(p.x + span / 2, p.y + wingY, Math.max(1, span * 0.035), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}
