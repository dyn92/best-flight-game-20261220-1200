// scenery.js — everything that stands on or floats over the islands:
// pine trees, village houses, the lighthouse, balloons, rival drones,
// pickups, the cargo crate under its parachute, and the clouds.
//
// Every sprite here is a billboard: a flat shape drawn at the screen
// position of a world point, sized in metres through the camera
// projection (p.s is pixels-per-metre at that depth). Sizes are capped
// so nothing balloons absurdly when the plane skims right past it, and
// anything too small to read is skipped entirely.

import { clamp } from './config.js';

// Project a world point for billboard drawing. Returns the screen
// position plus `dist` (camera-space depth) for sorting/culling, or
// null when the point is behind the camera.
export function billboard(ctx, cam, x, y, z) {
  const p = cam.project(x, y, z);
  if (!p) return null;
  return { ...p, dist: p.z };
}

// A three-tier pine: soft ground shadow, short trunk, stacked triangles
// in one of three greens picked by the tree's fixed tone value.
export function drawTree(ctx, p, tree) {
  const s = p.s * tree.s;
  const height = Math.min(27 * s, 175);
  if (height < 3) return;
  // Ground shadow, offset a touch toward the viewer.
  ctx.fillStyle = 'rgba(20,50,30,0.35)';
  ctx.beginPath();
  ctx.ellipse(p.x + height * 0.16, p.y, height * 0.3, height * 0.07, 0, 0, Math.PI * 2);
  ctx.fill();
  // Trunk.
  ctx.fillStyle = '#5a4632';
  ctx.fillRect(p.x - height * 0.035, p.y - height * 0.22, height * 0.07, height * 0.22);
  // Canopy tiers, widest at the bottom.
  const greens = ['#2e6b3a', '#357847', '#2a5f36'];
  ctx.fillStyle = greens[Math.floor(tree.tone * 3) % 3];
  for (let i = 0; i < 3; i++) {
    const wdt = height * (0.52 - i * 0.13);
    const baseY = p.y - height * (0.16 + i * 0.26);
    ctx.beginPath();
    ctx.moveTo(p.x - wdt / 2, baseY);
    ctx.lineTo(p.x, baseY - height * 0.42);
    ctx.lineTo(p.x + wdt / 2, baseY);
    ctx.closePath();
    ctx.fill();
  }
  // A dawn-lit tip so the silhouette catches the light.
  ctx.fillStyle = 'rgba(255,217,138,0.35)';
  ctx.beginPath();
  ctx.moveTo(p.x - height * 0.05, p.y - height * 0.92);
  ctx.lineTo(p.x, p.y - height * 1.0);
  ctx.lineTo(p.x + height * 0.05, p.y - height * 0.92);
  ctx.closePath();
  ctx.fill();
}

// A village cottage: painted walls, pitched roof, two lit windows and a
// door. Wall and roof colours come from the scatter data, so each
// village keeps its own palette.
export function drawHouse(ctx, p, house) {
  const s = p.s;
  const wdt = Math.min(house.w * s, 140);
  const hgt = wdt * 0.62;
  if (wdt < 4) return;
  // Soft ground shadow to seat the cottage on the terrain.
  ctx.fillStyle = 'rgba(20,50,30,0.28)';
  ctx.beginPath();
  ctx.ellipse(p.x + wdt * 0.12, p.y, wdt * 0.58, hgt * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();
  // Walls.
  ctx.fillStyle = house.tone;
  ctx.fillRect(p.x - wdt / 2, p.y - hgt, wdt, hgt);
  // Pitched roof with a slight overhang.
  ctx.beginPath();
  ctx.moveTo(p.x - wdt * 0.62, p.y - hgt);
  ctx.lineTo(p.x, p.y - hgt * 1.62);
  ctx.lineTo(p.x + wdt * 0.62, p.y - hgt);
  ctx.closePath();
  ctx.fillStyle = house.roof;
  ctx.fill();
  // Windows, lit for dawn.
  ctx.fillStyle = '#ffd98a';
  ctx.fillRect(p.x - wdt * 0.28, p.y - hgt * 0.72, wdt * 0.18, hgt * 0.24);
  ctx.fillRect(p.x + wdt * 0.12, p.y - hgt * 0.72, wdt * 0.18, hgt * 0.24);
  // Door.
  ctx.fillStyle = '#6b4a2f';
  ctx.fillRect(p.x - wdt * 0.09, p.y - hgt * 0.52, wdt * 0.18, hgt * 0.52);
}

// The striped lighthouse on its headland, with a slowly sweeping beam.
// Culled beyond 3.2 km, where it would be a few pixels of noise.
export function drawLighthouse(ctx, cam, lh, time) {
  const base = billboard(ctx, cam, lh.x, lh.h, lh.z);
  if (!base || base.dist > 3200) return;
  const s = base.s;
  const hgt = 72 * s;
  const wdt = 13 * s;
  // Rocky footing under the tower.
  ctx.fillStyle = 'rgba(38,49,58,0.45)';
  ctx.beginPath();
  ctx.ellipse(base.x, base.y, wdt * 0.9, Math.max(2, 2.2 * s), 0, 0, Math.PI * 2);
  ctx.fill();
  // Five tapering bands, alternating cream and signal orange.
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = i % 2 ? '#e4572e' : '#f7efe0';
    const y0 = base.y - (hgt / 5) * i;
    const taper = 1 - i * 0.09;
    ctx.fillRect(base.x - (wdt * taper) / 2, y0 - hgt / 5, wdt * taper, hgt / 5);
  }
  // Lamp room cap.
  ctx.fillStyle = '#26313a';
  ctx.fillRect(base.x - wdt * 0.34, base.y - hgt - 7 * s, wdt * 0.68, 7 * s);
  const lampY = base.y - hgt - 3.5 * s;
  // Rotating beam: a translucent wedge that swings with time. Only the
  // horizontal reach is drawn — the wedge stays level for readability.
  const beamA = time * 0.7;
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.beginPath();
  ctx.moveTo(base.x, lampY);
  ctx.lineTo(base.x + Math.cos(beamA) * 190 * s, lampY - 17 * s);
  ctx.lineTo(base.x + Math.cos(beamA) * 190 * s, lampY + 17 * s);
  ctx.closePath();
  ctx.fillStyle = '#ffe9b0';
  ctx.fill();
  ctx.restore();
  // The lamp itself.
  ctx.beginPath();
  ctx.arc(base.x, lampY, clamp(2.6 * s, 2, 10), 0, Math.PI * 2);
  ctx.fillStyle = '#fff3cf';
  ctx.fill();
}

// A hot-air balloon: striped envelope (nested ellipses), rigging lines
// and a wicker basket, bobbing gently on its own phase.
export function drawBalloon(ctx, p, balloon, time) {
  const s = p.s;
  const r = Math.min(balloon.r * 0.55 * s, 92);
  if (r < 3) return;
  const bobY = Math.sin(time * 0.8 + balloon.bob) * 4 * s;
  const cy = p.y + bobY;
  // Envelope stripes, drawn wide-to-narrow so the centre stripe sits on
  // top; the loop stops once the middle stripe is painted.
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.ellipse(p.x, cy, r * (1 - Math.abs(i) * 0.22), r * 1.12, 0, 0, Math.PI * 2);
    ctx.fillStyle = i % 2 ? '#f7efe0' : balloon.hue;
    ctx.globalAlpha = i === 0 ? 1 : 0.85;
    ctx.fill();
    ctx.globalAlpha = 1;
    if (i === 0) break;
  }
  // Rigging from envelope to basket.
  ctx.strokeStyle = 'rgba(60,45,30,0.8)';
  ctx.lineWidth = clamp(0.35 * s, 1, 3);
  ctx.beginPath();
  ctx.moveTo(p.x - r * 0.4, cy + r * 0.95);
  ctx.lineTo(p.x - r * 0.22, cy + r * 1.5);
  ctx.moveTo(p.x + r * 0.4, cy + r * 0.95);
  ctx.lineTo(p.x + r * 0.22, cy + r * 1.5);
  ctx.stroke();
  // Basket, with a darker rim along the top edge.
  ctx.fillStyle = '#8a5a33';
  ctx.fillRect(p.x - r * 0.26, cy + r * 1.5, r * 0.52, r * 0.4);
  ctx.fillStyle = '#6b4a2f';
  ctx.fillRect(p.x - r * 0.28, cy + r * 1.5, r * 0.56, Math.max(1.5, r * 0.07));
}

// A rival quadcopter: X-frame arms, four blurred rotor discs, a dark
// body and a blinking red eye. The blink phase is per-drone so a swarm
// never pulses in unison.
export function drawDrone(ctx, p, time, phase) {
  const s = p.s;
  const r = Math.min(10 * s, 76);
  if (r < 3) return;
  // Arms.
  ctx.strokeStyle = '#2b333c';
  ctx.lineWidth = clamp(0.9 * s, 1.4, 6);
  ctx.beginPath();
  ctx.moveTo(p.x - r, p.y - r * 0.3);
  ctx.lineTo(p.x + r, p.y + r * 0.3);
  ctx.moveTo(p.x + r, p.y - r * 0.3);
  ctx.lineTo(p.x - r, p.y + r * 0.3);
  ctx.stroke();
  // Rotor blur discs at the four arm ends.
  for (const [dx, dy] of [[-1, -0.3], [1, -0.3], [-1, 0.3], [1, 0.3]]) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.ellipse(p.x + dx * r, p.y + dy * r, r * 0.52, r * 0.13, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#cfd8dc';
    ctx.fill();
    ctx.restore();
  }
  // Body.
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, r * 0.42, r * 0.3, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#39424c';
  ctx.fill();
  // Blinking eye.
  const eye = Math.sin(time * 6 + phase) > 0 ? '#ff4b3e' : '#8c2318';
  ctx.beginPath();
  ctx.arc(p.x, p.y, Math.max(1.6, r * 0.13), 0, Math.PI * 2);
  ctx.fillStyle = eye;
  ctx.fill();
}

// A floating pickup medallion: pulsing halo in the kind's colour, dark
// disc with a gold rim, and a glyph — star, fuel can or repair cross.
export function drawPickup(ctx, p, pickup, time) {
  const s = p.s;
  const bob = Math.sin(time * 2.2 + pickup.x) * 3 * s;
  const cy = p.y + bob;
  const r = Math.min(12 * s, 68);
  if (r < 4) return;
  const halo = pickup.kind === 'fuel' ? '#ff9d2e' : pickup.kind === 'repair' ? '#37e08b' : '#ffd166';
  // Pulsing halo behind the disc.
  ctx.save();
  ctx.globalAlpha = 0.3 + Math.sin(time * 3) * 0.1;
  ctx.beginPath();
  ctx.arc(p.x, cy, r * 1.25, 0, Math.PI * 2);
  ctx.fillStyle = halo;
  ctx.fill();
  ctx.restore();
  // Disc and rim.
  ctx.beginPath();
  ctx.arc(p.x, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20,34,44,0.88)';
  ctx.fill();
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = clamp(0.8 * s, 1.4, 5);
  ctx.stroke();
  // A faint inner ring for a minted-coin feel.
  ctx.beginPath();
  ctx.arc(p.x, cy, r * 0.82, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,209,102,0.35)';
  ctx.lineWidth = clamp(0.35 * s, 1, 2.5);
  ctx.stroke();
  // Glyph.
  ctx.fillStyle = '#fff7dd';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (pickup.kind === 'star') {
    ctx.font = `${Math.max(10, r * 1.15)}px Georgia, serif`;
    ctx.fillText('★', p.x, cy + r * 0.06);
  } else if (pickup.kind === 'fuel') {
    ctx.fillStyle = '#e4572e';
    ctx.fillRect(p.x - r * 0.34, cy - r * 0.42, r * 0.68, r * 0.84);
    ctx.fillStyle = '#fff7dd';
    ctx.font = `bold ${Math.max(8, r * 0.42)}px system-ui, sans-serif`;
    ctx.fillText('FUEL', p.x, cy);
  } else {
    ctx.fillStyle = '#37e08b';
    ctx.fillRect(p.x - r * 0.14, cy - r * 0.44, r * 0.28, r * 0.88);
    ctx.fillRect(p.x - r * 0.44, cy - r * 0.14, r * 0.88, r * 0.28);
  }
}

// The cargo crate: a braced wooden box, with its two-tone parachute and
// shroud lines while it is still falling under canopy.
export function drawCrate(ctx, cam, crate) {
  const p = billboard(ctx, cam, crate.x, crate.y, crate.z);
  if (!p) return;
  const s = p.s;
  const box = Math.min(8 * s, 64);
  if (crate.chute && !crate.landed) {
    // Canopy: orange outer dome, cream inner dome.
    ctx.beginPath();
    ctx.arc(p.x, p.y - box * 1.5, box * 1.5, Math.PI, 0);
    ctx.closePath();
    ctx.fillStyle = '#e4572e';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(p.x, p.y - box * 1.5, box * 0.95, Math.PI, 0);
    ctx.closePath();
    ctx.fillStyle = '#f7efe0';
    ctx.fill();
    // Shroud lines down to the crate corners.
    ctx.strokeStyle = 'rgba(60,45,30,0.85)';
    ctx.lineWidth = clamp(0.35 * s, 1, 3);
    ctx.beginPath();
    ctx.moveTo(p.x - box * 1.45, p.y - box * 1.5);
    ctx.lineTo(p.x - box * 0.4, p.y - box * 0.4);
    ctx.moveTo(p.x + box * 1.45, p.y - box * 1.5);
    ctx.lineTo(p.x + box * 0.4, p.y - box * 0.4);
    ctx.stroke();
  }
  // Box with edge frame and cross bracing.
  ctx.fillStyle = '#a9743f';
  ctx.fillRect(p.x - box / 2, p.y - box / 2, box, box * 0.82);
  ctx.strokeStyle = '#6b4a2f';
  ctx.lineWidth = clamp(0.5 * s, 1, 4);
  ctx.strokeRect(p.x - box / 2, p.y - box / 2, box, box * 0.82);
  ctx.beginPath();
  ctx.moveTo(p.x - box / 2, p.y - box / 2);
  ctx.lineTo(p.x + box / 2, p.y + box * 0.32);
  ctx.moveTo(p.x + box / 2, p.y - box / 2);
  ctx.lineTo(p.x - box / 2, p.y + box * 0.32);
  ctx.stroke();
}

// Dawn clouds: clusters of overlapping puffs, warm-shadowed underneath
// and cream on top, fading into the haze with distance. Only the
// nearest twenty within range are drawn, far to near, and clouds the
// plane is about to enter are skipped so they never white out the view.
export function drawClouds(ctx, cam, clouds, time, plane) {
  const sorted = clouds
    .map((cloud) => ({ cloud, p: billboard(ctx, cam, cloud.x, cloud.y, cloud.z) }))
    .filter((entry) => entry.p && entry.p.dist < 4200)
    .sort((a, b) => b.p.dist - a.p.dist)
    .slice(0, 20);
  for (const { cloud, p } of sorted) {
    const s = Math.min(p.s * cloud.s, 150);
    if (s < 6 || p.dist < 180) continue;
    ctx.save();
    ctx.globalAlpha = clamp(1.15 - p.dist / 3800, 0.25, 0.92);
    for (let i = 0; i < cloud.puffs; i++) {
      const t = i / (cloud.puffs - 1) - 0.5;
      const px = p.x + t * s * 2.1;
      const py = p.y + Math.sin(cloud.seed + i * 1.7) * s * 0.16;
      const pr = s * (0.62 - Math.abs(t) * 0.5);
      // Warm shadowed belly.
      ctx.fillStyle = 'rgba(243,226,205,0.55)';
      ctx.beginPath();
      ctx.ellipse(px, py, pr * 1.3, pr * 0.66, 0, 0, Math.PI * 2);
      ctx.fill();
      // Lit top.
      ctx.fillStyle = 'rgba(255,250,240,0.85)';
      ctx.beginPath();
      ctx.ellipse(px, py - pr * 0.14, pr * 1.05, pr * 0.52, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  // Reserved for future drift/animation hooks; kept in the signature so
  // callers do not need to change when clouds start moving.
  void time;
  void plane;
}

// The windsock beside the home strip: an orange cone on a pole that
// streams downwind and droops when the air is calm. It is the oldest
// instrument on any airfield, and on a gusty final it tells the truth
// faster than any gauge — the sock's lift reads wind strength, its
// swing reads direction, its flutter reads the gusts.
export function drawWindsock(ctx, cam, sock, wind, time) {
  const base = billboard(ctx, cam, sock.x, sock.h, sock.z);
  if (!base) return;
  const poleH = Math.min(15 * base.s, 120);
  if (poleH < 4) return;
  const topX = base.x;
  const topY = base.y - poleH;
  // Pole with a little cross-brace shadow at its foot.
  ctx.strokeStyle = '#e8e2d4';
  ctx.lineWidth = Math.max(1.4, poleH * 0.035);
  ctx.beginPath();
  ctx.moveTo(base.x, base.y);
  ctx.lineTo(topX, topY);
  ctx.stroke();
  ctx.fillStyle = 'rgba(20,40,30,0.3)';
  ctx.beginPath();
  ctx.ellipse(base.x + poleH * 0.1, base.y, poleH * 0.16, poleH * 0.035, 0, 0, Math.PI * 2);
  ctx.fill();

  const windSpeed = Math.hypot(wind.x, wind.z);
  // Screen-space stream direction: project a point downwind of the pole
  // top and take the direction from the top to that point, so the sock
  // points the way the air actually moves across the pilot's view.
  const ahead = billboard(ctx, cam, sock.x + wind.x * 6, sock.h + 15, sock.z + wind.z * 6);
  let dirX = 1;
  let dirY = 0.25;
  if (ahead && windSpeed > 0.3) {
    const dx = ahead.x - topX;
    const dy = ahead.y - topY;
    const len = Math.hypot(dx, dy) || 1;
    dirX = dx / len;
    dirY = dy / len;
  }
  // Droop: calm air lets the cone hang; a fresh breeze holds it level.
  const lift = clamp(windSpeed / 14, 0, 1);
  dirY = dirY * lift + (1 - lift) * 0.85;
  const norm = Math.hypot(dirX, dirY) || 1;
  dirX /= norm;
  dirY /= norm;
  const sockLen = poleH * (0.55 + lift * 0.5);
  const flutter = Math.sin(time * (4 + windSpeed * 0.7)) * poleH * 0.03 * (0.4 + lift);
  const perpX = -dirY;
  const perpY = dirX;
  const mouthHalf = poleH * 0.085;
  const tailHalf = poleH * 0.028;
  const tailX = topX + dirX * sockLen + perpX * flutter;
  const tailY = topY + dirY * sockLen + perpY * flutter;
  // Three orange/white bands along the cone, widest at the mouth.
  const bands = ['#e8572e', '#fff7dd', '#e8572e'];
  for (let i = 0; i < 3; i++) {
    const t0 = i / 3;
    const t1 = (i + 1) / 3;
    const x0 = topX + (tailX - topX) * t0;
    const y0 = topY + (tailY - topY) * t0;
    const x1 = topX + (tailX - topX) * t1;
    const y1 = topY + (tailY - topY) * t1;
    const h0 = mouthHalf + (tailHalf - mouthHalf) * t0;
    const h1 = mouthHalf + (tailHalf - mouthHalf) * t1;
    ctx.fillStyle = bands[i];
    ctx.beginPath();
    ctx.moveTo(x0 + perpX * h0, y0 + perpY * h0);
    ctx.lineTo(x1 + perpX * h1, y1 + perpY * h1);
    ctx.lineTo(x1 - perpX * h1, y1 - perpY * h1);
    ctx.lineTo(x0 - perpX * h0, y0 - perpY * h0);
    ctx.closePath();
    ctx.fill();
  }
  // Mouth ring.
  ctx.strokeStyle = '#8a4a2b';
  ctx.lineWidth = Math.max(1, poleH * 0.02);
  ctx.beginPath();
  ctx.moveTo(topX + perpX * mouthHalf, topY + perpY * mouthHalf);
  ctx.lineTo(topX - perpX * mouthHalf, topY - perpY * mouthHalf);
  ctx.stroke();
}

// Runway edge lights: two rows of warm lamps down the strip that chase
// toward the threshold in sequence, so the strip reads as a lit road
// home even through rain. Each lamp is a glow disc plus a bright core;
// the chase phase runs with time, never with the plane, so it cannot be
// mistaken for a signal meant for one pilot.
export function drawRunwayEdgeLights(ctx, cam, runway, time) {
  const halfLen = runway.length / 2;
  const halfWid = runway.width / 2 + 7;
  const spacing = 70;
  const count = Math.floor(runway.length / spacing);
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i <= count; i++) {
      const z = runway.z - halfLen + i * spacing;
      const x = runway.x + side * halfWid;
      const p = billboard(ctx, cam, x, runway.height + 2, z);
      if (!p || p.dist > 3400) continue;
      const chase = 0.55 + 0.45 * Math.sin(time * 3.2 - i * 0.85);
      const glowR = clamp(7 * p.s, 1.6, 15);
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, glowR * 2.6);
      grad.addColorStop(0, `rgba(255, 214, 130, ${(0.75 * chase).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(255, 214, 130, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, glowR * 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffe9b0';
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(1.1, glowR * 0.42), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Threshold bar: a row of green lamps across the near end, the classic
  // "land from here" sign, steady while the edge lights chase.
  for (let i = -3; i <= 3; i++) {
    const x = runway.x + i * (runway.width / 7);
    const p = billboard(ctx, cam, x, runway.height + 2, runway.z - halfLen - 4);
    if (!p || p.dist > 3400) continue;
    const r = clamp(6 * p.s, 1.4, 12);
    ctx.fillStyle = 'rgba(55, 224, 139, 0.35)';
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#37e08b';
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(1.1, r * 0.45), 0, Math.PI * 2);
    ctx.fill();
  }
}

// Fishing boats working the lagoon: a hull, a mast, a wake that widens
// behind her. They sail slow straight legs between the islands and turn
// at the ends, so the sea below the ring run is never quite still. Pure
// scenery again — the courier's job is in the air — but a moving boat
// gives the eye a groundspeed reference money cannot buy.
export function createBoats() {
  return [
    { x: -420, z: 900, heading: 0.5, speed: 7, hue: '#b5522f', leg: 0 },
    { x: 520, z: 300, heading: -0.9, speed: 6, hue: '#2e6b8a', leg: 0 },
    { x: 240, z: 2050, heading: 2.6, speed: 5, hue: '#3e7d43', leg: 0 },
    { x: -760, z: 2500, heading: 1.2, speed: 6.5, hue: '#c96a3a', leg: 0 },
    { x: 900, z: 2400, heading: -2.2, speed: 5.5, hue: '#7d5a43', leg: 0 },
  ];
}

export function stepBoats(boats, dt) {
  for (const boat of boats) {
    boat.leg += dt;
    boat.x += Math.sin(boat.heading) * boat.speed * dt;
    boat.z += Math.cos(boat.heading) * boat.speed * dt;
    // Turn at the end of a leg, or when she strays too far from the
    // archipelago: a slow swing through the wind, not a teleport.
    const far = Math.hypot(boat.x, boat.z - 1400) > 2300;
    if (boat.leg > 95 || far) {
      boat.heading += Math.PI * 0.92;
      boat.leg = 0;
    }
  }
}

export function drawBoats(ctx, cam, boats, time) {
  for (const boat of boats) {
    const p = billboard(ctx, cam, boat.x, 0, boat.z);
    if (!p || p.dist > 3000) continue;
    const s = clamp(p.s, 0.02, 2.4);
    const hullW = 34 * s;
    if (hullW < 3) continue;
    const bob = Math.sin(time * 1.3 + boat.x * 0.01) * 1.6 * s;
    ctx.save();
    ctx.translate(p.x, p.y + bob);
    // Wake: a widening V of foam behind the stern, fading with distance
    // already handled by the projection scale.
    ctx.strokeStyle = 'rgba(240, 250, 252, 0.5)';
    ctx.lineWidth = Math.max(1, 2.2 * s);
    ctx.beginPath();
    ctx.moveTo(-hullW * 0.32, 2 * s);
    ctx.lineTo(-hullW * 1.5, 16 * s);
    ctx.moveTo(hullW * 0.32, 2 * s);
    ctx.lineTo(hullW * 1.5, 16 * s);
    ctx.stroke();
    // Hull: a simple curved sheer with a painted stripe.
    ctx.fillStyle = boat.hue;
    ctx.beginPath();
    ctx.moveTo(-hullW / 2, -4 * s);
    ctx.quadraticCurveTo(0, 7 * s, hullW / 2, -4 * s);
    ctx.lineTo(hullW * 0.38, -9 * s);
    ctx.lineTo(-hullW * 0.38, -9 * s);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 247, 221, 0.9)';
    ctx.fillRect(-hullW * 0.38, -9 * s, hullW * 0.76, 2.4 * s);
    // Mast and a cream sail, bellied by the same wind the pilot feels.
    const mastH = 40 * s;
    ctx.strokeStyle = '#5a4632';
    ctx.lineWidth = Math.max(1, 2 * s);
    ctx.beginPath();
    ctx.moveTo(0, -8 * s);
    ctx.lineTo(0, -8 * s - mastH);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 250, 238, 0.96)';
    ctx.beginPath();
    ctx.moveTo(1.5 * s, -10 * s - mastH);
    ctx.quadraticCurveTo(hullW * 0.52, -8 * s - mastH * 0.45, hullW * 0.34, -9 * s);
    ctx.lineTo(1.5 * s, -9 * s);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(232, 207, 154, 0.9)';
    ctx.beginPath();
    ctx.moveTo(-1.5 * s, -10 * s - mastH * 0.82);
    ctx.quadraticCurveTo(-hullW * 0.4, -8 * s - mastH * 0.4, -hullW * 0.3, -9 * s);
    ctx.lineTo(-1.5 * s, -9 * s);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

// The home harbour: a stone pier reaching into the lagoon beside the
// strip, lamp posts along it, crates stacked for the morning boat, and
// a breakwater of tumbled rocks. It gives the landing pilot a landmark
// on the downwind leg and the village a reason to exist.
export function drawHarbour(ctx, cam, time) {
  const pier = { x0: 300, z0: 2520, x1: 520, z1: 2380 };
  const a = billboard(ctx, cam, pier.x0, 4, pier.z0);
  const b = billboard(ctx, cam, pier.x1, 4, pier.z1);
  if (!a || !b || a.dist > 3400) return;
  const s = clamp(a.s, 0.02, 2.2);
  ctx.save();
  // Pier deck: a tapering quad from shore to pier head, drawn as a
  // thick line in screen space with a pale top edge.
  ctx.strokeStyle = '#8a7a63';
  ctx.lineWidth = Math.max(2, 13 * s);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.strokeStyle = '#c9b896';
  ctx.lineWidth = Math.max(1, 5 * s);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y - 3 * s);
  ctx.lineTo(b.x, b.y - 3 * s);
  ctx.stroke();
  // Piles under the deck, and their reflections shivering in the water.
  ctx.strokeStyle = 'rgba(90, 70, 50, 0.85)';
  ctx.lineWidth = Math.max(1, 2.4 * s);
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    const px = a.x + (b.x - a.x) * t;
    const py = a.y + (b.y - a.y) * t;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px, py + 12 * s);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(240, 250, 252, 0.28)';
    ctx.beginPath();
    const wobble = Math.sin(time * 2.2 + i * 1.7) * 2.4 * s;
    ctx.moveTo(px - 5 * s + wobble, py + 14 * s);
    ctx.lineTo(px + 5 * s + wobble, py + 14 * s);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(90, 70, 50, 0.85)';
  }
  // Lamp posts: warm dots that will still be burning when she lands.
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const px = a.x + (b.x - a.x) * t;
    const py = a.y + (b.y - a.y) * t;
    const lampH = 17 * s;
    ctx.strokeStyle = '#39424c';
    ctx.lineWidth = Math.max(1, 1.8 * s);
    ctx.beginPath();
    ctx.moveTo(px, py - 4 * s);
    ctx.lineTo(px, py - 4 * s - lampH);
    ctx.stroke();
    const glow = ctx.createRadialGradient(px, py - 4 * s - lampH, 0, px, py - 4 * s - lampH, 13 * s);
    glow.addColorStop(0, 'rgba(255, 214, 130, 0.85)');
    glow.addColorStop(1, 'rgba(255, 214, 130, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(px, py - 4 * s - lampH, 13 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe9b0';
    ctx.beginPath();
    ctx.arc(px, py - 4 * s - lampH, Math.max(1.2, 2.2 * s), 0, Math.PI * 2);
    ctx.fill();
  }
  // Crates and barrels waiting for the boat, stacked at the pier head.
  const crate = (cx, cy, size, tone) => {
    ctx.fillStyle = tone;
    ctx.fillRect(cx - size / 2, cy - size, size, size);
    ctx.strokeStyle = 'rgba(70, 50, 30, 0.7)';
    ctx.lineWidth = Math.max(0.8, s);
    ctx.strokeRect(cx - size / 2, cy - size, size, size);
    ctx.beginPath();
    ctx.moveTo(cx - size / 2, cy - size);
    ctx.lineTo(cx + size / 2, cy);
    ctx.moveTo(cx + size / 2, cy - size);
    ctx.lineTo(cx - size / 2, cy);
    ctx.stroke();
  };
  const cs = Math.max(3, 11 * s);
  crate(b.x - cs * 0.7, b.y - 4 * s, cs, '#b08954');
  crate(b.x + cs * 0.45, b.y - 4 * s, cs * 0.85, '#9c7a4a');
  crate(b.x - cs * 0.15, b.y - 4 * s - cs, cs * 0.8, '#c09a63');
  ctx.restore();
}
