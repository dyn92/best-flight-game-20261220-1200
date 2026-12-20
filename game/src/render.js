// Dawn Courier renderer.
//
// One canvas, one pinhole camera, zero image assets. Every frame is
// painted back-to-front: sky first, then the island mesh, ground
// markings, upright scenery sorted by distance, course rings,
// particles, the aeroplane (or the inside of its cockpit), weather,
// and a soft darkened edge to finish.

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

// ---------------------------------------------------------------------
// Small vector helpers, used to build camera and ring orientations.
// ---------------------------------------------------------------------

function crossProduct(left, right) {
  return {
    x: left.y * right.z - left.z * right.y,
    y: left.z * right.x - left.x * right.z,
    z: left.x * right.y - left.y * right.x,
  };
}

function dotProduct(left, right) {
  return left.x * right.x + left.y * right.y + left.z * right.z;
}

// ---------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------

// Assemble the viewpoint for a single frame. The smoothed heading and
// pitch stored on the state drive the view, so the world swings a
// fraction behind the aeroplane instead of jerking with each input.
// Chase view hovers behind and above; cockpit view sits a touch in
// front of where the pilot's eyes would be. Damage and a stall both
// add a random tremor.
export function makeCamera(state, w, h) {
  const craft = state.plane;
  const yaw = state.camHeading;
  const tilt = state.camPitch;

  // Forward follows yaw and tilt. Right is deliberately kept flat:
  // the aeroplane rolls into its turns, the horizon does not.
  const ahead = {
    x: Math.sin(yaw) * Math.cos(tilt),
    y: Math.sin(tilt),
    z: Math.cos(yaw) * Math.cos(tilt),
  };
  const sideways = { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
  const overhead = crossProduct(ahead, sideways);

  const externalView = state.camera === 'chase';
  const setback = externalView ? 46 : -5;
  const raisedBy = externalView ? 15 : 3.5;
  const tremor = craft.shake * 2.4
    + (craft.stalled && state.mode === 'play' ? 1.1 : 0);
  const eye = {
    x: craft.x - Math.sin(yaw) * setback + (Math.random() - 0.5) * tremor,
    y: craft.y + raisedBy + (Math.random() - 0.5) * tremor,
    z: craft.z - Math.cos(yaw) * setback,
  };
  const focalPx = h * 1.02;

  // Express a world point in camera axes: across, up, and in front.
  function intoViewSpace(worldX, worldY, worldZ) {
    const offset = {
      x: worldX - eye.x,
      y: worldY - eye.y,
      z: worldZ - eye.z,
    };
    return {
      cx: dotProduct(offset, sideways),
      cy: dotProduct(offset, overhead),
      cz: dotProduct(offset, ahead),
    };
  }

  // Flatten one view-space point onto the canvas. The scale value is
  // pixels per metre at that depth; scenery billboards size
  // themselves from it.
  function ontoCanvas(viewPoint) {
    return {
      x: w / 2 + (focalPx * viewPoint.cx) / viewPoint.cz,
      y: h / 2 - (focalPx * viewPoint.cy) / viewPoint.cz,
      z: viewPoint.cz,
      s: focalPx / viewPoint.cz,
    };
  }

  // Anything on or behind the near plane has no screen position.
  function projectPoint(worldX, worldY, worldZ) {
    const viewPoint = intoViewSpace(worldX, worldY, worldZ);
    if (viewPoint.cz < 3) return null;
    return ontoCanvas(viewPoint);
  }

  // Sutherland-Hodgman clipping against the near plane and the four
  // side planes of the frustum, each with some slack. Ground shapes
  // sliding underneath or alongside the camera get trimmed instead
  // of wrapping around the edges of the screen.
  function clipPolygon(worldCorners) {
    let outline = worldCorners.map(
      ([cornerX, cornerY, cornerZ]) => intoViewSpace(cornerX, cornerY, cornerZ),
    );
    const sideReach = (w * 0.78) / focalPx;
    const verticalReach = (h * 0.78) / focalPx;
    const boundaries = [
      (point) => point.cz - 7,
      (point) => sideReach * point.cz - point.cx,
      (point) => sideReach * point.cz + point.cx,
      (point) => verticalReach * point.cz - point.cy,
      (point) => verticalReach * point.cz + point.cy,
    ];

    for (const signedDistance of boundaries) {
      if (outline.length === 0) break;
      const survivors = [];
      outline.forEach((start, index) => {
        const finish = outline[(index + 1) % outline.length];
        const startDistance = signedDistance(start);
        const finishDistance = signedDistance(finish);
        if (startDistance >= 0) survivors.push(start);
        if ((startDistance >= 0) !== (finishDistance >= 0)) {
          const fraction = startDistance / (startDistance - finishDistance);
          survivors.push({
            cx: start.cx + (finish.cx - start.cx) * fraction,
            cy: start.cy + (finish.cy - start.cy) * fraction,
            cz: start.cz + (finish.cz - start.cz) * fraction,
          });
        }
      });
      outline = survivors;
    }

    if (outline.length < 3) return null;
    return outline.map(ontoCanvas);
  }

  return {
    pos: eye,
    heading: yaw,
    pitch: tilt,
    project: projectPoint,
    clipProject: clipPolygon,
    focal: focalPx,
  };
}

// ---------------------------------------------------------------------
// Shared canvas helpers
// ---------------------------------------------------------------------

// Join projected points into a closed outline, ready to fill or stroke.
function traceClosedShape(ctx, screenPoints) {
  ctx.beginPath();
  screenPoints.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.closePath();
}

// Clip a flat shape lying on the ground, fill it, and hand back the
// projected outline (null when nothing of it is visible).
function fillGroundShape(ctx, cam, worldCorners, paint) {
  const outline = cam.clipProject(worldCorners);
  if (!outline) return null;
  traceClosedShape(ctx, outline);
  ctx.fillStyle = paint;
  ctx.fill();
  return outline;
}

// A single glowing dot at a world position: runway lamps, strobes,
// glide-path lights. Radius scales with depth but stays readable.
function paintLamp(ctx, cam, worldX, worldY, worldZ, sizeScale, minRadius, maxRadius, paint) {
  const spot = cam.project(worldX, worldY, worldZ);
  if (!spot) return;
  ctx.beginPath();
  ctx.arc(spot.x, spot.y, clamp(sizeScale * spot.s, minRadius, maxRadius), 0, Math.PI * 2);
  ctx.fillStyle = paint;
  ctx.fill();
}

// ---------------------------------------------------------------------
// Sky
// ---------------------------------------------------------------------

// Early-morning backdrop: deep blue overhead warming to amber at the
// horizon, hazy sea underneath, the sun just clearing the east, and
// a scattering of stars that have not quite given up yet.
function paintSky(ctx, cam, w, h) {
  const horizonLine = h / 2 + Math.tan(cam.pitch) * cam.focal;

  const upperAir = ctx.createLinearGradient(0, 0, 0, Math.max(horizonLine, 1));
  upperAir.addColorStop(0, '#274e79');
  upperAir.addColorStop(0.45, '#5d93b8');
  upperAir.addColorStop(0.78, '#c9c9a8');
  upperAir.addColorStop(1, '#ffd9a0');
  ctx.fillStyle = upperAir;
  ctx.fillRect(0, 0, w, h);

  // Misty water filling everything below the horizon that the
  // terrain mesh does not cover.
  const lowerHaze = ctx.createLinearGradient(0, Math.max(0, horizonLine), 0, h);
  lowerHaze.addColorStop(0, '#8fb8ba');
  lowerHaze.addColorStop(0.35, '#3d8698');
  lowerHaze.addColorStop(1, '#1a7089');
  ctx.fillStyle = lowerHaze;
  ctx.fillRect(0, Math.max(0, horizonLine), w, h);

  // A narrow ribbon of pooled dawn light sitting on the horizon.
  if (horizonLine > 0 && horizonLine < h) {
    const ribbon = ctx.createLinearGradient(
      0, horizonLine - h * 0.05, 0, horizonLine + h * 0.03,
    );
    ribbon.addColorStop(0, 'rgba(255,205,150,0)');
    ribbon.addColorStop(0.65, 'rgba(255,205,150,0.35)');
    ribbon.addColorStop(1, 'rgba(255,205,150,0)');
    ctx.fillStyle = ribbon;
    ctx.fillRect(0, horizonLine - h * 0.05, w, h * 0.08);
  }

  // The sun rides low in the east. Its screen height is pinned to
  // the horizon rather than the camera tilt, and it only appears
  // while the nose points somewhere near it.
  const sunBearing = { x: 0.62, y: 0.16, z: 0.77 };
  const sunOffset = wrapAngle(Math.atan2(sunBearing.x, sunBearing.z) - cam.heading);
  if (Math.abs(sunOffset) < 1.2) {
    const sunScreenX = w / 2 + Math.tan(sunOffset) * cam.focal;
    const sunScreenY = horizonLine - sunBearing.y * cam.focal;
    const haloRadius = h * 0.42;
    const halo = ctx.createRadialGradient(
      sunScreenX, sunScreenY, 4, sunScreenX, sunScreenY, haloRadius,
    );
    halo.addColorStop(0, 'rgba(255,236,190,0.95)');
    halo.addColorStop(0.18, 'rgba(255,205,130,0.55)');
    halo.addColorStop(1, 'rgba(255,190,120,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(
      sunScreenX - haloRadius, sunScreenY - haloRadius,
      haloRadius * 2, haloRadius * 2,
    );
    ctx.beginPath();
    ctx.arc(sunScreenX, sunScreenY, h * 0.038, 0, Math.PI * 2);
    ctx.fillStyle = '#fff3cf';
    ctx.fill();
  }

  // Fading stars near the top of the frame, drifting slowly against
  // the heading for a hint of parallax.
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  for (let starIndex = 0; starIndex < 40; starIndex++) {
    const starX = ((starIndex * 173.3 + cam.heading * -160) % w + w) % w;
    const starY = (starIndex * 57.7) % (h * 0.22);
    ctx.fillRect(starX, starY, 1.6, 1.6);
  }
}

// ---------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------

// Mesh spacing and how far out the islands are drawn, in metres.
const MESH_STEP = 150;
const MESH_REACH = 2450;

// Ground heights are fixed, so sampled vertices are remembered
// between frames. Once the store grows past its cap it is emptied
// in one go; recomputing a height is cheap.
const sampledHeights = new Map();
function sampleHeight(worldX, worldZ) {
  const cacheKey = worldX + ',' + worldZ;
  let elevation = sampledHeights.get(cacheKey);
  if (elevation === undefined) {
    if (sampledHeights.size > 24000) sampledHeights.clear();
    elevation = heightAt(worldX, worldZ);
    sampledHeights.set(cacheKey, elevation);
  }
  return elevation;
}

// The archipelago as flat-shaded four-sided tiles, painted farthest
// first. Colour follows average height and steepness, with a small
// per-tile variation so broad flat ground does not look like one
// poured slab, and warm haze swallows the distant islands.
function paintIslandMesh(ctx, cam, craft) {
  const firstColumn = Math.floor((craft.x - MESH_REACH) / MESH_STEP);
  const lastColumn = Math.ceil((craft.x + MESH_REACH) / MESH_STEP);
  const firstRow = Math.floor((craft.z - MESH_REACH) / MESH_STEP);
  const lastRow = Math.ceil((craft.z + MESH_REACH) / MESH_STEP);

  // Corner vertices are shared between neighbouring tiles within a
  // frame, so each grid point is built once.
  const frameVertices = new Map();
  function gridVertex(column, row) {
    const vertexKey = column + ',' + row;
    let vertex = frameVertices.get(vertexKey);
    if (!vertex) {
      const worldX = column * MESH_STEP;
      const worldZ = row * MESH_STEP;
      vertex = { x: worldX, y: sampleHeight(worldX, worldZ), z: worldZ };
      frameVertices.set(vertexKey, vertex);
    }
    return vertex;
  }

  const tiles = [];
  for (let column = firstColumn; column < lastColumn; column++) {
    for (let row = firstRow; row < lastRow; row++) {
      const cornerA = gridVertex(column, row);
      const cornerB = gridVertex(column + 1, row);
      const cornerC = gridVertex(column + 1, row + 1);
      const cornerD = gridVertex(column, row + 1);
      const outline = cam.clipProject([
        [cornerA.x, cornerA.y, cornerA.z],
        [cornerB.x, cornerB.y, cornerB.z],
        [cornerC.x, cornerC.y, cornerC.z],
        [cornerD.x, cornerD.y, cornerD.z],
      ]);
      if (!outline) continue;
      const meanDepth = outline.reduce((total, point) => total + point.z, 0)
        / outline.length;
      if (meanDepth > MESH_REACH + 400) continue;
      tiles.push({ cornerA, cornerB, cornerC, cornerD, outline, meanDepth });
    }
  }

  tiles.sort((nearer, farther) => farther.meanDepth - nearer.meanDepth);
  for (const tile of tiles) {
    const averageHeight = (
      tile.cornerA.y + tile.cornerB.y + tile.cornerC.y + tile.cornerD.y
    ) / 4;
    const steepness = Math.max(
      Math.abs(tile.cornerA.y - tile.cornerC.y),
      Math.abs(tile.cornerB.y - tile.cornerD.y),
    ) / MESH_STEP;
    const variation = ((tile.cornerA.x * 31 + tile.cornerA.z * 17) % 10) / 10;

    traceClosedShape(ctx, tile.outline);
    ctx.fillStyle = terrainColour(averageHeight, steepness, variation);
    ctx.fill();

    // Amber distance haze, thickening towards the horizon.
    const hazeStrength = clamp((tile.meanDepth - 1450) / 1600, 0, 0.55);
    if (hazeStrength > 0.02) {
      ctx.fillStyle = `rgba(255,205,150,${hazeStrength})`;
      ctx.fill();
    }
  }
}

// ---------------------------------------------------------------------
// Home airstrip
// ---------------------------------------------------------------------

// The strip the courier calls home: gravel apron, dark asphalt,
// threshold markings, centreline dashes, edge lamps, a flashing
// approach strobe, lead-in lights reaching out over the water, and
// the four PAPI lamps whose white/red split tells the pilot whether
// the approach is high or low.
function paintHomeStrip(ctx, cam, craft, elapsed) {
  const strip = WORLD.runway;
  const halfWidth = strip.width / 2;
  const halfLength = strip.length / 2;
  const surfaceY = strip.height + 0.6;

  // Apron first, a shade lower than the asphalt so the two never
  // fight over the same pixels.
  fillGroundShape(ctx, cam, [
    [strip.x - halfWidth - 14, surfaceY - 0.4, strip.z - halfLength - 20],
    [strip.x + halfWidth + 14, surfaceY - 0.4, strip.z - halfLength - 20],
    [strip.x + halfWidth + 14, surfaceY - 0.4, strip.z + halfLength + 20],
    [strip.x - halfWidth - 14, surfaceY - 0.4, strip.z + halfLength + 20],
  ], '#c9b183');

  fillGroundShape(ctx, cam, [
    [strip.x - halfWidth, surfaceY, strip.z - halfLength],
    [strip.x + halfWidth, surfaceY, strip.z - halfLength],
    [strip.x + halfWidth, surfaceY, strip.z + halfLength],
    [strip.x - halfWidth, surfaceY, strip.z + halfLength],
  ], '#39424c');

  // Piano keys across the threshold, skipping the centre slot.
  for (let keySlot = -3; keySlot <= 3; keySlot++) {
    if (keySlot === 0) continue;
    const keyCentreX = strip.x + keySlot * 8;
    fillGroundShape(ctx, cam, [
      [keyCentreX - 2.4, surfaceY + 0.2, strip.z - halfLength + 8],
      [keyCentreX + 2.4, surfaceY + 0.2, strip.z - halfLength + 8],
      [keyCentreX + 2.4, surfaceY + 0.2, strip.z - halfLength + 52],
      [keyCentreX - 2.4, surfaceY + 0.2, strip.z - halfLength + 52],
    ], '#f4f1e6');
  }

  // Dashed centreline running the length of the strip.
  for (
    let dashZ = strip.z - halfLength + 80;
    dashZ < strip.z + halfLength - 40;
    dashZ += 64
  ) {
    fillGroundShape(ctx, cam, [
      [strip.x - 1.6, surfaceY + 0.2, dashZ],
      [strip.x + 1.6, surfaceY + 0.2, dashZ],
      [strip.x + 1.6, surfaceY + 0.2, dashZ + 34],
      [strip.x - 1.6, surfaceY + 0.2, dashZ + 34],
    ], '#f4f1e6');
  }

  // Amber lamps down both edges.
  for (let lampZ = strip.z - halfLength; lampZ <= strip.z + halfLength; lampZ += 56) {
    for (const edgeSign of [-1, 1]) {
      paintLamp(
        ctx, cam,
        strip.x + edgeSign * (halfWidth + 5), surfaceY + 1.5, lampZ,
        0.7, 1.4, 5, '#ffcf7d',
      );
    }
  }

  // Approach strobe, blinking just short of the threshold.
  if (Math.sin(elapsed * 6) > 0.4) {
    paintLamp(
      ctx, cam,
      strip.x, surfaceY + 3, strip.z - halfLength - 6,
      2.6, 2, 9, 'rgba(255,255,255,0.9)',
    );
  }

  // A line of lead-in lights stretching away from the threshold so
  // the strip can be lined up on long before it looks big.
  for (
    let leadZ = strip.z - halfLength - 640;
    leadZ < strip.z - halfLength - 30;
    leadZ += 76
  ) {
    paintLamp(
      ctx, cam,
      strip.x, Math.max(heightAt(strip.x, leadZ), 2) + 3, leadZ,
      0.9, 1.6, 6, '#fff3cf',
    );
  }

  // PAPI unit beside the touchdown zone. Each lamp turns white at a
  // slightly steeper viewing angle than its neighbour, so counting
  // white lamps reads directly as height above the glide path.
  const approachAngle = Math.atan2(
    craft.y - strip.height,
    Math.max(1, strip.z - halfLength - craft.z),
  );
  for (let lampIndex = 0; lampIndex < 4; lampIndex++) {
    paintLamp(
      ctx, cam,
      strip.x - halfWidth - 22 - lampIndex * 7, surfaceY + 2,
      strip.z - halfLength + 90,
      1.3, 1.6, 6,
      approachAngle > 0.045 + lampIndex * 0.012 ? '#ffffff' : '#ff5040',
    );
  }
}

// ---------------------------------------------------------------------
// Cargo drop zone
// ---------------------------------------------------------------------

// Concentric target rings draped over the village clearing, each
// following the ground, with a fluttering flag on every corner.
function paintDropZone(ctx, cam, elapsed) {
  const zone = WORLD.cargoTarget;
  const paintedBands = [
    [zone.radius, '#d64533'],
    [zone.radius * 0.72, '#f7efe0'],
    [zone.radius * 0.45, '#d64533'],
    [zone.radius * 0.2, '#ffd166'],
  ];

  for (const [bandRadius, bandPaint] of paintedBands) {
    const rimPoints = [];
    for (let segment = 0; segment < 36; segment++) {
      const around = (segment / 36) * Math.PI * 2;
      const rimX = zone.x + Math.cos(around) * bandRadius;
      const rimZ = zone.z + Math.sin(around) * bandRadius;
      rimPoints.push([rimX, heightAt(rimX, rimZ) + 1.2, rimZ]);
    }
    const outline = cam.clipProject(rimPoints) || [];
    if (outline.length) {
      traceClosedShape(ctx, outline);
      ctx.fillStyle = bandPaint;
      ctx.globalAlpha = 0.88;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  for (let flagIndex = 0; flagIndex < 4; flagIndex++) {
    const around = (flagIndex / 4) * Math.PI * 2 + 0.4;
    const poleX = zone.x + Math.cos(around) * zone.radius;
    const poleZ = zone.z + Math.sin(around) * zone.radius;
    const poleFoot = cam.project(poleX, heightAt(poleX, poleZ), poleZ);
    const poleTip = cam.project(poleX, heightAt(poleX, poleZ) + 34, poleZ);
    if (!poleFoot || !poleTip) continue;

    ctx.strokeStyle = '#5a4632';
    ctx.lineWidth = clamp(0.4 * poleTip.s, 1, 4);
    ctx.beginPath();
    ctx.moveTo(poleFoot.x, poleFoot.y);
    ctx.lineTo(poleTip.x, poleTip.y);
    ctx.stroke();

    const flutter = Math.sin(elapsed * 7 + flagIndex) * 1.2 * poleTip.s;
    ctx.beginPath();
    ctx.moveTo(poleTip.x, poleTip.y);
    ctx.lineTo(poleTip.x + 10 * poleTip.s, poleTip.y + 2.2 * poleTip.s + flutter);
    ctx.lineTo(poleTip.x, poleTip.y + 4.4 * poleTip.s);
    ctx.closePath();
    ctx.fillStyle = '#e4572e';
    ctx.fill();
  }
}

// ---------------------------------------------------------------------
// Course rings
// ---------------------------------------------------------------------

// One golden hoop, tilted according to its stored facing. The ring
// currently being chased breathes gently, shines harder, and drops
// a column of light to the ground; rings already flown through
// shrink back to a faint green outline.
function paintCourseRing(ctx, cam, hoop, isTarget, elapsed) {
  const facing = { x: hoop.nx, y: hoop.ny, z: hoop.nz };

  // Two axes lying in the plane of the hoop, built from whichever
  // world axis is safely non-parallel to its facing.
  const referenceAxis = Math.abs(facing.y) > 0.9
    ? { x: 1, y: 0, z: 0 }
    : { x: 0, y: 1, z: 0 };
  const rawAcross = crossProduct(referenceAxis, facing);
  const rawLength = Math.hypot(rawAcross.x, rawAcross.y, rawAcross.z) || 1;
  const acrossAxis = {
    x: rawAcross.x / rawLength,
    y: rawAcross.y / rawLength,
    z: rawAcross.z / rawLength,
  };
  const uprightAxis = crossProduct(facing, acrossAxis);

  const breathing = isTarget
    ? 1 + Math.sin(elapsed * 3.4 + hoop.pulse) * 0.045
    : 1;
  const rimScreenPoints = [];
  for (let segment = 0; segment <= 44; segment++) {
    const around = (segment / 44) * Math.PI * 2;
    const rimRadius = hoop.r * breathing;
    const cosAround = Math.cos(around);
    const sinAround = Math.sin(around);
    const rimPoint = cam.project(
      hoop.x + (acrossAxis.x * cosAround + uprightAxis.x * sinAround) * rimRadius,
      hoop.y + (acrossAxis.y * cosAround + uprightAxis.y * sinAround) * rimRadius,
      hoop.z + (acrossAxis.z * cosAround + uprightAxis.z * sinAround) * rimRadius,
    );
    // A hoop partly behind the camera is skipped whole rather than
    // drawn as a broken arc.
    if (!rimPoint) return;
    rimScreenPoints.push(rimPoint);
  }

  const hoopCentre = cam.project(hoop.x, hoop.y, hoop.z);
  if (!hoopCentre) return;
  const strokeBase = clamp(2.6 * hoopCentre.s, 2.5, 15);

  function strokeHoop(paint, thickness, opacity) {
    ctx.beginPath();
    rimScreenPoints.forEach((point, index) => {
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    });
    ctx.strokeStyle = paint;
    ctx.globalAlpha = opacity;
    ctx.lineWidth = thickness;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  if (hoop.done) {
    strokeHoop('#37e08b', strokeBase * 0.55, 0.5);
    return;
  }

  // Soft outer glow, golden body, bright core.
  strokeHoop('#ff9d2e', strokeBase * 2.1, isTarget ? 0.32 : 0.14);
  strokeHoop(isTarget ? '#ffd166' : '#d9a84e', strokeBase, isTarget ? 1 : 0.75);
  strokeHoop('#fff7dd', strokeBase * 0.36, 0.95);

  if (isTarget) {
    // Beacon column so the next hoop can be spotted from afar.
    const groundSpot = cam.project(hoop.x, heightAt(hoop.x, hoop.z), hoop.z);
    if (groundSpot) {
      const columnFade = ctx.createLinearGradient(0, hoopCentre.y, 0, groundSpot.y);
      columnFade.addColorStop(0, 'rgba(255,209,102,0.34)');
      columnFade.addColorStop(1, 'rgba(255,209,102,0)');
      ctx.fillStyle = columnFade;
      const columnWidth = clamp(7 * hoopCentre.s, 3, 26);
      ctx.fillRect(
        hoopCentre.x - columnWidth / 2, hoopCentre.y,
        columnWidth, groundSpot.y - hoopCentre.y,
      );
    }
  }
}

// ---------------------------------------------------------------------
// Edge shading
// ---------------------------------------------------------------------

// The warm darkening around the frame edges is a soft gradient, so
// it is rendered once per canvas size at half resolution and simply
// copied over every frame.
let cachedEdgeShade = null;
function edgeShadeImage(w, h) {
  if (cachedEdgeShade && cachedEdgeShade.w === w && cachedEdgeShade.h === h) {
    return cachedEdgeShade.canvas;
  }
  const shadeCanvas = document.createElement('canvas');
  shadeCanvas.width = Math.max(2, Math.round(w / 2));
  shadeCanvas.height = Math.max(2, Math.round(h / 2));
  const shadeCtx = shadeCanvas.getContext('2d');
  const falloff = shadeCtx.createRadialGradient(
    shadeCanvas.width / 2, shadeCanvas.height / 2, shadeCanvas.height * 0.42,
    shadeCanvas.width / 2, shadeCanvas.height / 2, shadeCanvas.height * 0.95,
  );
  falloff.addColorStop(0, 'rgba(20,16,8,0)');
  falloff.addColorStop(1, 'rgba(20,16,8,0.32)');
  shadeCtx.fillStyle = falloff;
  shadeCtx.fillRect(0, 0, shadeCanvas.width, shadeCanvas.height);
  cachedEdgeShade = { w, h, canvas: shadeCanvas };
  return shadeCanvas;
}

// ---------------------------------------------------------------------
// Frame assembly
// ---------------------------------------------------------------------

// Distance-sorted upright scenery: trees (only the closest 150 in
// range), houses, the lighthouse, balloons, drones, and any pickups
// still waiting to be collected. One shared sort means every
// overlap resolves the right way round.
function paintStandingScenery(ctx, cam, craft, mission, landscape, elapsed) {
  const drawQueue = [];

  const closestTrees = landscape.trees
    .map((tree) => ({
      tree,
      range: Math.hypot(tree.x - craft.x, tree.z - craft.z),
    }))
    .filter((candidate) => candidate.range < 1700)
    .sort((first, second) => first.range - second.range)
    .slice(0, 150);
  for (const { tree, range } of closestTrees) {
    drawQueue.push({
      range,
      paint: () => {
        const anchor = billboard(ctx, cam, tree.x, tree.h, tree.z);
        if (anchor) drawTree(ctx, anchor, tree);
      },
    });
  }

  for (const dwelling of landscape.houses) {
    const range = Math.hypot(dwelling.x - craft.x, dwelling.z - craft.z);
    if (range < 2600) {
      drawQueue.push({
        range,
        paint: () => {
          const anchor = billboard(ctx, cam, dwelling.x, dwelling.h, dwelling.z);
          if (anchor) drawHouse(ctx, anchor, dwelling);
        },
      });
    }
  }

  drawQueue.push({
    range: Math.hypot(
      landscape.lighthouse.x - craft.x,
      landscape.lighthouse.z - craft.z,
    ),
    paint: () => drawLighthouse(ctx, cam, landscape.lighthouse, elapsed),
  });

  for (const balloon of mission.balloons) {
    drawQueue.push({
      range: Math.hypot(balloon.x - craft.x, balloon.z - craft.z),
      paint: () => {
        const anchor = billboard(ctx, cam, balloon.x, balloon.y, balloon.z);
        if (anchor) drawBalloon(ctx, anchor, balloon, elapsed);
      },
    });
  }

  for (const drone of mission.drones) {
    drawQueue.push({
      range: Math.hypot(drone.x - craft.x, drone.z - craft.z),
      paint: () => {
        const anchor = billboard(ctx, cam, drone.x, drone.y, drone.z);
        if (anchor) drawDrone(ctx, anchor, elapsed, drone.phase);
      },
    });
  }

  for (const pickup of mission.pickups) {
    if (pickup.taken) continue;
    drawQueue.push({
      range: Math.hypot(pickup.x - craft.x, pickup.z - craft.z),
      paint: () => {
        const anchor = billboard(ctx, cam, pickup.x, pickup.y, pickup.z);
        if (anchor) drawPickup(ctx, anchor, pickup, elapsed);
      },
    });
  }

  drawQueue.sort((first, second) => second.range - first.range);
  for (const queued of drawQueue) queued.paint();
}

// Paint a complete frame and return its camera, so the HUD can mark
// world positions using exactly the transform the player just saw.
export function renderScene(ctx, state, w, h) {
  const craft = state.plane;
  const mission = state.sortie;
  const landscape = state.scatter;
  const elapsed = state.time;
  const cam = makeCamera(state, w, h);

  paintSky(ctx, cam, w, h);
  paintIslandMesh(ctx, cam, craft);
  paintDropZone(ctx, cam, elapsed);
  if (state.boats) drawBoats(ctx, cam, state.boats, elapsed);
  drawHarbour(ctx, cam, elapsed);
  paintHomeStrip(ctx, cam, craft, elapsed);

  // Chasing edge lights with the green threshold bar, and the
  // windsock streaming beside the touchdown zone.
  drawRunwayEdgeLights(ctx, cam, WORLD.runway, elapsed);
  drawWindsock(
    ctx, cam,
    { x: 105, z: 2400, h: heightAt(105, 2400) },
    mission.wind,
    elapsed,
  );

  // Where the crate would land if released this instant: an amber
  // cross and circle, turning green once the spot falls inside the
  // village target.
  if (mission.missionIndex === 1 && !mission.crateDropped && state.mode === 'play') {
    const landingSpot = predictDrop(craft);
    const landingGroundY = heightAt(landingSpot.x, landingSpot.z);
    const zone = WORLD.cargoTarget;
    const onTarget = Math.hypot(landingSpot.x - zone.x, landingSpot.z - zone.z)
      <= zone.radius;
    const markerPaint = onTarget ? '#37e08b' : '#ffd166';
    const armReach = 26;
    for (const [armSignX, armSignZ] of [[-1, -1], [1, 1], [-1, 1], [1, -1]]) {
      const armStart = cam.project(landingSpot.x, landingGroundY + 2, landingSpot.z);
      const armEnd = cam.project(
        landingSpot.x + armSignX * armReach,
        landingGroundY + 2,
        landingSpot.z + armSignZ * armReach,
      );
      if (!armStart || !armEnd) continue;
      ctx.strokeStyle = markerPaint;
      ctx.lineWidth = clamp(1.6 * armStart.s, 2, 6);
      ctx.beginPath();
      ctx.moveTo(armStart.x, armStart.y);
      ctx.lineTo(armEnd.x, armEnd.y);
      ctx.stroke();
    }
    const markerCentre = cam.project(landingSpot.x, landingGroundY + 2, landingSpot.z);
    if (markerCentre) {
      ctx.beginPath();
      ctx.arc(
        markerCentre.x, markerCentre.y,
        clamp(30 * markerCentre.s, 8, 60), 0, Math.PI * 2,
      );
      ctx.strokeStyle = markerPaint;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  // The aeroplane's shadow on the ground: the oldest altimeter
  // there is, fading away as height builds. Chase view only.
  const terrainBelowY = heightAt(craft.x, craft.z);
  const shadowSpot = cam.project(craft.x, terrainBelowY + 1, craft.z);
  if (shadowSpot && state.camera === 'chase') {
    const heightAboveGround = craft.y - terrainBelowY;
    ctx.save();
    ctx.globalAlpha = clamp(0.42 - heightAboveGround / 1400, 0.05, 0.42);
    ctx.beginPath();
    ctx.ellipse(
      shadowSpot.x, shadowSpot.y,
      clamp(10 * shadowSpot.s, 4, 90),
      clamp(3 * shadowSpot.s, 2, 26),
      0, 0, Math.PI * 2,
    );
    ctx.fillStyle = '#10222b';
    ctx.fill();
    ctx.restore();
  }

  paintStandingScenery(ctx, cam, craft, mission, landscape, elapsed);

  if (mission.crate) drawCrate(ctx, cam, mission.crate);
  if (state.birds) drawBirds(ctx, cam, state.birds);
  drawClouds(ctx, cam, landscape.clouds, elapsed, craft);

  // Course hoops after the scenery, farthest first, so the route
  // always stays readable.
  const hoopsByDistance = mission.rings
    .map((hoop, hoopIndex) => ({
      hoop,
      hoopIndex,
      range: Math.hypot(hoop.x - craft.x, hoop.z - craft.z),
    }))
    .sort((first, second) => second.range - first.range);
  for (const { hoop, hoopIndex } of hoopsByDistance) {
    paintCourseRing(
      ctx, cam, hoop,
      hoopIndex === mission.ringIndex && mission.missionIndex === 0,
      elapsed,
    );
  }

  // Exhaust puffs, celebration confetti, crash sparks.
  for (const mote of state.particles) {
    const moteSpot = cam.project(mote.x, mote.y, mote.z);
    if (!moteSpot) continue;
    ctx.save();
    ctx.globalAlpha = clamp(mote.life, 0, 1) * 0.85;
    ctx.beginPath();
    ctx.arc(
      moteSpot.x, moteSpot.y,
      clamp(mote.size * 2.4 * moteSpot.s, 1, 30),
      0, Math.PI * 2,
    );
    ctx.fillStyle = mote.colour;
    ctx.fill();
    ctx.restore();
  }

  // Chase view shows the aeroplane itself, drifting a little against
  // the camera as it banks and pitches; cockpit view shows the frame
  // around the pilot instead.
  if (state.camera === 'chase') {
    const gentleBob = Math.sin(elapsed * 2.1) * 3;
    const craftScreenX = w / 2 - craft.bank * w * 0.035;
    const craftScreenY = h * 0.56 - craft.pitch * h * 0.09 + gentleBob;
    drawAircraft(ctx, craft, craftScreenX, craftScreenY, h * 0.155, elapsed, state.stick);
  } else {
    drawCockpitFrame(ctx, craft, w, h);
  }

  // Storm front: a grey wash over everything, with rain slanting
  // through it.
  if (mission.storm) {
    ctx.fillStyle = 'rgba(52,66,80,0.18)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(210,228,238,0.4)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let dropIndex = 0; dropIndex < 110; dropIndex++) {
      const dropX = ((dropIndex * 137.5 + elapsed * 620) % (w + 80)) - 40;
      const dropY = ((dropIndex * 89.3 + elapsed * 980) % (h + 60)) - 30;
      ctx.moveTo(dropX, dropY);
      ctx.lineTo(dropX - 9, dropY + 26);
    }
    ctx.stroke();
  }

  // Warm edge shading to settle the picture.
  ctx.drawImage(edgeShadeImage(w, h), 0, 0, w, h);
  return cam;
}
