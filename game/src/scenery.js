// Dawn Courier — scenery sprites.
//
// The world is rendered as flat cut-outs pinned to projected ground
// points. Each painter below receives a projection record whose `s`
// field says how many screen pixels one world metre occupies at that
// depth, so a sprite can be specified in metres and still shrink
// correctly into the distance. Every painter also caps its on-screen
// size: flying through a tree should not fill the monitor with green,
// and anything that would land as a couple of stray pixels is dropped.

import { clamp } from './config.js';

const FULL_TURN = Math.PI * 2;

// ---- small canvas vocabulary shared by the painters -------------------
// Keeping these in one place means each painter reads as a list of
// shapes rather than a pile of beginPath/fill bookkeeping.

function filledEllipse(pen, cx, cy, rx, ry, paint) {
  pen.fillStyle = paint;
  pen.beginPath();
  pen.ellipse(cx, cy, rx, ry, 0, 0, FULL_TURN);
  pen.fill();
}

function filledCircle(pen, cx, cy, radius, paint) {
  filledEllipse(pen, cx, cy, radius, radius, paint);
}

function filledRect(pen, x, y, width, height, paint) {
  pen.fillStyle = paint;
  pen.fillRect(x, y, width, height);
}

// `corners` is a flat [x0, y0, x1, y1, ...] list in screen pixels.
function filledPolygon(pen, corners, paint) {
  pen.fillStyle = paint;
  pen.beginPath();
  pen.moveTo(corners[0], corners[1]);
  for (let i = 2; i < corners.length; i += 2) {
    pen.lineTo(corners[i], corners[i + 1]);
  }
  pen.closePath();
  pen.fill();
}

// Stroke several independent segments in one path. `segments` is a flat
// [x0, y0, x1, y1, ...] list; consecutive pairs of points form a line.
function strokedSegments(pen, segments, paint, thickness) {
  pen.strokeStyle = paint;
  pen.lineWidth = thickness;
  pen.beginPath();
  for (let i = 0; i < segments.length; i += 4) {
    pen.moveTo(segments[i], segments[i + 1]);
    pen.lineTo(segments[i + 2], segments[i + 3]);
  }
  pen.stroke();
}

// A soft contact shadow: a wide, very flat ellipse hugging the ground.
function groundShadow(pen, cx, cy, rx, ry, paint) {
  filledEllipse(pen, cx, cy, rx, ry, paint);
}

// ---- projection --------------------------------------------------------

/**
 * Project a world point into screen space for sprite work. The returned
 * record carries the camera-space depth as `dist` alongside the usual
 * projection fields, which is what the culling and sorting code keys
 * off. Points behind the camera come back as null.
 */
export function billboard(_pen, camera, worldX, worldY, worldZ) {
  const projected = camera.project(worldX, worldY, worldZ);
  if (!projected) return null;
  return { ...projected, dist: projected.z };
}

// ---- vegetation and buildings ------------------------------------------

/** A conifer built from three stacked triangles over a stub of trunk. */
export function drawTree(pen, spot, tree) {
  const unit = spot.s * tree.s;
  const tall = Math.min(27 * unit, 175);
  if (tall < 3) return;

  groundShadow(pen, spot.x + tall * 0.16, spot.y, tall * 0.3, tall * 0.07, 'rgba(20,50,30,0.35)');
  filledRect(pen, spot.x - tall * 0.035, spot.y - tall * 0.22, tall * 0.07, tall * 0.22, '#5a4632');

  // Each tree carries a fixed tone so neighbouring pines vary a little
  // without flickering between frames.
  const foliage = ['#2e6b3a', '#357847', '#2a5f36'][Math.floor(tree.tone * 3) % 3];
  for (let tier = 0; tier < 3; tier++) {
    const tierWidth = tall * (0.52 - tier * 0.13);
    const tierBase = spot.y - tall * (0.16 + tier * 0.26);
    filledPolygon(pen, [
      spot.x - tierWidth / 2, tierBase,
      spot.x, tierBase - tall * 0.42,
      spot.x + tierWidth / 2, tierBase,
    ], foliage);
  }

  // Warm rim of first light on the very tip.
  filledPolygon(pen, [
    spot.x - tall * 0.05, spot.y - tall * 0.92,
    spot.x, spot.y - tall * 1.0,
    spot.x + tall * 0.05, spot.y - tall * 0.92,
  ], 'rgba(255,217,138,0.35)');
}

/** A cottage: coloured walls, steep roof, lamplit windows, one door. */
export function drawHouse(pen, spot, house) {
  const wide = Math.min(house.w * spot.s, 140);
  const wallHeight = wide * 0.62;
  if (wide < 4) return;

  groundShadow(pen, spot.x + wide * 0.12, spot.y, wide * 0.58, wallHeight * 0.1, 'rgba(20,50,30,0.28)');
  filledRect(pen, spot.x - wide / 2, spot.y - wallHeight, wide, wallHeight, house.tone);

  // Roof overhangs the walls on both sides.
  filledPolygon(pen, [
    spot.x - wide * 0.62, spot.y - wallHeight,
    spot.x, spot.y - wallHeight * 1.62,
    spot.x + wide * 0.62, spot.y - wallHeight,
  ], house.roof);

  for (const windowX of [-0.28, 0.12]) {
    filledRect(pen, spot.x + wide * windowX, spot.y - wallHeight * 0.72, wide * 0.18, wallHeight * 0.24, '#ffd98a');
  }
  filledRect(pen, spot.x - wide * 0.09, spot.y - wallHeight * 0.52, wide * 0.18, wallHeight * 0.52, '#6b4a2f');
}

/**
 * The headland lighthouse. Five banded storeys, a dark lamp room, and a
 * translucent beam that sweeps around as time passes. Past 3.2 km the
 * whole thing is culled — at that range it reads as noise, not signal.
 */
export function drawLighthouse(pen, camera, lighthouse, elapsed) {
  const foot = billboard(pen, camera, lighthouse.x, lighthouse.h, lighthouse.z);
  if (!foot || foot.dist > 3200) return;

  const unit = foot.s;
  const towerHeight = 72 * unit;
  const towerWidth = 13 * unit;

  // Dark rock the tower stands on.
  filledEllipse(pen, foot.x, foot.y, towerWidth * 0.9, Math.max(2, 2.2 * unit), 'rgba(38,49,58,0.45)');

  // Bands narrow as they climb, alternating cream and signal orange.
  const bandHeight = towerHeight / 5;
  for (let band = 0; band < 5; band++) {
    const bandWidth = towerWidth * (1 - band * 0.09);
    const bandBottom = foot.y - bandHeight * band;
    filledRect(
      pen,
      foot.x - bandWidth / 2,
      bandBottom - bandHeight,
      bandWidth,
      bandHeight,
      band % 2 ? '#e4572e' : '#f7efe0',
    );
  }

  filledRect(pen, foot.x - towerWidth * 0.34, foot.y - towerHeight - 7 * unit, towerWidth * 0.68, 7 * unit, '#26313a');
  const lampCentreY = foot.y - towerHeight - 3.5 * unit;

  // The beam is drawn as a level wedge whose horizontal reach follows
  // the cosine of the sweep angle, so it foreshortens as it turns
  // toward or away from the pilot instead of swinging like a clock hand.
  const sweep = elapsed * 0.7;
  const reach = Math.cos(sweep) * 190 * unit;
  pen.save();
  pen.globalAlpha = 0.16;
  filledPolygon(pen, [
    foot.x, lampCentreY,
    foot.x + reach, lampCentreY - 17 * unit,
    foot.x + reach, lampCentreY + 17 * unit,
  ], '#ffe9b0');
  pen.restore();

  filledCircle(pen, foot.x, lampCentreY, clamp(2.6 * unit, 2, 10), '#fff3cf');
}

// ---- things that fly ----------------------------------------------------

/** A drifting balloon: striped envelope, rigging, wicker basket. */
export function drawBalloon(pen, spot, balloon, elapsed) {
  const unit = spot.s;
  const radius = Math.min(balloon.r * 0.55 * unit, 92);
  if (radius < 3) return;

  const centreY = spot.y + Math.sin(elapsed * 0.8 + balloon.bob) * 4 * unit;

  // Stripes are nested ellipses painted outside-in; the innermost,
  // fully opaque stripe is the balloon's own colour.
  for (const stripe of [-2, -1, 0]) {
    pen.globalAlpha = stripe === 0 ? 1 : 0.85;
    filledEllipse(
      pen,
      spot.x,
      centreY,
      radius * (1 - Math.abs(stripe) * 0.22),
      radius * 1.12,
      stripe % 2 ? '#f7efe0' : balloon.hue,
    );
  }
  pen.globalAlpha = 1;

  strokedSegments(pen, [
    spot.x - radius * 0.4, centreY + radius * 0.95, spot.x - radius * 0.22, centreY + radius * 1.5,
    spot.x + radius * 0.4, centreY + radius * 0.95, spot.x + radius * 0.22, centreY + radius * 1.5,
  ], 'rgba(60,45,30,0.8)', clamp(0.35 * unit, 1, 3));

  filledRect(pen, spot.x - radius * 0.26, centreY + radius * 1.5, radius * 0.52, radius * 0.4, '#8a5a33');
  filledRect(pen, spot.x - radius * 0.28, centreY + radius * 1.5, radius * 0.56, Math.max(1.5, radius * 0.07), '#6b4a2f');
}

/** A rival quadcopter with blurred rotors and a blinking red eye. */
export function drawDrone(pen, spot, elapsed, phase) {
  const unit = spot.s;
  const reach = Math.min(10 * unit, 76);
  if (reach < 3) return;

  // Crossed arms first, so the rotor discs sit on top of their tips.
  strokedSegments(pen, [
    spot.x - reach, spot.y - reach * 0.3, spot.x + reach, spot.y + reach * 0.3,
    spot.x + reach, spot.y - reach * 0.3, spot.x - reach, spot.y + reach * 0.3,
  ], '#2b333c', clamp(0.9 * unit, 1.4, 6));

  pen.save();
  pen.globalAlpha = 0.35;
  for (const [sideX, sideY] of [[-1, -0.3], [1, -0.3], [-1, 0.3], [1, 0.3]]) {
    filledEllipse(pen, spot.x + sideX * reach, spot.y + sideY * reach, reach * 0.52, reach * 0.13, '#cfd8dc');
  }
  pen.restore();

  filledEllipse(pen, spot.x, spot.y, reach * 0.42, reach * 0.3, '#39424c');

  // Each drone blinks on its own phase so a group never pulses together.
  const eyePaint = Math.sin(elapsed * 6 + phase) > 0 ? '#ff4b3e' : '#8c2318';
  filledCircle(pen, spot.x, spot.y, Math.max(1.6, reach * 0.13), eyePaint);
}

// ---- pickups and cargo --------------------------------------------------

const PICKUP_HALO = { fuel: '#ff9d2e', repair: '#37e08b' };

/**
 * A collectible medallion floating in the flight path: a pulsing halo
 * tinted by kind, a dark coin with a gold rim, and a glyph on its face.
 */
export function drawPickup(pen, spot, pickup, elapsed) {
  const unit = spot.s;
  const centreY = spot.y + Math.sin(elapsed * 2.2 + pickup.x) * 3 * unit;
  const radius = Math.min(12 * unit, 68);
  if (radius < 4) return;

  pen.save();
  pen.globalAlpha = 0.3 + Math.sin(elapsed * 3) * 0.1;
  filledCircle(pen, spot.x, centreY, radius * 1.25, PICKUP_HALO[pickup.kind] ?? '#ffd166');
  pen.restore();

  filledCircle(pen, spot.x, centreY, radius, 'rgba(20,34,44,0.88)');
  pen.strokeStyle = '#ffd166';
  pen.lineWidth = clamp(0.8 * unit, 1.4, 5);
  pen.beginPath();
  pen.arc(spot.x, centreY, radius, 0, FULL_TURN);
  pen.stroke();

  // Fainter inner ring, like the milled edge of a coin.
  pen.strokeStyle = 'rgba(255,209,102,0.35)';
  pen.lineWidth = clamp(0.35 * unit, 1, 2.5);
  pen.beginPath();
  pen.arc(spot.x, centreY, radius * 0.82, 0, FULL_TURN);
  pen.stroke();

  pen.fillStyle = '#fff7dd';
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  if (pickup.kind === 'star') {
    pen.font = `${Math.max(10, radius * 1.15)}px Georgia, serif`;
    pen.fillText('★', spot.x, centreY + radius * 0.06);
  } else if (pickup.kind === 'fuel') {
    filledRect(pen, spot.x - radius * 0.34, centreY - radius * 0.42, radius * 0.68, radius * 0.84, '#e4572e');
    pen.fillStyle = '#fff7dd';
    pen.font = `bold ${Math.max(8, radius * 0.42)}px system-ui, sans-serif`;
    pen.fillText('FUEL', spot.x, centreY);
  } else {
    filledRect(pen, spot.x - radius * 0.14, centreY - radius * 0.44, radius * 0.28, radius * 0.88, '#37e08b');
    filledRect(pen, spot.x - radius * 0.44, centreY - radius * 0.14, radius * 0.88, radius * 0.28, '#37e08b');
  }
}

/** The cargo crate, under its parachute until the moment it lands. */
export function drawCrate(pen, camera, crate) {
  const spot = billboard(pen, camera, crate.x, crate.y, crate.z);
  if (!spot) return;

  const unit = spot.s;
  const side = Math.min(8 * unit, 64);

  if (crate.chute && !crate.landed) {
    // Two nested domes give the canopy its orange-and-cream panels.
    for (const [domeRadius, domePaint] of [[1.5, '#e4572e'], [0.95, '#f7efe0']]) {
      pen.fillStyle = domePaint;
      pen.beginPath();
      pen.arc(spot.x, spot.y - side * 1.5, side * domeRadius, Math.PI, 0);
      pen.closePath();
      pen.fill();
    }
    strokedSegments(pen, [
      spot.x - side * 1.45, spot.y - side * 1.5, spot.x - side * 0.4, spot.y - side * 0.4,
      spot.x + side * 1.45, spot.y - side * 1.5, spot.x + side * 0.4, spot.y - side * 0.4,
    ], 'rgba(60,45,30,0.85)', clamp(0.35 * unit, 1, 3));
  }

  // Braced wooden box: face, frame, then the diagonal cross.
  filledRect(pen, spot.x - side / 2, spot.y - side / 2, side, side * 0.82, '#a9743f');
  pen.strokeStyle = '#6b4a2f';
  pen.lineWidth = clamp(0.5 * unit, 1, 4);
  pen.strokeRect(spot.x - side / 2, spot.y - side / 2, side, side * 0.82);
  strokedSegments(pen, [
    spot.x - side / 2, spot.y - side / 2, spot.x + side / 2, spot.y + side * 0.32,
    spot.x + side / 2, spot.y - side / 2, spot.x - side / 2, spot.y + side * 0.32,
  ], '#6b4a2f', clamp(0.5 * unit, 1, 4));
}

// ---- sky ----------------------------------------------------------------

/**
 * Dawn cloud banks. Only the twenty nearest clouds inside 4.2 km are
 * painted, farthest first so nearer banks overlap correctly, and any
 * cloud the plane is about to enter is skipped rather than allowed to
 * white out the screen. `elapsed` and `plane` are accepted for the
 * caller's convenience; the banks are still for now.
 */
export function drawClouds(pen, camera, clouds, _elapsed, _plane) {
  const visible = clouds
    .map((cloud) => ({ cloud, spot: billboard(pen, camera, cloud.x, cloud.y, cloud.z) }))
    .filter(({ spot }) => spot && spot.dist < 4200)
    .sort((near, far) => far.spot.dist - near.spot.dist)
    .slice(0, 20);

  for (const { cloud, spot } of visible) {
    const bulk = Math.min(spot.s * cloud.s, 150);
    if (bulk < 6 || spot.dist < 180) continue;

    pen.save();
    // Distant banks melt into the haze instead of ending at a hard edge.
    pen.globalAlpha = clamp(1.15 - spot.dist / 3800, 0.25, 0.92);
    for (let puff = 0; puff < cloud.puffs; puff++) {
      const across = puff / (cloud.puffs - 1) - 0.5;
      const puffX = spot.x + across * bulk * 2.1;
      const puffY = spot.y + Math.sin(cloud.seed + puff * 1.7) * bulk * 0.16;
      const puffRadius = bulk * (0.62 - Math.abs(across) * 0.5);
      // Shadowed belly, then the lit crown slightly above it.
      filledEllipse(pen, puffX, puffY, puffRadius * 1.3, puffRadius * 0.66, 'rgba(243,226,205,0.55)');
      filledEllipse(pen, puffX, puffY - puffRadius * 0.14, puffRadius * 1.05, puffRadius * 0.52, 'rgba(255,250,240,0.85)');
    }
    pen.restore();
  }
}

// ---- airfield furniture -------------------------------------------------

/**
 * The windsock by the home strip. Its cone streams along the projected
 * wind direction, lifts as the breeze freshens, droops in calm air and
 * flutters faster the harder it blows — a pilot on final can read
 * strength, direction and gustiness off it at a glance.
 */
export function drawWindsock(pen, camera, sock, wind, elapsed) {
  const foot = billboard(pen, camera, sock.x, sock.h, sock.z);
  if (!foot) return;

  const poleHeight = Math.min(15 * foot.s, 120);
  if (poleHeight < 4) return;
  const mouthX = foot.x;
  const mouthY = foot.y - poleHeight;

  strokedSegments(pen, [foot.x, foot.y, mouthX, mouthY], '#e8e2d4', Math.max(1.4, poleHeight * 0.035));
  groundShadow(pen, foot.x + poleHeight * 0.1, foot.y, poleHeight * 0.16, poleHeight * 0.035, 'rgba(20,40,30,0.3)');

  const windStrength = Math.hypot(wind.x, wind.z);

  // Where does "downwind" point on screen? Project a point a few metres
  // downwind of the pole top and measure from the top to there.
  const downwind = billboard(pen, camera, sock.x + wind.x * 6, sock.h + 15, sock.z + wind.z * 6);
  let streamX = 1;
  let streamY = 0.25;
  if (downwind && windStrength > 0.3) {
    const offsetX = downwind.x - mouthX;
    const offsetY = downwind.y - mouthY;
    const offsetLength = Math.hypot(offsetX, offsetY) || 1;
    streamX = offsetX / offsetLength;
    streamY = offsetY / offsetLength;
  }

  // Blend the stream direction toward straight-down as the wind dies,
  // then renormalise so the cone keeps its length.
  const lift = clamp(windStrength / 14, 0, 1);
  streamY = streamY * lift + (1 - lift) * 0.85;
  const streamLength = Math.hypot(streamX, streamY) || 1;
  streamX /= streamLength;
  streamY /= streamLength;

  const coneLength = poleHeight * (0.55 + lift * 0.5);
  const flutter = Math.sin(elapsed * (4 + windStrength * 0.7)) * poleHeight * 0.03 * (0.4 + lift);
  const acrossX = -streamY;
  const acrossY = streamX;
  const mouthHalf = poleHeight * 0.085;
  const tailHalf = poleHeight * 0.028;
  const tailX = mouthX + streamX * coneLength + acrossX * flutter;
  const tailY = mouthY + streamY * coneLength + acrossY * flutter;

  // Three bands, tapering from mouth to tail.
  const bandPaints = ['#e8572e', '#fff7dd', '#e8572e'];
  for (let band = 0; band < 3; band++) {
    const from = band / 3;
    const to = (band + 1) / 3;
    const startX = mouthX + (tailX - mouthX) * from;
    const startY = mouthY + (tailY - mouthY) * from;
    const endX = mouthX + (tailX - mouthX) * to;
    const endY = mouthY + (tailY - mouthY) * to;
    const startHalf = mouthHalf + (tailHalf - mouthHalf) * from;
    const endHalf = mouthHalf + (tailHalf - mouthHalf) * to;
    filledPolygon(pen, [
      startX + acrossX * startHalf, startY + acrossY * startHalf,
      endX + acrossX * endHalf, endY + acrossY * endHalf,
      endX - acrossX * endHalf, endY - acrossY * endHalf,
      startX - acrossX * startHalf, startY - acrossY * startHalf,
    ], bandPaints[band]);
  }

  // The hoop the cone hangs from.
  strokedSegments(pen, [
    mouthX + acrossX * mouthHalf, mouthY + acrossY * mouthHalf,
    mouthX - acrossX * mouthHalf, mouthY - acrossY * mouthHalf,
  ], '#8a4a2b', Math.max(1, poleHeight * 0.02));
}

// One lamp: a soft radial glow with a bright core inside it. `tint` is
// an "r, g, b" triple so the glow can fade to transparent.
function runwayLamp(pen, spot, glowRadius, tint, corePaint, glowAlpha) {
  const wash = pen.createRadialGradient(spot.x, spot.y, 0, spot.x, spot.y, glowRadius * 2.6);
  wash.addColorStop(0, `rgba(${tint}, ${glowAlpha})`);
  wash.addColorStop(1, `rgba(${tint}, 0)`);
  filledCircle(pen, spot.x, spot.y, glowRadius * 2.6, wash);
  filledCircle(pen, spot.x, spot.y, Math.max(1.1, glowRadius * 0.42), corePaint);
}

/**
 * Edge lights chasing down both sides of the strip toward the
 * threshold, plus a steady green threshold bar. The chase runs on
 * elapsed time alone, so it never looks like a signal aimed at one
 * particular pilot.
 */
export function drawRunwayEdgeLights(pen, camera, runway, elapsed) {
  const halfLength = runway.length / 2;
  const edgeOffset = runway.width / 2 + 7;
  const lampSpacing = 70;
  const lampSteps = Math.floor(runway.length / lampSpacing);

  for (const side of [-1, 1]) {
    for (let step = 0; step <= lampSteps; step++) {
      const spot = billboard(
        pen,
        camera,
        runway.x + side * edgeOffset,
        runway.height + 2,
        runway.z - halfLength + step * lampSpacing,
      );
      if (!spot || spot.dist > 3400) continue;
      const chase = 0.55 + 0.45 * Math.sin(elapsed * 3.2 - step * 0.85);
      runwayLamp(pen, spot, clamp(7 * spot.s, 1.6, 15), '255, 214, 130', '#ffe9b0', (0.75 * chase).toFixed(3));
    }
  }

  // Green bar across the near end: land from here.
  for (let slot = -3; slot <= 3; slot++) {
    const spot = billboard(
      pen,
      camera,
      runway.x + slot * (runway.width / 7),
      runway.height + 2,
      runway.z - halfLength - 4,
    );
    if (!spot || spot.dist > 3400) continue;
    const radius = clamp(6 * spot.s, 1.4, 12);
    filledCircle(pen, spot.x, spot.y, radius * 2.2, 'rgba(55, 224, 139, 0.35)');
    filledCircle(pen, spot.x, spot.y, Math.max(1.1, radius * 0.45), '#37e08b');
  }
}

// ---- harbour traffic ----------------------------------------------------

/**
 * The little fishing fleet. Each boat sails a straight leg at its own
 * pace, then swings around and sails back, so the lagoon under the
 * ring run is never completely still.
 */
export function createBoats() {
  return [
    { x: -420, z: 900, heading: 0.5, speed: 7, hue: '#b5522f', leg: 0 },
    { x: 520, z: 300, heading: -0.9, speed: 6, hue: '#2e6b8a', leg: 0 },
    { x: 240, z: 2050, heading: 2.6, speed: 5, hue: '#3e7d43', leg: 0 },
    { x: -760, z: 2500, heading: 1.2, speed: 6.5, hue: '#c96a3a', leg: 0 },
    { x: 900, z: 2400, heading: -2.2, speed: 5.5, hue: '#7d5a43', leg: 0 },
  ];
}

export function stepBoats(fleet, deltaSeconds) {
  for (const boat of fleet) {
    boat.leg += deltaSeconds;
    boat.x += Math.sin(boat.heading) * boat.speed * deltaSeconds;
    boat.z += Math.cos(boat.heading) * boat.speed * deltaSeconds;
    // Turn at the end of a leg, or sooner if she has wandered too far
    // from the archipelago. The turn is a swing, not a teleport.
    const strayed = Math.hypot(boat.x, boat.z - 1400) > 2300;
    if (boat.leg > 95 || strayed) {
      boat.heading += Math.PI * 0.92;
      boat.leg = 0;
    }
  }
}

export function drawBoats(pen, camera, fleet, elapsed) {
  for (const boat of fleet) {
    const spot = billboard(pen, camera, boat.x, 0, boat.z);
    if (!spot || spot.dist > 3000) continue;

    const unit = clamp(spot.s, 0.02, 2.4);
    const hullWidth = 34 * unit;
    if (hullWidth < 3) continue;

    pen.save();
    pen.translate(spot.x, spot.y + Math.sin(elapsed * 1.3 + boat.x * 0.01) * 1.6 * unit);

    // Foam V trailing behind the stern.
    strokedSegments(pen, [
      -hullWidth * 0.32, 2 * unit, -hullWidth * 1.5, 16 * unit,
      hullWidth * 0.32, 2 * unit, hullWidth * 1.5, 16 * unit,
    ], 'rgba(240, 250, 252, 0.5)', Math.max(1, 2.2 * unit));

    // Hull with a curved sheer, topped by a pale painted stripe.
    pen.fillStyle = boat.hue;
    pen.beginPath();
    pen.moveTo(-hullWidth / 2, -4 * unit);
    pen.quadraticCurveTo(0, 7 * unit, hullWidth / 2, -4 * unit);
    pen.lineTo(hullWidth * 0.38, -9 * unit);
    pen.lineTo(-hullWidth * 0.38, -9 * unit);
    pen.closePath();
    pen.fill();
    filledRect(pen, -hullWidth * 0.38, -9 * unit, hullWidth * 0.76, 2.4 * unit, 'rgba(255, 247, 221, 0.9)');

    // Mast, then main and fore sails bellied by the same wind the
    // pilot is fighting on final.
    const mastHeight = 40 * unit;
    strokedSegments(pen, [0, -8 * unit, 0, -8 * unit - mastHeight], '#5a4632', Math.max(1, 2 * unit));

    pen.fillStyle = 'rgba(255, 250, 238, 0.96)';
    pen.beginPath();
    pen.moveTo(1.5 * unit, -10 * unit - mastHeight);
    pen.quadraticCurveTo(hullWidth * 0.52, -8 * unit - mastHeight * 0.45, hullWidth * 0.34, -9 * unit);
    pen.lineTo(1.5 * unit, -9 * unit);
    pen.closePath();
    pen.fill();

    pen.fillStyle = 'rgba(232, 207, 154, 0.9)';
    pen.beginPath();
    pen.moveTo(-1.5 * unit, -10 * unit - mastHeight * 0.82);
    pen.quadraticCurveTo(-hullWidth * 0.4, -8 * unit - mastHeight * 0.4, -hullWidth * 0.3, -9 * unit);
    pen.lineTo(-1.5 * unit, -9 * unit);
    pen.closePath();
    pen.fill();

    pen.restore();
  }
}

// A single stacked crate on the pier: face, frame, diagonal brace.
function pierCrate(pen, centreX, baseY, size, paint, unit) {
  filledRect(pen, centreX - size / 2, baseY - size, size, size, paint);
  pen.strokeStyle = 'rgba(70, 50, 30, 0.7)';
  pen.lineWidth = Math.max(0.8, unit);
  pen.strokeRect(centreX - size / 2, baseY - size, size, size);
  strokedSegments(pen, [
    centreX - size / 2, baseY - size, centreX + size / 2, baseY,
    centreX + size / 2, baseY - size, centreX - size / 2, baseY,
  ], 'rgba(70, 50, 30, 0.7)', Math.max(0.8, unit));
}

/**
 * The home harbour beside the strip: a stone pier on timber piles,
 * lamp posts along its length, and crates waiting at the pier head for
 * the morning boat. A landmark for the downwind leg as much as a port.
 */
export function drawHarbour(pen, camera, elapsed) {
  const shoreEnd = billboard(pen, camera, 300, 4, 2520);
  const pierHead = billboard(pen, camera, 520, 4, 2380);
  if (!shoreEnd || !pierHead || shoreEnd.dist > 3400) return;

  const unit = clamp(shoreEnd.s, 0.02, 2.2);
  // Point a fraction `t` of the way from shore to pier head, in pixels.
  const alongPier = (t) => ({
    x: shoreEnd.x + (pierHead.x - shoreEnd.x) * t,
    y: shoreEnd.y + (pierHead.y - shoreEnd.y) * t,
  });

  pen.save();
  pen.lineCap = 'round';

  // Deck: a thick stroke for the stonework, a paler one for its top.
  strokedSegments(pen, [shoreEnd.x, shoreEnd.y, pierHead.x, pierHead.y], '#8a7a63', Math.max(2, 13 * unit));
  strokedSegments(
    pen,
    [shoreEnd.x, shoreEnd.y - 3 * unit, pierHead.x, pierHead.y - 3 * unit],
    '#c9b896',
    Math.max(1, 5 * unit),
  );

  // Piles dropping into the water, each with a shivering reflection.
  for (let pile = 0; pile <= 6; pile++) {
    const { x: pileX, y: pileY } = alongPier(pile / 6);
    strokedSegments(pen, [pileX, pileY, pileX, pileY + 12 * unit], 'rgba(90, 70, 50, 0.85)', Math.max(1, 2.4 * unit));
    const shiver = Math.sin(elapsed * 2.2 + pile * 1.7) * 2.4 * unit;
    strokedSegments(
      pen,
      [pileX - 5 * unit + shiver, pileY + 14 * unit, pileX + 5 * unit + shiver, pileY + 14 * unit],
      'rgba(240, 250, 252, 0.28)',
      Math.max(1, 2.4 * unit),
    );
  }

  // Lamp posts, still burning at dawn.
  for (let lamp = 0; lamp <= 4; lamp++) {
    const { x: lampX, y: lampY } = alongPier(lamp / 4);
    const lampHeight = 17 * unit;
    const bulbY = lampY - 4 * unit - lampHeight;
    strokedSegments(pen, [lampX, lampY - 4 * unit, lampX, bulbY], '#39424c', Math.max(1, 1.8 * unit));
    const halo = pen.createRadialGradient(lampX, bulbY, 0, lampX, bulbY, 13 * unit);
    halo.addColorStop(0, 'rgba(255, 214, 130, 0.85)');
    halo.addColorStop(1, 'rgba(255, 214, 130, 0)');
    filledCircle(pen, lampX, bulbY, 13 * unit, halo);
    filledCircle(pen, lampX, bulbY, Math.max(1.2, 2.2 * unit), '#ffe9b0');
  }

  // Cargo stacked at the pier head.
  const crateSize = Math.max(3, 11 * unit);
  pierCrate(pen, pierHead.x - crateSize * 0.7, pierHead.y - 4 * unit, crateSize, '#b08954', unit);
  pierCrate(pen, pierHead.x + crateSize * 0.45, pierHead.y - 4 * unit, crateSize * 0.85, '#9c7a4a', unit);
  pierCrate(pen, pierHead.x - crateSize * 0.15, pierHead.y - 4 * unit - crateSize, crateSize * 0.8, '#c09a63', unit);

  pen.restore();
}
