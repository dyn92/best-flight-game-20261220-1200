// render.js — the chase/cockpit camera and everything it sees: dawn sky,
// a projected terrain mesh (the same heightfield the physics uses), the
// runway, golden rings, villages, drones, balloons and pickups. Plain
// canvas 2D with a pinhole projection; no assets, no library.
//
// Drawing order is painter's algorithm throughout: sky, terrain far to
// near, ground markings, billboards far to near, rings, particles, the
// aircraft (or cockpit frame), weather, and finally a warm vignette.

import { WORLD, clamp, wrapAngle } from './config.js';
import { heightAt, terrainColour } from './world.js';
import { predictDrop } from './missions.js';
import { drawBirds } from './birds.js';
import { drawAircraft, drawCockpitFrame } from './aircraft.js';
import {
  billboard, drawBalloon, drawBoats, drawClouds, drawCrate, drawDrone,
  drawHarbour, drawHouse, drawLighthouse, drawPickup, drawRunwayEdgeLights,
  drawTree,
  drawWindsock,
} from './scenery.js';

// Build the camera for one frame. Heading/pitch come from the smoothed
// camera state (not the plane directly), so the view lags turns a
// little instead of snapping with every stick input. Chase view sits
// behind and above the plane; cockpit view sits just ahead of the
// pilot. Shake scales with damage/stall for feedback.
export function makeCamera(state, w, h) {
  const plane = state.plane;
  const heading = state.camHeading;
  const pitch = state.camPitch;
  // Orthonormal camera basis: forward from heading/pitch, right kept
  // level (no roll in the camera itself — the plane banks, the world
  // stays upright), up as their cross product.
  const fwd = {
    x: Math.sin(heading) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: Math.cos(heading) * Math.cos(pitch),
  };
  const right = { x: Math.cos(heading), y: 0, z: -Math.sin(heading) };
  const up = {
    x: fwd.y * right.z - fwd.z * right.y,
    y: fwd.z * right.x - fwd.x * right.z,
    z: fwd.x * right.y - fwd.y * right.x,
  };
  const chase = state.camera === 'chase';
  const back = chase ? 46 : -5;
  const lift = chase ? 15 : 3.5;
  const shake = plane.shake * 2.4 + (plane.stalled && state.mode === 'play' ? 1.1 : 0);
  const pos = {
    x: plane.x - Math.sin(heading) * back + (Math.random() - 0.5) * shake,
    y: plane.y + lift + (Math.random() - 0.5) * shake,
    z: plane.z - Math.cos(heading) * back,
  };
  const focal = h * 1.02;
  // World point -> camera space (cx right, cy up, cz ahead).
  function toCam(x, y, z) {
    const dx = x - pos.x;
    const dy = y - pos.y;
    const dz = z - pos.z;
    return {
      cx: dx * right.x + dy * right.y + dz * right.z,
      cy: dx * up.x + dy * up.y + dz * up.z,
      cz: dx * fwd.x + dy * fwd.y + dz * fwd.z,
    };
  }
  // Pinhole projection. `s` is pixels-per-metre at that depth, which is
  // what every billboard in scenery.js sizes itself with. Points at or
  // behind the near plane return null.
  function project(x, y, z) {
    const c = toCam(x, y, z);
    if (c.cz < 3) return null;
    return { x: w / 2 + (focal * c.cx) / c.cz, y: h / 2 - (focal * c.cy) / c.cz, z: c.cz, s: focal / c.cz };
  }
  // Sutherland–Hodgman clip of a world polygon against the camera frustum
  // (near plane plus four side planes, with margin), so ground polygons
  // that pass under or beside the camera never wrap across the screen.
  function clipProject(points) {
    let poly = points.map(([x, y, z]) => toCam(x, y, z));
    const kx = (w * 0.78) / focal;
    const ky = (h * 0.78) / focal;
    const planes = [
      (c) => c.cz - 7,
      (c) => kx * c.cz - c.cx,
      (c) => kx * c.cz + c.cx,
      (c) => ky * c.cz - c.cy,
      (c) => ky * c.cz + c.cy,
    ];
    for (const plane of planes) {
      if (poly.length === 0) break;
      const clipped = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const da = plane(a);
        const db = plane(b);
        if (da >= 0) clipped.push(a);
        if ((da >= 0) !== (db >= 0)) {
          const t = da / (da - db);
          clipped.push({
            cx: a.cx + (b.cx - a.cx) * t,
            cy: a.cy + (b.cy - a.cy) * t,
            cz: a.cz + (b.cz - a.cz) * t,
          });
        }
      }
      poly = clipped;
    }
    if (poly.length < 3) return null;
    return poly.map((c) => ({
      x: w / 2 + (focal * c.cx) / c.cz,
      y: h / 2 - (focal * c.cy) / c.cz,
      z: c.cz,
      s: focal / c.cz,
    }));
  }
  return { pos, heading, pitch, project, clipProject, focal };
}

// Trace a closed path through projected points (caller fills/strokes).
function pathOf(ctx, pts) {
  ctx.beginPath();
  pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
}

// Dawn sky: vertical gradient to a warm horizon, sea haze below it, the
// low eastern sun with its glow, and a few stars still fading up top.
function drawSky(ctx, cam, w, h, time) {
  const horizonY = h / 2 + Math.tan(cam.pitch) * cam.focal;
  const sky = ctx.createLinearGradient(0, 0, 0, Math.max(horizonY, 1));
  sky.addColorStop(0, '#274e79');
  sky.addColorStop(0.45, '#5d93b8');
  sky.addColorStop(0.78, '#c9c9a8');
  sky.addColorStop(1, '#ffd9a0');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  // Sea haze below the horizon line, under the terrain mesh.
  const seaHaze = ctx.createLinearGradient(0, Math.max(0, horizonY), 0, h);
  seaHaze.addColorStop(0, '#8fb8ba');
  seaHaze.addColorStop(0.35, '#3d8698');
  seaHaze.addColorStop(1, '#1a7089');
  ctx.fillStyle = seaHaze;
  ctx.fillRect(0, Math.max(0, horizonY), w, h);
  // A thin warm band right on the horizon, where dawn light pools.
  if (horizonY > 0 && horizonY < h) {
    const band = ctx.createLinearGradient(0, horizonY - h * 0.05, 0, horizonY + h * 0.03);
    band.addColorStop(0, 'rgba(255,205,150,0)');
    band.addColorStop(0.65, 'rgba(255,205,150,0.35)');
    band.addColorStop(1, 'rgba(255,205,150,0)');
    ctx.fillStyle = band;
    ctx.fillRect(0, horizonY - h * 0.05, w, h * 0.08);
  }

  // Sun low in the east, with a warm glow. Drawn only when roughly in
  // front of the camera; position follows heading, not pitch, so it
  // stays glued to the horizon line.
  const sunDir = { x: 0.62, y: 0.16, z: 0.77 };
  const rel = wrapAngle(Math.atan2(sunDir.x, sunDir.z) - cam.heading);
  if (Math.abs(rel) < 1.2) {
    const sx = w / 2 + Math.tan(rel) * cam.focal;
    const sy = horizonY - sunDir.y * cam.focal;
    const glow = ctx.createRadialGradient(sx, sy, 4, sx, sy, h * 0.42);
    glow.addColorStop(0, 'rgba(255,236,190,0.95)');
    glow.addColorStop(0.18, 'rgba(255,205,130,0.55)');
    glow.addColorStop(1, 'rgba(255,190,120,0)');
    ctx.fillStyle = glow;
    const gr = h * 0.42;
    ctx.fillRect(sx - gr, sy - gr, gr * 2, gr * 2);
    ctx.beginPath();
    ctx.arc(sx, sy, h * 0.038, 0, Math.PI * 2);
    ctx.fillStyle = '#fff3cf';
    ctx.fill();
  }
  // A few fading stars up top, parallaxed slightly by heading.
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  for (let i = 0; i < 40; i++) {
    const x = ((i * 173.3 + cam.heading * -160) % w + w) % w;
    const y = (i * 57.7) % (h * 0.22);
    ctx.fillRect(x, y, 1.6, 1.6);
  }
  void time;
}

// Terrain mesh resolution and draw range, in metres.
const CELL = 150;
const RANGE = 2450;

// Terrain heights never change: cache grid vertices across frames.
// The cache is flushed wholesale past a size cap rather than evicting
// entries one by one — heights are cheap to recompute.
const heightCache = new Map();
function cachedHeight(x, z) {
  const key = x + ',' + z;
  let y = heightCache.get(key);
  if (y === undefined) {
    if (heightCache.size > 24000) heightCache.clear();
    y = heightAt(x, z);
    heightCache.set(key, y);
  }
  return y;
}

// The island heightfield as flat-shaded quads, far to near. Colour comes
// from mean height and slope (world.js), with a per-cell jitter so big
// flat areas do not read as one solid slab; distance fog melts the far
// islands into the dawn haze.
function drawTerrain(ctx, cam, plane) {
  const ix0 = Math.floor((plane.x - RANGE) / CELL);
  const ix1 = Math.ceil((plane.x + RANGE) / CELL);
  const iz0 = Math.floor((plane.z - RANGE) / CELL);
  const iz1 = Math.ceil((plane.z + RANGE) / CELL);
  const verts = new Map();
  const vertex = (ix, iz) => {
    const key = ix + ',' + iz;
    let v = verts.get(key);
    if (!v) {
      const x = ix * CELL;
      const z = iz * CELL;
      const y = cachedHeight(x, z);
      v = { x, y, z, p: cam.project(x, y, z) };
      verts.set(key, v);
    }
    return v;
  };
  const quads = [];
  for (let ix = ix0; ix < ix1; ix++) {
    for (let iz = iz0; iz < iz1; iz++) {
      const a = vertex(ix, iz);
      const b = vertex(ix + 1, iz);
      const c = vertex(ix + 1, iz + 1);
      const d = vertex(ix, iz + 1);
      const pts = cam.clipProject([
        [a.x, a.y, a.z], [b.x, b.y, b.z], [c.x, c.y, c.z], [d.x, d.y, d.z],
      ]);
      if (!pts) continue;
      const depth = pts.reduce((sum, p) => sum + p.z, 0) / pts.length;
      if (depth > RANGE + 400) continue;
      quads.push({ a, b, c, d, pts, depth });
    }
  }
  quads.sort((p, q) => q.depth - p.depth);
  for (const q of quads) {
    const hAvg = (q.a.y + q.b.y + q.c.y + q.d.y) / 4;
    const slope = Math.max(
      Math.abs(q.a.y - q.c.y), Math.abs(q.b.y - q.d.y),
    ) / CELL;
    const jitter = ((q.a.x * 31 + q.a.z * 17) % 10) / 10;
    pathOf(ctx, q.pts);
    ctx.fillStyle = terrainColour(hAvg, slope, jitter);
    ctx.fill();
    // Dawn haze with distance, so far islands melt into the horizon.
    const fog = clamp((q.depth - 1450) / 1600, 0, 0.55);
    if (fog > 0.02) {
      ctx.fillStyle = `rgba(255,205,150,${fog})`;
      ctx.fill();
    }
  }
}

// Fill one clipped ground polygon; returns its projected points (or
// null when fully off-screen) for callers that want them.
function groundQuad(ctx, cam, corners, fill) {
  const pts = cam.clipProject(corners);
  if (!pts) return null;
  pathOf(ctx, pts);
  ctx.fillStyle = fill;
  ctx.fill();
  return pts;
}

// The home strip: gravel apron, asphalt, threshold keys, centreline
// dashes, edge lights, approach strobe and centreline lights, and the
// PAPI glide-slope lights (white = high, red = low) beside the
// threshold — everything a dawn arrival needs to line up on.
function drawRunway(ctx, cam, plane, time) {
  const rw = WORLD.runway;
  const hw = rw.width / 2;
  const hl = rw.length / 2;
  const y = rw.height + 0.6;
  // Gravel apron, slightly below the asphalt to avoid z-fighting.
  groundQuad(ctx, cam, [
    [rw.x - hw - 14, y - 0.4, rw.z - hl - 20], [rw.x + hw + 14, y - 0.4, rw.z - hl - 20],
    [rw.x + hw + 14, y - 0.4, rw.z + hl + 20], [rw.x - hw - 14, y - 0.4, rw.z + hl + 20],
  ], '#c9b183');
  // Asphalt.
  groundQuad(ctx, cam, [
    [rw.x - hw, y, rw.z - hl], [rw.x + hw, y, rw.z - hl],
    [rw.x + hw, y, rw.z + hl], [rw.x - hw, y, rw.z + hl],
  ], '#39424c');
  // Threshold piano keys and centreline dashes.
  for (let i = -3; i <= 3; i++) {
    if (i === 0) continue;
    const x = rw.x + i * 8;
    groundQuad(ctx, cam, [
      [x - 2.4, y + 0.2, rw.z - hl + 8], [x + 2.4, y + 0.2, rw.z - hl + 8],
      [x + 2.4, y + 0.2, rw.z - hl + 52], [x - 2.4, y + 0.2, rw.z - hl + 52],
    ], '#f4f1e6');
  }
  for (let z = rw.z - hl + 80; z < rw.z + hl - 40; z += 64) {
    groundQuad(ctx, cam, [
      [rw.x - 1.6, y + 0.2, z], [rw.x + 1.6, y + 0.2, z],
      [rw.x + 1.6, y + 0.2, z + 34], [rw.x - 1.6, y + 0.2, z + 34],
    ], '#f4f1e6');
  }
  // Edge lights and a pair of approach strobes.
  for (let z = rw.z - hl; z <= rw.z + hl; z += 56) {
    for (const side of [-1, 1]) {
      const p = cam.project(rw.x + side * (hw + 5), y + 1.5, z);
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(0.7 * p.s, 1.4, 5), 0, Math.PI * 2);
      ctx.fillStyle = '#ffcf7d';
      ctx.fill();
    }
  }
  const strobe = Math.sin(time * 6) > 0.4;
  if (strobe) {
    const p = cam.project(rw.x, y + 3, rw.z - hl - 6);
    if (p) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(2.6 * p.s, 2, 9), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fill();
    }
  }
  // Approach centreline lights running out from the threshold, so the
  // pilot can line up long before the strip itself is big.
  for (let z = rw.z - hl - 640; z < rw.z - hl - 30; z += 76) {
    const p = cam.project(rw.x, Math.max(heightAt(rw.x, z), 2) + 3, z);
    if (!p) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, clamp(0.9 * p.s, 1.6, 6), 0, Math.PI * 2);
    ctx.fillStyle = '#fff3cf';
    ctx.fill();
  }
  // PAPI glide lights beside the threshold: white = high, red = low.
  // Each lamp flips at a slightly steeper angle, so the count of white
  // lamps reads as height above the glide path.
  const glide = Math.atan2(plane.y - rw.height, Math.max(1, rw.z - hl - plane.z));
  for (let i = 0; i < 4; i++) {
    const p = cam.project(rw.x - hw - 22 - i * 7, y + 2, rw.z - hl + 90);
    if (!p) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, clamp(1.3 * p.s, 1.6, 6), 0, Math.PI * 2);
    ctx.fillStyle = glide > 0.045 + i * 0.012 ? '#ffffff' : '#ff5040';
    ctx.fill();
  }
}

// The cargo drop target: concentric rings draped over the terrain in
// the village clearing, with fluttering corner flags.
function drawCargoTarget(ctx, cam, time) {
  const ct = WORLD.cargoTarget;
  const rings = [
    [ct.radius, '#d64533'], [ct.radius * 0.72, '#f7efe0'],
    [ct.radius * 0.45, '#d64533'], [ct.radius * 0.2, '#ffd166'],
  ];
  for (const [r, colour] of rings) {
    const corners = [];
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const x = ct.x + Math.cos(a) * r;
      const z = ct.z + Math.sin(a) * r;
      corners.push([x, heightAt(x, z) + 1.2, z]);
    }
    const pts = cam.clipProject(corners) || [];
    if (pts.length) {
      pathOf(ctx, pts);
      ctx.fillStyle = colour;
      ctx.globalAlpha = 0.88;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  // Corner flags fluttering over the clearing.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    const x = ct.x + Math.cos(a) * ct.radius;
    const z = ct.z + Math.sin(a) * ct.radius;
    const base = cam.project(x, heightAt(x, z), z);
    const top = cam.project(x, heightAt(x, z) + 34, z);
    if (!base || !top) continue;
    ctx.strokeStyle = '#5a4632';
    ctx.lineWidth = clamp(0.4 * top.s, 1, 4);
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();
    const wave = Math.sin(time * 7 + i) * 1.2 * top.s;
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(top.x + 10 * top.s, top.y + 2.2 * top.s + wave);
    ctx.lineTo(top.x, top.y + 4.4 * top.s);
    ctx.closePath();
    ctx.fillStyle = '#e4572e';
    ctx.fill();
  }
}

// One golden course ring, oriented by its stored normal. The next ring
// pulses, glows brighter and throws a light pillar to the ground so it
// reads from far away; cleared rings fade to a thin green hoop.
function drawRing(ctx, cam, ring, isNext, time) {
  const n = { x: ring.nx, y: ring.ny, z: ring.nz };
  // Build an in-plane basis (u, v) perpendicular to the ring normal,
  // picking a helper axis that is never parallel to it.
  const helper = Math.abs(n.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  let u = {
    x: helper.y * n.z - helper.z * n.y,
    y: helper.z * n.x - helper.x * n.z,
    z: helper.x * n.y - helper.y * n.x,
  };
  const ul = Math.hypot(u.x, u.y, u.z) || 1;
  u = { x: u.x / ul, y: u.y / ul, z: u.z / ul };
  const v = {
    x: n.y * u.z - n.z * u.y,
    y: n.z * u.x - n.x * u.z,
    z: n.x * u.y - n.y * u.x,
  };
  const pulse = isNext ? 1 + Math.sin(time * 3.4 + ring.pulse) * 0.045 : 1;
  const pts = [];
  for (let i = 0; i <= 44; i++) {
    const a = (i / 44) * Math.PI * 2;
    const r = ring.r * pulse;
    const p = cam.project(
      ring.x + (u.x * Math.cos(a) + v.x * Math.sin(a)) * r,
      ring.y + (u.y * Math.cos(a) + v.y * Math.sin(a)) * r,
      ring.z + (u.z * Math.cos(a) + v.z * Math.sin(a)) * r,
    );
    if (!p) return;
    pts.push(p);
  }
  const centre = cam.project(ring.x, ring.y, ring.z);
  if (!centre) return;
  const width = clamp(2.6 * centre.s, 2.5, 15);
  const trace = (stroke, w, alpha) => {
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = stroke;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = w;
    ctx.stroke();
    ctx.globalAlpha = 1;
  };
  if (ring.done) {
    trace('#37e08b', width * 0.55, 0.5);
    return;
  }
  // Layered strokes: wide soft halo, gold body, bright core.
  trace('#ff9d2e', width * 2.1, isNext ? 0.32 : 0.14);
  trace(isNext ? '#ffd166' : '#d9a84e', width, isNext ? 1 : 0.75);
  trace('#fff7dd', width * 0.36, 0.95);
  if (isNext) {
    // A light pillar so the next ring reads from far away.
    const ground = cam.project(ring.x, heightAt(ring.x, ring.z), ring.z);
    if (ground) {
      const grad = ctx.createLinearGradient(0, centre.y, 0, ground.y);
      grad.addColorStop(0, 'rgba(255,209,102,0.34)');
      grad.addColorStop(1, 'rgba(255,209,102,0)');
      ctx.fillStyle = grad;
      const wdt = clamp(7 * centre.s, 3, 26);
      ctx.fillRect(centre.x - wdt / 2, centre.y, wdt, ground.y - centre.y);
    }
  }
}

// Warm vignette, pre-rendered once per canvas size at half resolution
// (it is a soft gradient — nobody can tell) and blitted each frame.
let vignetteCache = null;
function vignetteCanvas(w, h) {
  if (vignetteCache && vignetteCache.w === w && vignetteCache.h === h) {
    return vignetteCache.canvas;
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(w / 2));
  canvas.height = Math.max(2, Math.round(h / 2));
  const c = canvas.getContext('2d');
  const grad = c.createRadialGradient(
    canvas.width / 2, canvas.height / 2, canvas.height * 0.42,
    canvas.width / 2, canvas.height / 2, canvas.height * 0.95,
  );
  grad.addColorStop(0, 'rgba(20,16,8,0)');
  grad.addColorStop(1, 'rgba(20,16,8,0.32)');
  c.fillStyle = grad;
  c.fillRect(0, 0, canvas.width, canvas.height);
  vignetteCache = { w, h, canvas };
  return canvas;
}

// Draw one full frame and return the camera, so HUD/marker code can
// project world points with the exact same transform.
export function renderScene(ctx, state, w, h) {
  const { plane, sortie, scatter, time } = state;
  const cam = makeCamera(state, w, h);
  drawSky(ctx, cam, w, h, time);
  drawTerrain(ctx, cam, plane);
  drawCargoTarget(ctx, cam, time);
  if (state.boats) drawBoats(ctx, cam, state.boats, time);
  drawHarbour(ctx, cam, time);
  drawRunway(ctx, cam, plane, time);
  // Lit strip furniture: chasing edge lights, green threshold bar, and
  // the windsock streaming beside the touchdown zone.
  drawRunwayEdgeLights(ctx, cam, WORLD.runway, time);
  drawWindsock(
    ctx, cam,
    { x: 105, z: 2400, h: heightAt(105, 2400) },
    sortie.wind,
    time,
  );

  // Drop predictor: an amber X where the crate would land if released now,
  // green when that spot is inside the village target.
  if (sortie.missionIndex === 1 && !sortie.crateDropped && state.mode === 'play') {
    const spot = predictDrop(plane);
    const gy = heightAt(spot.x, spot.z);
    const ct = WORLD.cargoTarget;
    const inside = Math.hypot(spot.x - ct.x, spot.z - ct.z) <= ct.radius;
    const colour = inside ? '#37e08b' : '#ffd166';
    const arm = 26;
    for (const [dx, dz] of [[-1, -1], [1, 1], [-1, 1], [1, -1]]) {
      const a = cam.project(spot.x, gy + 2, spot.z);
      const b = cam.project(spot.x + dx * arm, gy + 2, spot.z + dz * arm);
      if (!a || !b) continue;
      ctx.strokeStyle = colour;
      ctx.lineWidth = clamp(1.6 * a.s, 2, 6);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    const centre = cam.project(spot.x, gy + 2, spot.z);
    if (centre) {
      ctx.beginPath();
      ctx.arc(centre.x, centre.y, clamp(30 * centre.s, 8, 60), 0, Math.PI * 2);
      ctx.strokeStyle = colour;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  // Ground shadow: the pilot's oldest altimeter. Fades with altitude.
  const groundY = heightAt(plane.x, plane.z);
  const shadow = cam.project(plane.x, groundY + 1, plane.z);
  if (shadow && state.camera === 'chase') {
    const alt = plane.y - groundY;
    ctx.save();
    ctx.globalAlpha = clamp(0.42 - alt / 1400, 0.05, 0.42);
    ctx.beginPath();
    ctx.ellipse(shadow.x, shadow.y, clamp(10 * shadow.s, 4, 90), clamp(3 * shadow.s, 2, 26), 0, 0, Math.PI * 2);
    ctx.fillStyle = '#10222b';
    ctx.fill();
    ctx.restore();
  }

  // Everything standing on or floating over the islands, far to near.
  // Trees are capped to the nearest 150 in range; houses, the
  // lighthouse, balloons, drones and live pickups join the same sort
  // so overlaps always resolve correctly.
  const items = [];
  const nearTrees = scatter.trees
    .map((tree) => ({ tree, dist: Math.hypot(tree.x - plane.x, tree.z - plane.z) }))
    .filter((entry) => entry.dist < 1700)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 150);
  for (const { tree, dist } of nearTrees) {
    items.push({ dist, draw: () => {
      const p = billboard(ctx, cam, tree.x, tree.h, tree.z);
      if (p) drawTree(ctx, p, tree);
    } });
  }
  for (const house of scatter.houses) {
    const dist = Math.hypot(house.x - plane.x, house.z - plane.z);
    if (dist < 2600) items.push({ dist, draw: () => {
      const p = billboard(ctx, cam, house.x, house.h, house.z);
      if (p) drawHouse(ctx, p, house);
    } });
  }
  items.push({ dist: Math.hypot(scatter.lighthouse.x - plane.x, scatter.lighthouse.z - plane.z),
    draw: () => drawLighthouse(ctx, cam, scatter.lighthouse, time) });
  for (const balloon of sortie.balloons) {
    items.push({ dist: Math.hypot(balloon.x - plane.x, balloon.z - plane.z), draw: () => {
      const p = billboard(ctx, cam, balloon.x, balloon.y, balloon.z);
      if (p) drawBalloon(ctx, p, balloon, time);
    } });
  }
  for (const drone of sortie.drones) {
    items.push({ dist: Math.hypot(drone.x - plane.x, drone.z - plane.z), draw: () => {
      const p = billboard(ctx, cam, drone.x, drone.y, drone.z);
      if (p) drawDrone(ctx, p, time, drone.phase);
    } });
  }
  for (const pickup of sortie.pickups) {
    if (pickup.taken) continue;
    items.push({ dist: Math.hypot(pickup.x - plane.x, pickup.z - plane.z), draw: () => {
      const p = billboard(ctx, cam, pickup.x, pickup.y, pickup.z);
      if (p) drawPickup(ctx, p, pickup, time);
    } });
  }
  items.sort((a, b) => b.dist - a.dist);
  for (const item of items) item.draw();

  if (sortie.crate) drawCrate(ctx, cam, sortie.crate);
  if (state.birds) drawBirds(ctx, cam, state.birds);
  drawClouds(ctx, cam, scatter.clouds, time, plane);

  // Rings last among world objects so the course always reads.
  const ringOrder = sortie.rings
    .map((ring, i) => ({ ring, i, dist: Math.hypot(ring.x - plane.x, ring.z - plane.z) }))
    .sort((a, b) => b.dist - a.dist);
  for (const { ring, i } of ringOrder) {
    drawRing(ctx, cam, ring, i === sortie.ringIndex && sortie.missionIndex === 0, time);
  }

  // Particles: exhaust puffs, ring confetti, crash sparks.
  for (const particle of state.particles) {
    const p = cam.project(particle.x, particle.y, particle.z);
    if (!p) continue;
    ctx.save();
    ctx.globalAlpha = clamp(particle.life, 0, 1) * 0.85;
    ctx.beginPath();
    ctx.arc(p.x, p.y, clamp(particle.size * 2.4 * p.s, 1, 30), 0, Math.PI * 2);
    ctx.fillStyle = particle.colour;
    ctx.fill();
    ctx.restore();
  }

  // The aircraft itself in chase view (offset by bank/pitch so it
  // swims a little against the camera), or the cockpit frame.
  if (state.camera === 'chase') {
    const bob = Math.sin(time * 2.1) * 3;
    const px = w / 2 - plane.bank * w * 0.035;
    const py = h * 0.56 - plane.pitch * h * 0.09 + bob;
    drawAircraft(ctx, plane, px, py, h * 0.155, time, state.stick);
  } else {
    drawCockpitFrame(ctx, plane, w, h);
  }

  // Storm front: slanting rain and a grey wash over the whole scene.
  if (sortie.storm) {
    ctx.fillStyle = 'rgba(52,66,80,0.18)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(210,228,238,0.4)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let i = 0; i < 110; i++) {
      const rx = ((i * 137.5 + time * 620) % (w + 80)) - 40;
      const ry = ((i * 89.3 + time * 980) % (h + 60)) - 30;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 9, ry + 26);
    }
    ctx.stroke();
  }

  // Warm vignette to seat the scene, pre-rendered once per size.
  ctx.drawImage(vignetteCanvas(w, h), 0, 0, w, h);
  return cam;
}
