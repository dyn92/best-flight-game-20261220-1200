// Dawn Courier — everything painted over the 3D scene.
//
// This module is read-only with respect to the game: it looks at the
// current snapshot and paints. Nothing here advances the simulation.
//
// What lives in the file, roughly in paint order for a live flight:
//   1. a row of numeric readouts and the score / job cards up top,
//   2. a brass-rimmed dial cluster along the bottom edge, with three
//      slim level bars standing next to it,
//   3. small side instruments — wind rose, climb tape, chart, range
//      card, sky-and-fuel notes — tucked into the corners,
//   4. transient material: dispatcher note, feat banner, flashing
//      alerts, and the message the main loop asks us to flash,
//   5. the full-screen cards: title, pause, help, and the debrief.
//
// The public surface is deliberately tiny and stable:
// formatTime, drawHud, drawTitle, drawDebrief, drawPause, drawHelp.

import { FEATS, KEYS_HELP, MISSIONS, SORTIES, WORLD, clamp, feet, headingDeg, knots, wrapAngle } from './config.js';
import { currentMission, objective } from './missions.js';
import { ISLANDS } from './world.js';

// One place for the colours that recur across cards and dials, so a
// palette tweak never means hunting through paint routines.
const THEME = {
  parchment: '#fff7dd',
  brass: '#ffd166',
  cardFace: 'rgba(18,28,36,0.88)',
  healthy: '#37e08b',
  danger: '#ff8a70',
};

const TAU = Math.PI * 2;

/** Clock text for elapsed seconds: minutes, colon, padded seconds. */
export function formatTime(totalSeconds) {
  const wholeMinutes = Math.floor(totalSeconds / 60);
  const leftoverSeconds = Math.floor(totalSeconds % 60);
  return `${wholeMinutes}:${String(leftoverSeconds).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------
// Small paint primitives shared by every card and dial below.
// ---------------------------------------------------------------------

/** Trace a rounded rectangle path; painting it is the caller's job. */
const traceRoundedBox = (pen, left, top, width, height, corner) => {
  pen.beginPath();
  pen.roundRect(left, top, width, height, corner);
};

/**
 * Fill a rounded box and, when a rim colour is supplied, stroke it too.
 * Omitting the rim width intentionally leaves whatever width the canvas
 * already carries, matching a few cards that rely on that inheritance.
 */
const paintRoundedBox = (pen, box, faceStyle, rimStyle, rimWidth) => {
  traceRoundedBox(pen, box.left, box.top, box.width, box.height, box.corner);
  pen.fillStyle = faceStyle;
  pen.fill();
  if (rimStyle !== undefined) {
    pen.strokeStyle = rimStyle;
    if (rimWidth !== undefined) pen.lineWidth = rimWidth;
    pen.stroke();
  }
};

/** Set typeface, colour and alignment in one breath, then write. */
const writeLine = (pen, copy, atX, atY, typeface, colour, alignment) => {
  pen.font = typeface;
  pen.fillStyle = colour;
  pen.textAlign = alignment;
  pen.fillText(copy, atX, atY);
};

/** Measure copy under a given typeface without disturbing alignment. */
const measureCopy = (pen, copy, typeface) => {
  pen.font = typeface;
  return pen.measureText(copy).width;
};

/** A filled disc, optionally rimmed. */
const paintDisc = (pen, centreX, centreY, radius, faceStyle, rimStyle, rimWidth) => {
  pen.beginPath();
  pen.arc(centreX, centreY, radius, 0, TAU);
  pen.fillStyle = faceStyle;
  pen.fill();
  if (rimStyle !== undefined) {
    pen.strokeStyle = rimStyle;
    if (rimWidth !== undefined) pen.lineWidth = rimWidth;
    pen.stroke();
  }
};

// ---------------------------------------------------------------------
// Dial furniture: bezel, pointer, tick ring.
// ---------------------------------------------------------------------

/**
 * Paint one circular instrument. The caller supplies a callback that
 * decorates the face; it runs inside a circular clip so artwork can
 * never spill past the bezel. The caption sits below the rim.
 */
const paintDial = (pen, centreX, centreY, radius, caption, decorateFace) => {
  paintDisc(pen, centreX, centreY, radius, '#101a22', '#c9a86a', 3);
  pen.beginPath();
  pen.arc(centreX, centreY, radius - 5, 0, TAU);
  pen.strokeStyle = 'rgba(255,209,102,0.35)';
  pen.lineWidth = 1;
  pen.stroke();

  pen.save();
  pen.beginPath();
  pen.arc(centreX, centreY, radius - 4, 0, TAU);
  pen.clip();
  decorateFace(centreX, centreY, radius - 4);
  pen.restore();

  writeLine(
    pen, caption, centreX, centreY + radius + 15,
    `bold ${Math.max(9, radius * 0.24)}px system-ui, sans-serif`,
    THEME.brass, 'center',
  );
};

/** Pointer for a dial: a tapered-feeling line plus a pale hub. */
const paintPointer = (pen, centreX, centreY, reach, bearing, colour = THEME.brass) => {
  pen.save();
  pen.translate(centreX, centreY);
  pen.rotate(bearing);
  pen.beginPath();
  pen.moveTo(-reach * 0.16, 0);
  pen.lineTo(reach * 0.82, 0);
  pen.strokeStyle = colour;
  pen.lineWidth = Math.max(2, reach * 0.07);
  pen.stroke();
  pen.restore();
  paintDisc(pen, centreX, centreY, reach * 0.1, '#e8e2d2');
};

/**
 * Ring of tick marks between two bearings. Every fifth mark reaches
 * further inward and is drawn heavier, the usual instrument shorthand
 * for "this one counts".
 */
const paintTickRing = (pen, centreX, centreY, radius, markCount, startBearing, endBearing, colour = '#cfe3ea') => {
  pen.strokeStyle = colour;
  for (let mark = 0; mark < markCount; mark++) {
    const bearing = startBearing + ((endBearing - startBearing) * mark) / (markCount - 1);
    const major = mark % 5 === 0;
    const innerReach = major ? radius * 0.76 : radius * 0.86;
    pen.lineWidth = major ? 2.4 : 1.2;
    pen.beginPath();
    pen.moveTo(centreX + Math.cos(bearing) * innerReach, centreY + Math.sin(bearing) * innerReach);
    pen.lineTo(centreX + Math.cos(bearing) * radius * 0.95, centreY + Math.sin(bearing) * radius * 0.95);
    pen.stroke();
  }
};

// ---------------------------------------------------------------------
// Faces for the five dials in the bottom cluster. Each receives the
// clipped face geometry plus the aircraft snapshot it should depict.
// ---------------------------------------------------------------------

const decorateAirspeedFace = (pen, craft) => (centreX, centreY, faceRadius) => {
  // Coloured speed bands: stall, comfortable cruise, then caution.
  const paintBand = (fromKnots, toKnots, colour) => {
    pen.beginPath();
    pen.arc(
      centreX, centreY, faceRadius * 0.88,
      Math.PI * 0.75 + (fromKnots / 220) * Math.PI * 1.5,
      Math.PI * 0.75 + (toKnots / 220) * Math.PI * 1.5,
    );
    pen.strokeStyle = colour;
    pen.lineWidth = faceRadius * 0.13;
    pen.stroke();
  };
  paintBand(0, 52, '#c0392b');
  paintBand(52, 150, THEME.healthy);
  paintBand(150, 205, THEME.brass);
  paintTickRing(pen, centreX, centreY, faceRadius, 23, Math.PI * 0.75, Math.PI * 2.25);
  const shownKnots = clamp(knots(craft.speed), 0, 220);
  paintPointer(pen, centreX, centreY, faceRadius, Math.PI * 0.75 + (shownKnots / 220) * Math.PI * 1.5);
};

const decorateAltimeterFace = (pen, craft) => (centreX, centreY, faceRadius) => {
  paintTickRing(pen, centreX, centreY, faceRadius, 50, -Math.PI / 2, Math.PI * 1.5);
  const altitudeFeet = feet(Math.max(0, craft.y));
  // Long pointer sweeps once per thousand feet, short one per ten
  // thousand; the digits underneath remove any guesswork.
  paintPointer(pen, centreX, centreY, faceRadius, -Math.PI / 2 + ((altitudeFeet % 1000) / 1000) * TAU);
  paintPointer(
    pen, centreX, centreY, faceRadius * 0.62,
    -Math.PI / 2 + ((altitudeFeet % 10000) / 10000) * TAU, THEME.parchment,
  );
  writeLine(
    pen, String(altitudeFeet), centreX, centreY + faceRadius * 0.62,
    `bold ${faceRadius * 0.34}px ui-monospace, monospace`, THEME.parchment, 'center',
  );
};

const decorateHorizonFace = (pen, craft) => (centreX, centreY, faceRadius) => {
  pen.save();
  pen.translate(centreX, centreY);
  pen.rotate(-craft.bank);
  const pitchOffset = craft.pitch * faceRadius * 1.5;
  pen.fillStyle = '#4a90c2';
  pen.fillRect(-faceRadius * 1.4, -faceRadius * 1.4 + pitchOffset, faceRadius * 2.8, faceRadius * 1.4);
  pen.fillStyle = '#8a5a33';
  pen.fillRect(-faceRadius * 1.4, pitchOffset, faceRadius * 2.8, faceRadius * 1.4);
  pen.strokeStyle = THEME.parchment;
  pen.lineWidth = 2;
  pen.beginPath();
  pen.moveTo(-faceRadius, pitchOffset);
  pen.lineTo(faceRadius, pitchOffset);
  pen.stroke();
  pen.restore();

  // Fixed wing symbol the moving card rolls behind.
  pen.strokeStyle = THEME.brass;
  pen.lineWidth = 3.4;
  pen.beginPath();
  pen.moveTo(centreX - faceRadius * 0.62, centreY);
  pen.lineTo(centreX - faceRadius * 0.2, centreY);
  pen.lineTo(centreX, centreY + faceRadius * 0.14);
  pen.lineTo(centreX + faceRadius * 0.2, centreY);
  pen.lineTo(centreX + faceRadius * 0.62, centreY);
  pen.stroke();
};

const decorateCompassFace = (pen, craft) => (centreX, centreY, faceRadius) => {
  pen.save();
  pen.translate(centreX, centreY);
  pen.rotate(-craft.heading);
  pen.font = `bold ${faceRadius * 0.42}px system-ui, sans-serif`;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  const cardinalPoints = [['N', 0], ['E', Math.PI / 2], ['S', Math.PI], ['W', -Math.PI / 2]];
  for (const [letter, bearing] of cardinalPoints) {
    pen.save();
    pen.rotate(bearing);
    pen.fillStyle = letter === 'N' ? THEME.danger : THEME.parchment;
    pen.fillText(letter, 0, -faceRadius * 0.68);
    pen.restore();
  }
  paintTickRing(pen, 0, 0, faceRadius, 36, 0, TAU);
  pen.restore();

  // Lubber triangle at the top of the bezel marks the current heading.
  pen.beginPath();
  pen.moveTo(centreX, centreY - faceRadius * 0.98);
  pen.lineTo(centreX - faceRadius * 0.14, centreY - faceRadius * 0.72);
  pen.lineTo(centreX + faceRadius * 0.14, centreY - faceRadius * 0.72);
  pen.closePath();
  pen.fillStyle = THEME.brass;
  pen.fill();

  const headingText = `${String(headingDeg(craft.heading)).padStart(3, '0')}°`;
  writeLine(
    pen, headingText, centreX, centreY + faceRadius * 0.3,
    `bold ${faceRadius * 0.36}px ui-monospace, monospace`, THEME.parchment, 'center',
  );
};

const decorateClimbFace = (pen, craft) => (centreX, centreY, faceRadius) => {
  paintTickRing(pen, centreX, centreY, faceRadius, 21, Math.PI * 0.75, Math.PI * 2.25);
  const feetPerMinute = clamp(craft.vy * 197, -2000, 2000);
  // A plunge turns the pointer red before the numbers sink in.
  paintPointer(
    pen, centreX, centreY, faceRadius,
    Math.PI * 1.5 + (feetPerMinute / 2000) * Math.PI * 0.75,
    craft.vy < -9 ? THEME.danger : THEME.brass,
  );
};

/**
 * One slim vertical level bar beside the dial cluster. `fraction` is
 * the filled share of the tube; the caption sits under its foot.
 */
const paintLevelBar = (pen, barLeft, barTop, barHeight, caption, fraction, fillColour) => {
  paintRoundedBox(
    pen,
    { left: barLeft, top: barTop, width: 26, height: barHeight, corner: 7 },
    'rgba(10,18,24,0.9)', 'rgba(201,168,106,0.7)', 1.5,
  );
  const filledHeight = (barHeight - 6) * clamp(fraction, 0, 1);
  paintRoundedBox(
    pen,
    { left: barLeft + 3, top: barTop + barHeight - 3 - filledHeight, width: 20, height: filledHeight, corner: 5 },
    fillColour,
  );
  writeLine(
    pen, caption, barLeft + 13, barTop + barHeight + 14,
    'bold 10px system-ui, sans-serif', THEME.brass, 'center',
  );
};

/**
 * The bottom cluster: five dials on a riveted plate, fuel / hull /
 * throttle bars standing alongside. Cockpit view gets a larger plate.
 */
const paintInstrumentCluster = (pen, game, viewWidth, viewHeight) => {
  const craft = game.plane;
  const inCockpit = game.camera === 'cockpit';
  const plateWidth = Math.min(viewWidth * 0.62, inCockpit ? 720 : 640);
  const plateHeight = inCockpit ? 148 : 128;
  const plateLeft = (viewWidth - plateWidth) / 2;
  const plateTop = viewHeight - plateHeight - 12;

  const plateShade = pen.createLinearGradient(0, plateTop, 0, plateTop + plateHeight);
  plateShade.addColorStop(0, 'rgba(38,52,64,0.94)');
  plateShade.addColorStop(1, 'rgba(14,22,30,0.96)');
  paintRoundedBox(
    pen,
    { left: plateLeft, top: plateTop, width: plateWidth, height: plateHeight, corner: 18 },
    plateShade, 'rgba(201,168,106,0.8)', 2,
  );

  // Rivets in the four corners sell the sheet-metal look.
  const rivetSpots = [
    [plateLeft + 14, plateTop + 14],
    [plateLeft + plateWidth - 14, plateTop + 14],
    [plateLeft + 14, plateTop + plateHeight - 14],
    [plateLeft + plateWidth - 14, plateTop + plateHeight - 14],
  ];
  for (const [rivetX, rivetY] of rivetSpots) {
    paintDisc(pen, rivetX, rivetY, 3, '#c9a86a');
  }

  const dialRowY = plateTop + plateHeight / 2 - 8;
  const dialRadius = plateHeight * 0.36;
  const dialCentres = [0.13, 0.315, 0.5, 0.685, 0.87]
    .map((share) => plateLeft + plateWidth * share);
  const dialPlan = [
    ['AIRSPEED KT', decorateAirspeedFace],
    ['ALTITUDE FT', decorateAltimeterFace],
    ['HORIZON', decorateHorizonFace],
    ['HEADING', decorateCompassFace],
    ['VERT SPEED', decorateClimbFace],
  ];
  dialPlan.forEach(([caption, decorate], slot) => {
    paintDial(pen, dialCentres[slot], dialRowY, dialRadius, caption, decorate(pen, craft));
  });

  const barHeight = plateHeight - 34;
  const barTop = plateTop + 12;
  paintLevelBar(
    pen, plateLeft - 40, barTop, barHeight, 'FUEL',
    craft.fuel / (game.fuelCap || 100), craft.fuel < 22 ? '#ff5040' : '#ff9d2e',
  );
  paintLevelBar(
    pen, plateLeft + plateWidth + 14, barTop, barHeight, 'HULL',
    craft.hull / (game.hullCap || 100), craft.hull < 30 ? '#ff5040' : THEME.healthy,
  );
  paintLevelBar(
    pen, plateLeft + plateWidth + 48, barTop, barHeight, 'THR',
    craft.throttle, THEME.brass,
  );
};

// ---------------------------------------------------------------------
// Top edge: numeric readouts, score card, job card, target arrow and
// the landing alignment aid.
// ---------------------------------------------------------------------

/** One labelled numeric readout; it flushes red when alarmed. */
const paintReadout = (pen, left, top, caption, reading, alarmed = false) => {
  paintRoundedBox(
    pen,
    { left, top, width: 128, height: 54, corner: 10 },
    alarmed ? 'rgba(140,35,24,0.92)' : THEME.cardFace,
    alarmed ? THEME.danger : 'rgba(255,209,102,0.55)', 1.5,
  );
  // A hairline of light along the top edge, like glass catching dawn.
  pen.fillStyle = 'rgba(255,247,221,0.07)';
  pen.fillRect(left + 8, top + 3, 112, 3);
  pen.textBaseline = 'alphabetic';
  writeLine(pen, caption, left + 12, top + 20, 'bold 12px system-ui, sans-serif', THEME.brass, 'left');
  writeLine(
    pen, reading, left + 12, top + 47,
    'bold 25px ui-monospace, Menlo, monospace', THEME.parchment, 'left',
  );
};

const paintUpperLayer = (pen, game, viewWidth) => {
  const craft = game.plane;
  paintReadout(pen, 16, 14, 'ALTITUDE', `${feet(Math.max(0, craft.y))} FT`);
  paintReadout(pen, 156, 14, 'SPEED', `${knots(craft.speed)} KT`, craft.stalled);
  paintReadout(pen, 296, 14, 'HEADING', `${String(headingDeg(craft.heading)).padStart(3, '0')}°`);

  // Score card anchored to the top-right corner.
  paintRoundedBox(
    pen,
    { left: viewWidth - 216, top: 14, width: 200, height: 54, corner: 10 },
    THEME.cardFace, 'rgba(255,209,102,0.55)', 1.5,
  );
  writeLine(
    pen, `SORTIE ${game.level} · ${formatTime(game.time)}`, viewWidth - 204, 34,
    'bold 12px system-ui, sans-serif', THEME.brass, 'left',
  );
  writeLine(
    pen, `${game.score.toLocaleString('en-US')} PTS`, viewWidth - 204, 61,
    'bold 25px ui-monospace, Menlo, monospace', THEME.parchment, 'left',
  );

  // Job card beneath the readouts, with a pip per job in the sortie.
  const activeJob = currentMission(game.sortie);
  const target = objective(game.sortie, craft);
  paintRoundedBox(
    pen,
    { left: 16, top: 80, width: 408, height: 64, corner: 12 },
    'rgba(18,28,36,0.78)', 'rgba(255,209,102,0.4)',
  );
  const sortieProfile = SORTIES[(game.level - 1) % SORTIES.length];
  writeLine(
    pen,
    `JOB ${game.sortie.missionIndex + 1}/3 · ${activeJob.name} · ${sortieProfile.name}`,
    30, 104, 'bold 13px system-ui, sans-serif', THEME.brass, 'left',
  );
  writeLine(pen, target.label, 30, 130, 'bold 17px system-ui, sans-serif', THEME.parchment, 'left');
  MISSIONS.forEach((unusedJob, jobSlot) => {
    void unusedJob;
    const pipColour = jobSlot < game.sortie.missionIndex
      ? THEME.healthy
      : jobSlot === game.sortie.missionIndex
        ? THEME.brass
        : 'rgba(255,247,221,0.3)';
    paintDisc(pen, 392 - (2 - jobSlot) * 22, 98, 7, pipColour);
  });

  // Direction arrow at top centre. It is drawn relative to the nose,
  // so pointing up always means "keep going straight".
  const arrowX = viewWidth / 2;
  const arrowY = 46;
  const relativeBearing = wrapAngle(target.bearing - craft.heading);
  pen.save();
  pen.translate(arrowX, arrowY);
  pen.rotate(relativeBearing);
  pen.beginPath();
  pen.moveTo(0, -20);
  pen.lineTo(12, 12);
  pen.lineTo(0, 5);
  pen.lineTo(-12, 12);
  pen.closePath();
  pen.fillStyle = THEME.brass;
  pen.fill();
  pen.strokeStyle = 'rgba(18,28,36,0.8)';
  pen.lineWidth = 2;
  pen.stroke();
  pen.restore();

  pen.shadowColor = 'rgba(0,0,0,0.6)';
  pen.shadowBlur = 5;
  writeLine(
    pen, `${Math.round(target.distance)} m`, arrowX, arrowY + 42,
    'bold 16px ui-monospace, monospace', THEME.parchment, 'center',
  );
  pen.shadowBlur = 0;

  // On the landing job, a centreline track appears under the arrow:
  // the dot rides sideways with the offset and turns green when the
  // aircraft is lined up inside the touchdown window.
  if (activeJob.id === 'landing' && game.mode === 'play') {
    const lateralShare = clamp((craft.x - WORLD.runway.x) / 160, -1, 1);
    const trackWidth = 220;
    const trackLeft = arrowX - trackWidth / 2;
    const trackTop = arrowY + 56;
    paintRoundedBox(
      pen,
      { left: trackLeft, top: trackTop, width: trackWidth, height: 14, corner: 7 },
      'rgba(18,28,36,0.8)', 'rgba(255,209,102,0.5)',
    );
    pen.fillStyle = THEME.healthy;
    pen.fillRect(arrowX - 14, trackTop + 2, 28, 10);
    paintDisc(
      pen, arrowX + lateralShare * (trackWidth / 2 - 10), trackTop + 7, 7,
      Math.abs(lateralShare) < 0.16 ? THEME.healthy : THEME.brass,
    );
    const offsetMetres = Math.abs(Math.round(craft.x - WORLD.runway.x));
    const offsetSide = craft.x > WORLD.runway.x ? '◀' : '▶';
    const sinkRate = Math.round(-craft.vy * 197);
    writeLine(
      pen,
      `CENTRELINE ${offsetMetres} m ${offsetSide} · SINK ${sinkRate} FT/MIN`,
      arrowX, trackTop + 34, 'bold 13px system-ui, sans-serif', THEME.parchment, 'center',
    );
  }
};

// ---------------------------------------------------------------------
// Corner instruments: wind rose, climb tape, sky/fuel notes, chart and
// the target range card.
// ---------------------------------------------------------------------

/**
 * Wind rose under the readouts. The ring turns with the aircraft so
 * its top is always the nose; the blue shaft shows where the wind is
 * headed in that same frame — pointing down the rose means headwind.
 */
const paintWindRose = (pen, game) => {
  const breeze = game.sortie.wind;
  const breezeSpeed = Math.hypot(breeze.x, breeze.z);
  const roseX = 74;
  const roseY = 128;
  const roseRadius = 34;

  pen.save();
  paintDisc(pen, roseX, roseY, roseRadius, 'rgba(18,28,36,0.66)', 'rgba(255,209,102,0.55)', 1.4);

  const cardinalLetters = ['N', 'E', 'S', 'W'];
  cardinalLetters.forEach((letter, quarter) => {
    const relative = (quarter * Math.PI) / 2 - game.plane.heading;
    writeLine(
      pen, letter,
      roseX + Math.sin(relative) * (roseRadius - 9),
      roseY - Math.cos(relative) * (roseRadius - 9) + 3,
      'bold 10px system-ui, sans-serif', 'rgba(255,247,221,0.85)', 'center',
    );
  });

  if (breezeSpeed > 0.4) {
    const shaftBearing = Math.atan2(breeze.x, breeze.z) - game.plane.heading;
    const shaftLength = Math.min(roseRadius - 14, 8 + breezeSpeed * 1.5);
    const tipX = roseX + Math.sin(shaftBearing) * shaftLength;
    const tipY = roseY - Math.cos(shaftBearing) * shaftLength;
    pen.strokeStyle = '#7fd4ff';
    pen.fillStyle = '#7fd4ff';
    pen.lineWidth = 2.6;
    pen.beginPath();
    pen.moveTo(
      roseX - Math.sin(shaftBearing) * shaftLength * 0.45,
      roseY + Math.cos(shaftBearing) * shaftLength * 0.45,
    );
    pen.lineTo(tipX, tipY);
    pen.stroke();
    pen.beginPath();
    pen.moveTo(tipX, tipY);
    pen.lineTo(tipX - Math.sin(shaftBearing - 0.42) * 9, tipY + Math.cos(shaftBearing - 0.42) * 9);
    pen.lineTo(tipX - Math.sin(shaftBearing + 0.42) * 9, tipY + Math.cos(shaftBearing + 0.42) * 9);
    pen.closePath();
    pen.fill();
  }

  writeLine(
    pen, `WIND ${Math.round(breezeSpeed * 1.944)} KT`, roseX, roseY + roseRadius + 16,
    'bold 12px system-ui, sans-serif', '#fff7dd', 'center',
  );
  pen.restore();
};

/**
 * Climb tape down the right edge, scaled to twelve metres per second
 * either way. The arrowhead rides the tape and changes colour with
 * how urgently the ground is approaching.
 */
const paintClimbTape = (pen, game, viewWidth, viewHeight) => {
  const craft = game.plane;
  const tapeX = viewWidth - 46;
  const tapeCentreY = viewHeight * 0.46;
  const tapeHalfSpan = 92;
  const shownRate = Math.max(-12, Math.min(12, craft.vy));

  pen.save();
  paintRoundedBox(
    pen,
    { left: tapeX - 17, top: tapeCentreY - tapeHalfSpan - 14, width: 34, height: tapeHalfSpan * 2 + 28, corner: 9 },
    'rgba(18,28,36,0.62)', 'rgba(255,209,102,0.4)', 1.2,
  );

  pen.strokeStyle = 'rgba(255,247,221,0.6)';
  for (let rateMark = -12; rateMark <= 12; rateMark += 4) {
    const markY = tapeCentreY - (rateMark / 12) * tapeHalfSpan;
    const markReach = rateMark === 0 ? 11 : 7;
    pen.beginPath();
    pen.moveTo(tapeX - markReach, markY);
    pen.lineTo(tapeX + markReach, markY);
    pen.stroke();
  }

  const pointerY = tapeCentreY - (shownRate / 12) * tapeHalfSpan;
  const pointerColour = craft.vy >= 0 ? '#37e08b' : craft.vy >= -5 ? '#ffd166' : '#ff8a70';
  pen.fillStyle = pointerColour;
  pen.beginPath();
  pen.moveTo(tapeX - 13, pointerY);
  pen.lineTo(tapeX + 3, pointerY - 7);
  pen.lineTo(tapeX + 3, pointerY + 7);
  pen.closePath();
  pen.fill();

  writeLine(pen, 'VSI', tapeX, tapeCentreY - tapeHalfSpan - 22, 'bold 11px system-ui, sans-serif', pointerColour, 'center');
  const rateCopy = `${craft.vy >= 0 ? '+' : ''}${craft.vy.toFixed(1)}`;
  writeLine(pen, rateCopy, tapeX, tapeCentreY + tapeHalfSpan + 26, 'bold 11px system-ui, sans-serif', '#fff7dd', 'center');
  pen.restore();
};

/**
 * Two quiet planning notes bottom-left: what the sky is doing, and
 * how long the tank lasts at the present throttle setting. Both stay
 * muted until they deserve attention.
 */
const paintSkyAndFuelNotes = (pen, game, viewHeight) => {
  const craft = game.plane;
  pen.save();

  const skyCopy = game.weatherNote || '';
  if (skyCopy) {
    const skyWidth = measureCopy(pen, skyCopy, 'bold 13px system-ui, sans-serif');
    paintRoundedBox(
      pen,
      { left: 14, top: viewHeight - 196, width: skyWidth + 22, height: 26, corner: 8 },
      'rgba(18,28,36,0.62)',
    );
    const skyColour = game.weather && game.weather.rain > 0.38 ? '#7fd4ff' : '#fff7dd';
    writeLine(pen, skyCopy, 25, viewHeight - 178, 'bold 13px system-ui, sans-serif', skyColour, 'left');
  }

  const burnEachMinute = (0.16 + craft.throttle * 0.5) * 60;
  const minutesLeft = burnEachMinute > 0 ? craft.fuel / burnEachMinute : 99;
  const enduranceCopy = craft.fuel <= 0
    ? 'TANK DRY — GLIDE HOME'
    : `ENDURANCE ${minutesLeft.toFixed(1)} MIN AT THIS THROTTLE`;
  const enduranceWidth = measureCopy(pen, enduranceCopy, 'bold 12px system-ui, sans-serif');
  paintRoundedBox(
    pen,
    { left: 14, top: viewHeight - 164, width: enduranceWidth + 22, height: 24, corner: 8 },
    'rgba(18,28,36,0.55)',
  );
  const enduranceColour = minutesLeft < 1.2
    ? '#ff8a70'
    : minutesLeft < 2.5
      ? '#ffd166'
      : 'rgba(255,247,221,0.9)';
  writeLine(pen, enduranceCopy, 25, viewHeight - 148, 'bold 12px system-ui, sans-serif', enduranceColour, 'left');
  pen.restore();
};

/**
 * Chart of the archipelago, bottom-right. North stays up here — this
 * is the planning view, unlike the aircraft-relative wind rose.
 * Islands, storm smudges, ring course, cargo village, home strip and
 * the courier's own arrow all share one world-to-chart projection.
 */
const paintChart = (pen, game, viewWidth, viewHeight) => {
  const chartSize = 148;
  const chartLeft = viewWidth - chartSize - 16;
  const chartTop = viewHeight - chartSize - 178;
  const chartWindow = { west: -2100, east: 2100, south: -1100, north: 3600 };
  const projectX = (worldX) => chartLeft
    + ((worldX - chartWindow.west) / (chartWindow.east - chartWindow.west)) * chartSize;
  const projectZ = (worldZ) => chartTop + chartSize
    - ((worldZ - chartWindow.south) / (chartWindow.north - chartWindow.south)) * chartSize;
  const projectRadius = (worldRadius) => (worldRadius / (chartWindow.east - chartWindow.west)) * chartSize;

  pen.save();
  paintRoundedBox(
    pen,
    { left: chartLeft - 6, top: chartTop - 6, width: chartSize + 12, height: chartSize + 12, corner: 12 },
    'rgba(14, 52, 74, 0.78)', 'rgba(255,209,102,0.45)', 1.3,
  );
  pen.beginPath();
  pen.rect(chartLeft, chartTop, chartSize, chartSize);
  pen.clip();

  // Landmasses first, each with a paler sandy heart.
  for (const landmass of ISLANDS) {
    const landRadius = projectRadius(landmass.r);
    const landColour = landmass.peak > 240
      ? 'rgba(125, 150, 105, 0.95)'
      : 'rgba(88, 162, 76, 0.95)';
    paintDisc(pen, projectX(landmass.x), projectZ(landmass.z), landRadius, landColour);
    pen.globalAlpha = 0.35;
    paintDisc(pen, projectX(landmass.x), projectZ(landmass.z), landRadius * 0.82, 'rgba(232, 207, 154, 0.8)');
    pen.globalAlpha = 1;
  }

  // Weather cells fade out at their edges, like ink in water.
  if (game.weather) {
    for (const cell of game.weather.cells) {
      const cellRadius = projectRadius(cell.radius);
      const cellShade = pen.createRadialGradient(
        projectX(cell.x), projectZ(cell.z), 0,
        projectX(cell.x), projectZ(cell.z), cellRadius,
      );
      cellShade.addColorStop(0, 'rgba(90, 105, 122, 0.75)');
      cellShade.addColorStop(1, 'rgba(90, 105, 122, 0)');
      paintDisc(pen, projectX(cell.x), projectZ(cell.z), cellRadius, cellShade);
    }
  }

  // Ring course: threaded rings dim, the live one breathes.
  game.sortie.rings.forEach((ringGate, gateSlot) => {
    const isLiveGate = gateSlot === game.sortie.ringIndex && game.sortie.missionIndex === 0;
    const gateRadius = isLiveGate ? 4 + Math.sin(game.time * 5) * 1.2 : 3;
    paintDisc(
      pen, projectX(ringGate.x), projectZ(ringGate.z), gateRadius,
      ringGate.done ? 'rgba(255,209,102,0.3)' : '#ffd166',
    );
  });

  // Cargo village as a coral target, home strip as a white dash.
  const village = WORLD.cargoTarget;
  pen.beginPath();
  pen.arc(projectX(village.x), projectZ(village.z), 6, 0, TAU);
  pen.strokeStyle = '#ff8a70';
  pen.lineWidth = 1.6;
  pen.stroke();
  paintDisc(pen, projectX(village.x), projectZ(village.z), 2, '#ff8a70');

  const strip = WORLD.runway;
  pen.strokeStyle = '#ffffff';
  pen.lineWidth = 3;
  pen.beginPath();
  pen.moveTo(projectX(strip.x), projectZ(strip.z - strip.length / 2));
  pen.lineTo(projectX(strip.x), projectZ(strip.z + strip.length / 2));
  pen.stroke();

  // The courier herself, nose along her heading.
  const courierX = projectX(game.plane.x);
  const courierY = projectZ(game.plane.z);
  const courierHeading = game.plane.heading;
  pen.beginPath();
  pen.moveTo(courierX + Math.sin(courierHeading) * 8, courierY - Math.cos(courierHeading) * 8);
  pen.lineTo(courierX + Math.sin(courierHeading + 2.5) * 6, courierY - Math.cos(courierHeading + 2.5) * 6);
  pen.lineTo(courierX + Math.sin(courierHeading - 2.5) * 6, courierY - Math.cos(courierHeading - 2.5) * 6);
  pen.closePath();
  pen.fillStyle = '#ffffff';
  pen.fill();
  pen.strokeStyle = 'rgba(18,28,36,0.8)';
  pen.lineWidth = 1;
  pen.stroke();
  pen.restore();

  pen.save();
  writeLine(
    pen, 'N ↑', chartLeft + chartSize, chartTop - 12,
    'bold 11px system-ui, sans-serif', 'rgba(255,247,221,0.9)', 'right',
  );
  pen.restore();
};

/**
 * Range card under the wind rose. The arrow up top answers "which
 * way"; this answers "how far, and how long at this closing speed" —
 * the numbers fuel and pacing decisions actually turn on.
 */
const paintRangeCard = (pen, game) => {
  if (game.mode !== 'play') return;
  const craft = game.plane;
  const target = objective(game.sortie, craft);
  const distanceCopy = target.distance >= 1000
    ? `${(target.distance / 1000).toFixed(2)} KM`
    : `${Math.round(target.distance)} M`;

  // Closing speed is groundspeed projected onto the target bearing,
  // so flying across the bearing honestly reads as making no ground.
  const bearingOffset = wrapAngle(target.bearing - craft.heading);
  const closingSpeed = Math.cos(bearingOffset) * craft.speed;
  const secondsToRun = closingSpeed > 4 ? target.distance / closingSpeed : null;
  const etaCopy = secondsToRun === null
    ? 'NOT CLOSING — TURN IN'
    : secondsToRun < 60
      ? `${Math.ceil(secondsToRun)} S TO RUN`
      : `${Math.floor(secondsToRun / 60)}:${String(Math.ceil(secondsToRun % 60)).padStart(2, '0')} TO RUN`;

  const cardLines = [`${target.label}`, `${distanceCopy} · ${etaCopy}`];
  pen.save();
  const widestLine = Math.max(
    ...cardLines.map((lineCopy) => measureCopy(pen, lineCopy, 'bold 12px system-ui, sans-serif')),
  );
  paintRoundedBox(
    pen,
    { left: 14, top: 196, width: widestLine + 22, height: 46, corner: 9 },
    'rgba(18,28,36,0.62)', 'rgba(255,209,102,0.35)', 1.1,
  );
  writeLine(pen, cardLines[0], 25, 215, 'bold 12px system-ui, sans-serif', '#ffd166', 'left');
  writeLine(
    pen, cardLines[1], 25, 233, 'bold 12px system-ui, sans-serif',
    secondsToRun === null ? '#ff8a70' : '#fff7dd', 'left',
  );
  pen.restore();
};

// ---------------------------------------------------------------------
// Transient material: dispatcher note, feat banner, flashing alerts
// and the centre message.
// ---------------------------------------------------------------------

/**
 * The dispatcher's opening line for a sortie. It lingers a few seconds
 * under the job card, then fades out rather than snapping away.
 */
const paintDispatcherNote = (pen, game, viewWidth, viewHeight) => {
  if (!game.briefing || game.mode !== 'play') return;
  const secondsRemaining = (game.briefingUntil || 0) - game.time;
  if (secondsRemaining <= 0) return;

  pen.save();
  pen.globalAlpha = Math.min(1, secondsRemaining / 1.6);
  const noteWidth = measureCopy(pen, game.briefing, 'italic 16px Georgia, serif');
  paintRoundedBox(
    pen,
    { left: (viewWidth - noteWidth) / 2 - 20, top: viewHeight * 0.155, width: noteWidth + 40, height: 36, corner: 10 },
    'rgba(18,28,36,0.66)', 'rgba(255,209,102,0.4)', 1.1,
  );
  writeLine(
    pen, game.briefing, viewWidth / 2, viewHeight * 0.155 + 24,
    'italic 16px Georgia, serif', '#fff7dd', 'center',
  );
  pen.restore();
};

/**
 * Feat banner sliding in from the right edge. Feats get their own
 * corner so celebrating one can never cover a stall alert.
 */
const paintFeatBanner = (pen, game, viewWidth) => {
  const banner = game.featToast;
  if (!banner) return;
  const bannerAge = game.time - banner.at;
  if (bannerAge < 0 || bannerAge > 3.6) return;

  // Quick arrival, a hold, then a slightly slower departure.
  const travelShare = bannerAge < 0.35
    ? bannerAge / 0.35
    : bannerAge > 3.1
      ? Math.max(0, (3.6 - bannerAge) / 0.5)
      : 1;
  const easedTravel = 1 - Math.pow(1 - travelShare, 3);
  const bannerWidth = 252;
  const bannerLeft = viewWidth - (bannerWidth + 18) * easedTravel;
  const bannerTop = 118;

  pen.save();
  pen.globalAlpha = Math.min(1, travelShare * 1.6);
  paintRoundedBox(
    pen,
    { left: bannerLeft, top: bannerTop, width: bannerWidth, height: 58, corner: 11 },
    'rgba(24, 38, 30, 0.9)', '#37e08b', 1.6,
  );
  paintDisc(pen, bannerLeft + 32, bannerTop + 29, 17, '#ffd166');
  writeLine(pen, '★', bannerLeft + 32, bannerTop + 36, 'bold 19px system-ui, sans-serif', '#8a5a12', 'center');
  writeLine(pen, 'FEAT EARNED', bannerLeft + 60, bannerTop + 22, 'bold 11px system-ui, sans-serif', '#37e08b', 'left');
  writeLine(pen, banner.name, bannerLeft + 60, bannerTop + 44, 'bold 17px Georgia, serif', '#fff7dd', 'left');
  writeLine(
    pen, '+250', bannerLeft + bannerWidth - 14, bannerTop + 36,
    'bold 14px system-ui, sans-serif', '#ffd166', 'right',
  );
  pen.restore();
};

/**
 * Flashing alert banners (never more than two stacked) plus the
 * centre-screen message the main loop sets for mission calls.
 */
const paintAlertsAndMessage = (pen, game, viewWidth, viewHeight) => {
  const craft = game.plane;
  const activeAlerts = [];
  if (game.mode === 'play') {
    if (craft.stalled) activeAlerts.push('⚠ STALL — NOSE DOWN, ADD POWER');
    if (craft.fuel <= 0) activeAlerts.push('⚠ OUT OF FUEL — GLIDE!');
    else if (craft.fuel < 18) activeAlerts.push('⚠ LOW FUEL');
    if (craft.hull < 30) activeAlerts.push('⚠ HULL CRITICAL');
    if (game.clearance < 55 && craft.vy < -6) activeAlerts.push('⚠ PULL UP');
  }

  activeAlerts.slice(0, 2).forEach((alertCopy, alertSlot) => {
    // Blink off for part of each cycle so the eye keeps catching it.
    if (Math.sin(game.time * 7) < -0.25) return;
    const alertWidth = measureCopy(pen, alertCopy, 'bold 24px system-ui, sans-serif');
    const alertTop = viewHeight * 0.2 + alertSlot * 46;
    paintRoundedBox(
      pen,
      { left: (viewWidth - alertWidth) / 2 - 18, top: alertTop, width: alertWidth + 36, height: 38, corner: 9 },
      'rgba(140,35,24,0.88)',
    );
    writeLine(pen, alertCopy, viewWidth / 2, alertTop + 27, 'bold 24px system-ui, sans-serif', '#fff', 'center');
  });

  if (game.message && game.time < game.messageUntil) {
    const messageWidth = measureCopy(pen, game.message, 'bold 30px Georgia, serif');
    paintRoundedBox(
      pen,
      { left: (viewWidth - messageWidth) / 2 - 24, top: viewHeight * 0.3, width: messageWidth + 48, height: 52, corner: 12 },
      'rgba(18,28,36,0.82)', THEME.brass,
    );
    writeLine(
      pen, game.message, viewWidth / 2, viewHeight * 0.3 + 37,
      'bold 30px Georgia, serif', THEME.brass, 'center',
    );
  }
};

// ---------------------------------------------------------------------
// Full-screen cards.
// ---------------------------------------------------------------------

/**
 * Controls card toggled with H. The world keeps flying behind the
 * dim — pausing first is the pilot's own decision.
 */
export function drawHelp(pen, game, viewWidth, viewHeight) {
  if (!game.helpOpen) return;
  pen.save();
  pen.fillStyle = 'rgba(10,18,26,0.62)';
  pen.fillRect(0, 0, viewWidth, viewHeight);

  const cardWidth = 460;
  const cardHeight = 430;
  const cardLeft = (viewWidth - cardWidth) / 2;
  const cardTop = (viewHeight - cardHeight) / 2;
  paintRoundedBox(
    pen,
    { left: cardLeft, top: cardTop, width: cardWidth, height: cardHeight, corner: 16 },
    'rgba(18,28,36,0.96)', THEME.brass, 1.8,
  );
  writeLine(
    pen, 'DAWN COURIER — CONTROLS', viewWidth / 2, cardTop + 44,
    'bold 26px Georgia, serif', THEME.brass, 'center',
  );
  writeLine(
    pen, 'Thread the rings · drop the crate · bring her home', viewWidth / 2, cardTop + 72,
    '15px system-ui, sans-serif', 'rgba(255,247,221,0.88)', 'center',
  );

  let rowBaseline = cardTop + 112;
  for (const [keyCopy, actionCopy] of KEYS_HELP) {
    writeLine(pen, keyCopy, viewWidth / 2 - 18, rowBaseline, 'bold 15px system-ui, sans-serif', '#7fd4ff', 'right');
    writeLine(pen, actionCopy, viewWidth / 2 + 18, rowBaseline, '15px system-ui, sans-serif', '#fff7dd', 'left');
    rowBaseline += 27;
  }

  writeLine(
    pen, 'H closes this card · P pauses · M mutes', viewWidth / 2, cardTop + cardHeight - 24,
    'italic 14px Georgia, serif', 'rgba(255,247,221,0.75)', 'center',
  );
  pen.restore();
}

/** Pause card: dim everything, restate the way back into the air. */
export function drawPause(pen, viewWidth, viewHeight) {
  pen.fillStyle = 'rgba(10,18,26,0.5)';
  pen.fillRect(0, 0, viewWidth, viewHeight);
  writeLine(pen, 'PAUSED', viewWidth / 2, viewHeight / 2 - 10, 'bold 52px Georgia, serif', THEME.parchment, 'center');
  writeLine(
    pen, 'P or ESC to keep flying · C camera · M mute', viewWidth / 2, viewHeight / 2 + 34,
    '20px system-ui, sans-serif', '#d8e4e8', 'center',
  );
}

/**
 * Title card over the attract flight: masthead, the three jobs as
 * numbered rows, key reminders, records, and the pulsing departure
 * button.
 */
export function drawTitle(pen, game, viewWidth, viewHeight) {
  // Scrim fading left to right keeps the type legible over the sky.
  const scrimShade = pen.createLinearGradient(0, 0, viewWidth * 0.72, 0);
  scrimShade.addColorStop(0, 'rgba(12,24,34,0.88)');
  scrimShade.addColorStop(0.75, 'rgba(12,24,34,0.55)');
  scrimShade.addColorStop(1, 'rgba(12,24,34,0)');
  pen.fillStyle = scrimShade;
  pen.fillRect(0, 0, viewWidth, viewHeight);

  writeLine(pen, '✈  THE ARCHIPELAGO COURIER SERVICE', 54, 74, 'bold 17px system-ui, sans-serif', THEME.brass, 'left');
  writeLine(pen, 'DAWN COURIER', 50, 148, 'bold 76px Georgia, serif', THEME.parchment, 'left');
  writeLine(
    pen, 'Thread the rings. Drop the crate. Bring her home.', 54, 188,
    'italic 23px Georgia, serif', '#f3d9ae', 'left',
  );
  writeLine(
    pen, '9-sortie campaign · storm fronts · refits between landings · 6 feats', 54, 214,
    'bold 16px system-ui, sans-serif', THEME.brass, 'left',
  );

  MISSIONS.forEach((jobProfile, jobSlot) => {
    const rowTop = 238 + jobSlot * 74;
    paintRoundedBox(
      pen,
      { left: 54, top: rowTop, width: 520, height: 62, corner: 12 },
      'rgba(255,247,221,0.1)', 'rgba(255,209,102,0.45)',
    );
    paintDisc(pen, 88, rowTop + 31, 19, THEME.brass);
    writeLine(pen, String(jobSlot + 1), 88, rowTop + 38, 'bold 19px system-ui, sans-serif', '#26313a', 'center');
    writeLine(pen, jobProfile.name, 122, rowTop + 27, 'bold 19px system-ui, sans-serif', THEME.parchment, 'left');
    writeLine(pen, jobProfile.brief, 122, rowTop + 49, '15px system-ui, sans-serif', '#d8e4e8', 'left');
  });

  // Key reminders in two columns under the job rows.
  KEYS_HELP.slice(0, 6).forEach(([keyCopy, actionCopy], keySlot) => {
    const columnLeft = 54 + (keySlot % 2) * 272;
    const rowBaseline = 472 + Math.floor(keySlot / 2) * 30;
    writeLine(pen, keyCopy, columnLeft, rowBaseline, 'bold 14px ui-monospace, monospace', THEME.brass, 'left');
    writeLine(pen, actionCopy, columnLeft + 134, rowBaseline, '14px system-ui, sans-serif', '#e8eef0', 'left');
  });

  const buttonGlow = 0.75 + Math.sin(game.time * 3.2) * 0.25;
  paintRoundedBox(
    pen,
    { left: 54, top: viewHeight - 104, width: 420, height: 58, corner: 14 },
    `rgba(228,87,46,${buttonGlow})`,
  );
  writeLine(
    pen, '▶  TAKE OFF — ENTER OR CLICK', 264, viewHeight - 67,
    'bold 24px system-ui, sans-serif', '#fff', 'center',
  );

  if (game.best > 0) {
    writeLine(
      pen, `Best score so far: ${game.best.toLocaleString('en-US')} pts`, 54, viewHeight - 122,
      'bold 16px system-ui, sans-serif', '#f3d9ae', 'left',
    );
  }
  if (game.logbookLine) {
    writeLine(
      pen, game.logbookLine, 54, viewHeight - 142,
      'bold 13px system-ui, sans-serif', 'rgba(255,247,221,0.85)', 'left',
    );
  }
}

/** Label/value pairs shown on the debrief card, in display order. */
const debriefRows = (game) => {
  const sortieTally = game.sortie.stats;
  return [
    ['Rings threaded', `${sortieTally.rings} (${sortieTally.centreHits} dead-centre)`],
    ['Cargo drop', sortieTally.cargoScore ? `${sortieTally.cargoScore} pts` : 'missed'],
    ['Landing', sortieTally.landingScore ? `${sortieTally.landingScore} pts` : '—'],
    ['Time aloft', formatTime(game.time)],
    ['Fuel remaining', `${Math.round(game.plane.fuel)}%`],
    ['Hull remaining', `${Math.round(game.plane.hull)}%`],
    ['Weather flown', game.weatherNote || 'calm dawn'],
    ['Season logbook', game.logbookLine
      ? game.logbookLine.replace('LOGBOOK: ', '')
      : 'first season'],
  ];
};

/**
 * Debrief card at the end of a sortie. A win earns stars and a choice
 * of refits for the next flight; a loss states the reason and offers
 * another attempt. The tally is shown either way.
 */
export function drawDebrief(pen, game, viewWidth, viewHeight) {
  pen.fillStyle = 'rgba(10,18,26,0.55)';
  pen.fillRect(0, 0, viewWidth, viewHeight);

  const sortieWon = game.mode === 'won';
  const cardWidth = 600;
  const cardHeight = sortieWon ? 566 : 470;
  const cardLeft = (viewWidth - cardWidth) / 2;
  const cardTop = (viewHeight - cardHeight) / 2;
  paintRoundedBox(
    pen,
    { left: cardLeft, top: cardTop, width: cardWidth, height: cardHeight, corner: 20 },
    'rgba(18,28,36,0.95)', THEME.brass, 2.5,
  );

  writeLine(
    pen, sortieWon ? 'SORTIE COMPLETE!' : 'DOWN IN THE ARCHIPELAGO',
    viewWidth / 2, cardTop + 66, 'bold 44px Georgia, serif',
    sortieWon ? THEME.brass : THEME.danger, 'center',
  );
  writeLine(
    pen, game.endReason || '', viewWidth / 2, cardTop + 98,
    'italic 19px Georgia, serif', '#d8e4e8', 'center',
  );

  if (sortieWon) {
    for (let starSlot = 0; starSlot < 3; starSlot++) {
      writeLine(
        pen, '★', viewWidth / 2 + (starSlot - 1) * 72, cardTop + 162,
        '52px Georgia, serif',
        starSlot < game.stars ? THEME.brass : 'rgba(255,247,221,0.25)', 'center',
      );
    }
  }

  debriefRows(game).forEach(([rowCaption, rowValue], rowSlot) => {
    const rowBaseline = cardTop + 192 + rowSlot * 29;
    writeLine(pen, rowCaption, cardLeft + 70, rowBaseline, '19px system-ui, sans-serif', '#b9cdd4', 'left');
    writeLine(pen, rowValue, cardLeft + cardWidth - 70, rowBaseline, 'bold 19px system-ui, sans-serif', THEME.parchment, 'right');
  });
  pen.font = '19px system-ui, sans-serif';

  if (game.sortieFeats && game.sortieFeats.length) {
    const earnedNames = game.sortieFeats
      .map((featId) => FEATS.find((featProfile) => featProfile.id === featId)?.name || featId)
      .join(' · ');
    writeLine(
      pen,
      `FEATS: ${earnedNames}  (${game.feats.length}/${FEATS.length} in the log)`,
      viewWidth / 2, cardTop + 448, 'bold 16px system-ui, sans-serif', THEME.healthy, 'center',
    );
  }

  writeLine(
    pen, `${game.score.toLocaleString('en-US')} PTS`,
    viewWidth / 2, cardTop + cardHeight - (sortieWon ? 118 : 62),
    'bold 34px ui-monospace, monospace', THEME.brass, 'center',
  );

  if (sortieWon && game.refitChoices && game.refitChoices.length) {
    writeLine(
      pen, `Choose a refit for sortie ${game.level + 1}:`,
      viewWidth / 2, cardTop + cardHeight - 86,
      'bold 16px system-ui, sans-serif', THEME.parchment, 'center',
    );
    game.refitChoices.forEach((refitOption, refitSlot) => {
      writeLine(
        pen, `${refitSlot + 1}  ${refitOption.name} — ${refitOption.desc}`,
        viewWidth / 2, cardTop + cardHeight - 60 + refitSlot * 22,
        '15px system-ui, sans-serif', THEME.brass, 'center',
      );
    });
  } else {
    writeLine(
      pen, 'ENTER — fly again', viewWidth / 2, cardTop + cardHeight - 26,
      'bold 19px system-ui, sans-serif', '#fff', 'center',
    );
  }
}

// ---------------------------------------------------------------------
// The assembled in-flight overlay, painted back to front.
// ---------------------------------------------------------------------

export function drawHud(pen, game, viewWidth, viewHeight) {
  paintUpperLayer(pen, game, viewWidth);
  paintInstrumentCluster(pen, game, viewWidth, viewHeight);
  paintWindRose(pen, game);
  paintRangeCard(pen, game);
  paintClimbTape(pen, game, viewWidth, viewHeight);
  paintSkyAndFuelNotes(pen, game, viewHeight);
  paintChart(pen, game, viewWidth, viewHeight);
  paintDispatcherNote(pen, game, viewWidth, viewHeight);
  paintFeatBanner(pen, game, viewWidth);
  paintAlertsAndMessage(pen, game, viewWidth, viewHeight);
  drawHelp(pen, game, viewWidth, viewHeight);
}
