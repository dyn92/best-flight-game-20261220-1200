// hud.js — instruments and overlays for Dawn Courier.
//
// Everything the pilot reads at a glance lives here:
//   * the lit gauge panel (airspeed, altimeter, artificial horizon,
//     compass, vertical speed) with fuel / hull / throttle bars,
//   * the ALT · SPD · HDG chips and the score card along the top,
//   * the mission card, objective arrow and landing guidance,
//   * flashing warnings and centre-screen messages,
//   * the title, pause and debrief screens.
//
// Pure drawing code: this module reads game state, never mutates it.
// Exports (unchanged API): formatTime, drawHud, drawTitle, drawDebrief,
// drawPause.

import { FEATS, KEYS_HELP, MISSIONS, SORTIES, WORLD, clamp, feet, headingDeg, knots, wrapAngle } from './config.js';
import { currentMission, objective } from './missions.js';
import { ISLANDS } from './world.js';

// Shared palette: warm instrument ink on dark brass-trimmed panels.
const INK = '#fff7dd';
const AMBER = '#ffd166';
const PANEL = 'rgba(18,28,36,0.88)';
const GOOD = '#37e08b';
const ALERT = '#ff8a70';

/** Begin a rounded-rectangle path (caller fills / strokes it). */
function rounded(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** One labelled readout chip in the top row (ALTITUDE / SPEED / HEADING). */
function chip(ctx, x, y, label, value, warn = false) {
  rounded(ctx, x, y, 128, 54, 10);
  ctx.fillStyle = warn ? 'rgba(140,35,24,0.92)' : PANEL;
  ctx.fill();
  ctx.strokeStyle = warn ? ALERT : 'rgba(255,209,102,0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // Faint top highlight so the chip reads as a lit glass plate.
  ctx.fillStyle = 'rgba(255,247,221,0.07)';
  ctx.fillRect(x + 8, y + 3, 112, 3);
  ctx.fillStyle = AMBER;
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(label, x + 12, y + 20);
  ctx.fillStyle = INK;
  ctx.font = 'bold 25px ui-monospace, Menlo, monospace';
  ctx.fillText(value, x + 12, y + 47);
}

/**
 * Draw one round instrument: brass bezel, clipped face (painted by
 * `drawFace(cx, cy, innerR)`), and the caption underneath.
 */
function gauge(ctx, cx, cy, r, label, drawFace) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#101a22';
  ctx.fill();
  ctx.strokeStyle = '#c9a86a';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, r - 5, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,209,102,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r - 4, 0, Math.PI * 2);
  ctx.clip();
  drawFace(cx, cy, r - 4);
  ctx.restore();
  ctx.fillStyle = AMBER;
  ctx.font = `bold ${Math.max(9, r * 0.24)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(label, cx, cy + r + 15);
}

/** A gauge needle pointing along `angle`, with a pale hub cap. */
function needle(ctx, cx, cy, r, angle, colour = AMBER) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(-r * 0.16, 0);
  ctx.lineTo(r * 0.82, 0);
  ctx.strokeStyle = colour;
  ctx.lineWidth = Math.max(2, r * 0.07);
  ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.1, 0, Math.PI * 2);
  ctx.fillStyle = '#e8e2d2';
  ctx.fill();
}

/** Evenly spaced tick marks; every fifth tick is longer and bolder. */
function ticks(ctx, cx, cy, r, count, from, to, colour = '#cfe3ea') {
  ctx.strokeStyle = colour;
  for (let i = 0; i < count; i++) {
    const a = from + ((to - from) * i) / (count - 1);
    const inner = i % 5 === 0 ? r * 0.76 : r * 0.86;
    ctx.lineWidth = i % 5 === 0 ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * r * 0.95, cy + Math.sin(a) * r * 0.95);
    ctx.stroke();
  }
}

/**
 * The bottom instrument panel: five gauges in a row, flanked by the
 * vertical fuel / hull / throttle bars. Slightly larger in cockpit view.
 */
function drawPanel(ctx, state, w, h) {
  const plane = state.plane;
  const cockpit = state.camera === 'cockpit';
  const panelW = Math.min(w * 0.62, cockpit ? 720 : 640);
  const panelH = cockpit ? 148 : 128;
  const x = (w - panelW) / 2;
  const y = h - panelH - 12;
  rounded(ctx, x, y, panelW, panelH, 18);
  const grad = ctx.createLinearGradient(0, y, 0, y + panelH);
  grad.addColorStop(0, 'rgba(38,52,64,0.94)');
  grad.addColorStop(1, 'rgba(14,22,30,0.96)');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(201,168,106,0.8)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Corner rivets, for that riveted-aluminium feel.
  ctx.fillStyle = '#c9a86a';
  for (const [rx, ry] of [[x + 14, y + 14], [x + panelW - 14, y + 14], [x + 14, y + panelH - 14], [x + panelW - 14, y + panelH - 14]]) {
    ctx.beginPath();
    ctx.arc(rx, ry, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  const cy = y + panelH / 2 - 8;
  const r = panelH * 0.36;
  const slots = [0.13, 0.315, 0.5, 0.685, 0.87].map((t) => x + panelW * t);

  // Airspeed: red stall band, green cruise arc, yellow caution arc.
  gauge(ctx, slots[0], cy, r, 'AIRSPEED KT', (cx, cyy, rr) => {
    const arc = (fromKt, toKt, colour) => {
      ctx.beginPath();
      ctx.arc(cx, cyy, rr * 0.88, Math.PI * 0.75 + (fromKt / 220) * Math.PI * 1.5,
        Math.PI * 0.75 + (toKt / 220) * Math.PI * 1.5);
      ctx.strokeStyle = colour;
      ctx.lineWidth = rr * 0.13;
      ctx.stroke();
    };
    arc(0, 52, '#c0392b');
    arc(52, 150, GOOD);
    arc(150, 205, AMBER);
    ticks(ctx, cx, cyy, rr, 23, Math.PI * 0.75, Math.PI * 2.25);
    needle(ctx, cx, cyy, rr, Math.PI * 0.75 + (clamp(knots(plane.speed), 0, 220) / 220) * Math.PI * 1.5);
  });

  // Altimeter: long needle = hundreds of feet, short needle = thousands,
  // digital readout underneath so the exact figure is never in doubt.
  gauge(ctx, slots[1], cy, r, 'ALTITUDE FT', (cx, cyy, rr) => {
    ticks(ctx, cx, cyy, rr, 50, -Math.PI / 2, Math.PI * 1.5);
    const altFt = feet(Math.max(0, plane.y));
    needle(ctx, cx, cyy, rr, -Math.PI / 2 + ((altFt % 1000) / 1000) * Math.PI * 2);
    needle(ctx, cx, cyy, rr * 0.62, -Math.PI / 2 + ((altFt % 10000) / 10000) * Math.PI * 2, INK);
    ctx.fillStyle = INK;
    ctx.font = `bold ${rr * 0.34}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(String(altFt), cx, cyy + rr * 0.62);
  });

  // Artificial horizon: sky/ground card rolls and pitches behind a fixed
  // amber aeroplane symbol.
  gauge(ctx, slots[2], cy, r, 'HORIZON', (cx, cyy, rr) => {
    ctx.save();
    ctx.translate(cx, cyy);
    ctx.rotate(-plane.bank);
    const pitchPx = plane.pitch * rr * 1.5;
    ctx.fillStyle = '#4a90c2';
    ctx.fillRect(-rr * 1.4, -rr * 1.4 + pitchPx, rr * 2.8, rr * 1.4);
    ctx.fillStyle = '#8a5a33';
    ctx.fillRect(-rr * 1.4, pitchPx, rr * 2.8, rr * 1.4);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-rr, pitchPx);
    ctx.lineTo(rr, pitchPx);
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = AMBER;
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(cx - rr * 0.62, cyy);
    ctx.lineTo(cx - rr * 0.2, cyy);
    ctx.lineTo(cx, cyy + rr * 0.14);
    ctx.lineTo(cx + rr * 0.2, cyy);
    ctx.lineTo(cx + rr * 0.62, cyy);
    ctx.stroke();
  });

  // Compass card rotates under a fixed lubber mark; heading in degrees
  // is printed in the middle.
  gauge(ctx, slots[3], cy, r, 'HEADING', (cx, cyy, rr) => {
    ctx.save();
    ctx.translate(cx, cyy);
    ctx.rotate(-plane.heading);
    ctx.fillStyle = INK;
    ctx.font = `bold ${rr * 0.42}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [label, a] of [['N', 0], ['E', Math.PI / 2], ['S', Math.PI], ['W', -Math.PI / 2]]) {
      ctx.save();
      ctx.rotate(a);
      ctx.fillStyle = label === 'N' ? ALERT : INK;
      ctx.fillText(label, 0, -rr * 0.68);
      ctx.restore();
    }
    ticks(ctx, 0, 0, rr, 36, 0, Math.PI * 2);
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(cx, cyy - rr * 0.98);
    ctx.lineTo(cx - rr * 0.14, cyy - rr * 0.72);
    ctx.lineTo(cx + rr * 0.14, cyy - rr * 0.72);
    ctx.closePath();
    ctx.fillStyle = AMBER;
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.font = `bold ${rr * 0.36}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(`${String(headingDeg(plane.heading)).padStart(3, '0')}°`, cx, cyy + rr * 0.3);
  });

  // Vertical speed in feet per minute; needle turns alert-red in a
  // dangerously fast descent.
  gauge(ctx, slots[4], cy, r, 'VERT SPEED', (cx, cyy, rr) => {
    ticks(ctx, cx, cyy, rr, 21, Math.PI * 0.75, Math.PI * 2.25);
    const fpm = clamp(plane.vy * 197, -2000, 2000);
    needle(ctx, cx, cyy, rr, Math.PI * 1.5 + (fpm / 2000) * Math.PI * 0.75,
      plane.vy < -9 ? ALERT : AMBER);
  });

  // Fuel, hull and throttle bars flanking the panel.
  const bar = (bx, label, value, colour) => {
    const bh = panelH - 34;
    const by = y + 12;
    rounded(ctx, bx, by, 26, bh, 7);
    ctx.fillStyle = 'rgba(10,18,24,0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(201,168,106,0.7)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    const fillH = (bh - 6) * clamp(value, 0, 1);
    rounded(ctx, bx + 3, by + bh - 3 - fillH, 20, fillH, 5);
    ctx.fillStyle = colour;
    ctx.fill();
    ctx.fillStyle = AMBER;
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, bx + 13, by + bh + 14);
  };
  bar(x - 40, 'FUEL', plane.fuel / (state.fuelCap || 100), plane.fuel < 22 ? '#ff5040' : '#ff9d2e');
  bar(x + panelW + 14, 'HULL', plane.hull / (state.hullCap || 100), plane.hull < 30 ? '#ff5040' : GOOD);
  bar(x + panelW + 48, 'THR', plane.throttle, AMBER);
}

/**
 * Top-of-screen layer: readout chips, score card, mission card with
 * progress pips, the objective arrow, and (on the landing job) the
 * centreline / sink-rate guidance bar.
 */
function drawTopHud(ctx, state, w, h) {
  const plane = state.plane;
  chip(ctx, 16, 14, 'ALTITUDE', `${feet(Math.max(0, plane.y))} FT`);
  chip(ctx, 156, 14, 'SPEED', `${knots(plane.speed)} KT`, plane.stalled);
  chip(ctx, 296, 14, 'HEADING', `${String(headingDeg(plane.heading)).padStart(3, '0')}°`);

  // Score card, top right.
  rounded(ctx, w - 216, 14, 200, 54, 10);
  ctx.fillStyle = PANEL;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = AMBER;
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`SORTIE ${state.level} · ${formatTime(state.time)}`, w - 204, 34);
  ctx.fillStyle = INK;
  ctx.font = 'bold 25px ui-monospace, Menlo, monospace';
  ctx.fillText(`${state.score.toLocaleString('en-US')} PTS`, w - 204, 61);

  // Mission card under the chips.
  const mission = currentMission(state.sortie);
  const obj = objective(state.sortie, plane);
  rounded(ctx, 16, 80, 408, 64, 12);
  ctx.fillStyle = 'rgba(18,28,36,0.78)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.4)';
  ctx.stroke();
  ctx.fillStyle = AMBER;
  ctx.font = 'bold 13px system-ui, sans-serif';
  const sortieInfo = SORTIES[(state.level - 1) % SORTIES.length];
  ctx.fillText(`JOB ${state.sortie.missionIndex + 1}/3 · ${mission.name} · ${sortieInfo.name}`, 30, 104);
  ctx.fillStyle = INK;
  ctx.font = 'bold 17px system-ui, sans-serif';
  ctx.fillText(obj.label, 30, 130);
  // Progress pips for the three jobs: done = green, current = amber.
  MISSIONS.forEach((m, i) => {
    ctx.beginPath();
    ctx.arc(392 - (2 - i) * 22, 98, 7, 0, Math.PI * 2);
    ctx.fillStyle = i < state.sortie.missionIndex ? GOOD
      : i === state.sortie.missionIndex ? AMBER : 'rgba(255,247,221,0.3)';
    ctx.fill();
    void m;
  });

  // Objective arrow and range, top centre. The arrow rotates relative
  // to the nose, so "up" always means "straight ahead".
  const rel = wrapAngle(obj.bearing - plane.heading);
  const ax = w / 2;
  const ay = 46;
  ctx.save();
  ctx.translate(ax, ay);
  ctx.rotate(rel);
  ctx.beginPath();
  ctx.moveTo(0, -20);
  ctx.lineTo(12, 12);
  ctx.lineTo(0, 5);
  ctx.lineTo(-12, 12);
  ctx.closePath();
  ctx.fillStyle = AMBER;
  ctx.fill();
  ctx.strokeStyle = 'rgba(18,28,36,0.8)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = INK;
  ctx.font = 'bold 16px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 5;
  ctx.fillText(`${Math.round(obj.distance)} m`, ax, ay + 42);
  ctx.shadowBlur = 0;

  // Landing guidance: a localizer bar for centreline offset plus the
  // sink rate; the dot turns green inside the touchdown window.
  if (mission.id === 'landing' && state.mode === 'play') {
    const offset = clamp((plane.x - WORLD.runway.x) / 160, -1, 1);
    const barW = 220;
    const bx = ax - barW / 2;
    const by = ay + 56;
    rounded(ctx, bx, by, barW, 14, 7);
    ctx.fillStyle = 'rgba(18,28,36,0.8)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,209,102,0.5)';
    ctx.stroke();
    ctx.fillStyle = GOOD;
    ctx.fillRect(ax - 14, by + 2, 28, 10);
    ctx.beginPath();
    ctx.arc(ax + offset * (barW / 2 - 10), by + 7, 7, 0, Math.PI * 2);
    ctx.fillStyle = Math.abs(offset) < 0.16 ? GOOD : AMBER;
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText(
      `CENTRELINE ${Math.abs(Math.round(plane.x - WORLD.runway.x))} m ${plane.x > WORLD.runway.x ? '◀' : '▶'} · SINK ${Math.round(-plane.vy * 197)} FT/MIN`,
      ax, by + 34,
    );
  }
  void h;
}

/** Seconds → "m:ss" clock text used by the score card and debrief. */
export function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Flashing warning banners (at most two at once) and the transient
 * centre-screen message set by main.js via `state.message`.
 */
function drawWarnings(ctx, state, w, h) {
  const plane = state.plane;
  const warnings = [];
  if (state.mode === 'play') {
    if (plane.stalled) warnings.push('⚠ STALL — NOSE DOWN, ADD POWER');
    if (plane.fuel <= 0) warnings.push('⚠ OUT OF FUEL — GLIDE!');
    else if (plane.fuel < 18) warnings.push('⚠ LOW FUEL');
    if (plane.hull < 30) warnings.push('⚠ HULL CRITICAL');
    if (state.clearance < 55 && plane.vy < -6) warnings.push('⚠ PULL UP');
  }
  warnings.slice(0, 2).forEach((text, i) => {
    // Blink: hide the banner for part of each cycle so it catches the eye.
    if (Math.sin(state.time * 7) < -0.25) return;
    ctx.font = 'bold 24px system-ui, sans-serif';
    const tw = ctx.measureText(text).width;
    rounded(ctx, (w - tw) / 2 - 18, h * 0.2 + i * 46, tw + 36, 38, 9);
    ctx.fillStyle = 'rgba(140,35,24,0.88)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.fillText(text, w / 2, h * 0.2 + i * 46 + 27);
  });

  if (state.message && state.time < state.messageUntil) {
    ctx.font = 'bold 30px Georgia, serif';
    const tw = ctx.measureText(state.message).width;
    rounded(ctx, (w - tw) / 2 - 24, h * 0.3, tw + 48, 52, 12);
    ctx.fillStyle = 'rgba(18,28,36,0.82)';
    ctx.fill();
    ctx.strokeStyle = AMBER;
    ctx.stroke();
    ctx.fillStyle = AMBER;
    ctx.textAlign = 'center';
    ctx.fillText(state.message, w / 2, h * 0.3 + 37);
  }
}

/**
 * Wind compass, top-left under the score: a small rose showing where the
 * wind blows toward relative to the nose, with its speed in knots. The
 * arrow is drawn in aircraft-relative space, so a headwind points down
 * the rose at the pilot and a tailwind pushes her up it — the two cases
 * that matter on final approach read at a glance.
 */
function drawWindCompass(ctx, state, w, h) {
  const wind = state.sortie.wind;
  const speed = Math.hypot(wind.x, wind.z);
  const cx = 74;
  const cy = 128;
  const r = 34;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(18,28,36,0.66)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.55)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // Cardinal ticks, rotated so the top of the rose is always the nose.
  ctx.fillStyle = 'rgba(255,247,221,0.85)';
  ctx.font = 'bold 10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  const labels = ['N', 'E', 'S', 'W'];
  for (let i = 0; i < 4; i++) {
    const worldAngle = (i * Math.PI) / 2;
    const rel = worldAngle - state.plane.heading;
    const lx = cx + Math.sin(rel) * (r - 9);
    const ly = cy - Math.cos(rel) * (r - 9) + 3;
    ctx.fillText(labels[i], lx, ly);
  }
  if (speed > 0.4) {
    // Wind vector in aircraft-relative space: rotate the world vector by
    // minus heading, then draw from the centre toward where it blows.
    const relAngle = Math.atan2(wind.x, wind.z) - state.plane.heading;
    const len = Math.min(r - 14, 8 + speed * 1.5);
    const tipX = cx + Math.sin(relAngle) * len;
    const tipY = cy - Math.cos(relAngle) * len;
    ctx.strokeStyle = '#7fd4ff';
    ctx.fillStyle = '#7fd4ff';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx - Math.sin(relAngle) * len * 0.45, cy + Math.cos(relAngle) * len * 0.45);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX - Math.sin(relAngle - 0.42) * 9, tipY + Math.cos(relAngle - 0.42) * 9);
    ctx.lineTo(tipX - Math.sin(relAngle + 0.42) * 9, tipY + Math.cos(relAngle + 0.42) * 9);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#fff7dd';
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.fillText(`WIND ${Math.round(speed * 1.944)} KT`, cx, cy + r + 16);
  ctx.restore();
}

/**
 * Vertical-speed tape on the right edge: climb above the centre mark,
 * sink below it, scaled to ±12 m/s with the needle easing through the
 * numbers. On final approach this is the gauge that keeps the flare
 * honest; in a storm it dances, which is its own warning.
 */
function drawVerticalSpeed(ctx, state, w, h) {
  const plane = state.plane;
  const x = w - 46;
  const cy = h * 0.46;
  const half = 92;
  const clamped = Math.max(-12, Math.min(12, plane.vy));
  ctx.save();
  rounded(ctx, x - 17, cy - half - 14, 34, half * 2 + 28, 9);
  ctx.fillStyle = 'rgba(18,28,36,0.62)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.4)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // Tick marks every 4 m/s, longer at the extremes.
  ctx.strokeStyle = 'rgba(255,247,221,0.6)';
  for (let v = -12; v <= 12; v += 4) {
    const ty = cy - (v / 12) * half;
    const tick = v === 0 ? 11 : 7;
    ctx.beginPath();
    ctx.moveTo(x - tick, ty);
    ctx.lineTo(x + tick, ty);
    ctx.stroke();
  }
  // The needle: a filled arrowhead riding the tape, green climbing,
  // amber sinking gently, red sinking like a stone.
  const ny = cy - (clamped / 12) * half;
  const colour = plane.vy >= 0 ? '#37e08b' : plane.vy >= -5 ? '#ffd166' : '#ff8a70';
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(x - 13, ny);
  ctx.lineTo(x + 3, ny - 7);
  ctx.lineTo(x + 3, ny + 7);
  ctx.closePath();
  ctx.fill();
  ctx.font = 'bold 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('VSI', x, cy - half - 22);
  ctx.fillStyle = '#fff7dd';
  ctx.fillText(`${plane.vy >= 0 ? '+' : ''}${plane.vy.toFixed(1)}`, x, cy + half + 26);
  ctx.restore();
}

/**
 * Weather note and fuel endurance, bottom-left above the panel: what the
 * sky is doing right now, and how many minutes the tank buys at the
 * current burn. Both are planning numbers, so they sit quiet and small
 * until they turn amber.
 */
function drawWeatherAndEndurance(ctx, state, w, h) {
  const plane = state.plane;
  ctx.save();
  ctx.textAlign = 'left';
  const note = state.weatherNote || '';
  if (note) {
    ctx.font = 'bold 13px system-ui, sans-serif';
    const tw = ctx.measureText(note).width;
    rounded(ctx, 14, h - 196, tw + 22, 26, 8);
    ctx.fillStyle = 'rgba(18,28,36,0.62)';
    ctx.fill();
    ctx.fillStyle = state.weather && state.weather.rain > 0.38 ? '#7fd4ff' : '#fff7dd';
    ctx.fillText(note, 25, h - 178);
  }
  const burnPerMinute = (0.16 + plane.throttle * 0.5) * 60;
  const minutes = burnPerMinute > 0 ? plane.fuel / burnPerMinute : 99;
  const label = plane.fuel <= 0
    ? 'TANK DRY — GLIDE HOME'
    : `ENDURANCE ${minutes.toFixed(1)} MIN AT THIS THROTTLE`;
  ctx.font = 'bold 12px system-ui, sans-serif';
  const tw = ctx.measureText(label).width;
  rounded(ctx, 14, h - 164, tw + 22, 24, 8);
  ctx.fillStyle = 'rgba(18,28,36,0.55)';
  ctx.fill();
  ctx.fillStyle = minutes < 1.2 ? '#ff8a70' : minutes < 2.5 ? '#ffd166' : 'rgba(255,247,221,0.9)';
  ctx.fillText(label, 25, h - 148);
  ctx.restore();
}

/**
 * Archipelago minimap, bottom-right above the panel: every island as a
 * soft blob, the cargo village and home strip marked, the ring course
 * as gold dots, and the courier as a white arrow that turns with her
 * heading. North is up, always — the compass rose beside it handles the
 * aircraft-relative reading, this one is for planning the route home.
 */
function drawMinimap(ctx, state, w, h) {
  const size = 148;
  const x0 = w - size - 16;
  const y0 = h - size - 178;
  // World window: the whole course, start lagoon to home island and a
  // margin of open sea on every side.
  const world = { minX: -2100, maxX: 2100, minZ: -1100, maxZ: 3600 };
  const sx = (x) => x0 + ((x - world.minX) / (world.maxX - world.minX)) * size;
  const sz = (z) => y0 + size - ((z - world.minZ) / (world.maxZ - world.minZ)) * size;
  ctx.save();
  rounded(ctx, x0 - 6, y0 - 6, size + 12, size + 12, 12);
  ctx.fillStyle = 'rgba(14, 52, 74, 0.78)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.45)';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.beginPath();
  ctx.rect(x0, y0, size, size);
  ctx.clip();
  // Islands: green discs sized by their radius, snow-peaked ones paler.
  for (const island of ISLANDS) {
    const r = (island.r / (world.maxX - world.minX)) * size;
    ctx.fillStyle = island.peak > 240 ? 'rgba(125, 150, 105, 0.95)' : 'rgba(88, 162, 76, 0.95)';
    ctx.beginPath();
    ctx.arc(sx(island.x), sz(island.z), r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(232, 207, 154, 0.8)';
    ctx.beginPath();
    ctx.arc(sx(island.x), sz(island.z), r * 0.82, 0, Math.PI * 2);
    ctx.globalAlpha = 0.35;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  // Storm cells as grey smudges, so the pilot can route around weather
  // instead of discovering it with the wing.
  if (state.weather) {
    for (const cell of state.weather.cells) {
      const r = (cell.radius / (world.maxX - world.minX)) * size;
      const grad = ctx.createRadialGradient(sx(cell.x), sz(cell.z), 0, sx(cell.x), sz(cell.z), r);
      grad.addColorStop(0, 'rgba(90, 105, 122, 0.75)');
      grad.addColorStop(1, 'rgba(90, 105, 122, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(sx(cell.x), sz(cell.z), r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Ring course: gold dots, threaded ones dimmed, the live one pulsing.
  state.sortie.rings.forEach((ring, i) => {
    const live = i === state.sortie.ringIndex && state.sortie.missionIndex === 0;
    ctx.fillStyle = ring.done ? 'rgba(255,209,102,0.3)' : '#ffd166';
    ctx.beginPath();
    ctx.arc(sx(ring.x), sz(ring.z), live ? 4 + Math.sin(state.time * 5) * 1.2 : 3, 0, Math.PI * 2);
    ctx.fill();
  });
  // Cargo village target and home strip.
  const ct = WORLD.cargoTarget;
  ctx.strokeStyle = '#ff8a70';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(sx(ct.x), sz(ct.z), 6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#ff8a70';
  ctx.beginPath();
  ctx.arc(sx(ct.x), sz(ct.z), 2, 0, Math.PI * 2);
  ctx.fill();
  const rw = WORLD.runway;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(sx(rw.x), sz(rw.z - rw.length / 2));
  ctx.lineTo(sx(rw.x), sz(rw.z + rw.length / 2));
  ctx.stroke();
  // The courier herself: a white arrow, nose toward her heading.
  const px = sx(state.plane.x);
  const py = sz(state.plane.z);
  const heading = state.plane.heading;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = 'rgba(18,28,36,0.8)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px + Math.sin(heading) * 8, py - Math.cos(heading) * 8);
  ctx.lineTo(px + Math.sin(heading + 2.5) * 6, py - Math.cos(heading + 2.5) * 6);
  ctx.lineTo(px + Math.sin(heading - 2.5) * 6, py - Math.cos(heading - 2.5) * 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.fillStyle = 'rgba(255,247,221,0.9)';
  ctx.font = 'bold 11px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('N ↑', x0 + size, y0 - 12);
  ctx.restore();
}

/**
 * Objective range chip under the wind compass: distance to the current
 * job in metres or kilometres, time to run at the present groundspeed,
 * and whether she is closing or opening. The arrow elsewhere says
 * "that way"; this chip says "how long", which is what fuel planning
 * and ring-run pacing actually need.
 */
function drawObjectiveRange(ctx, state, w, h) {
  if (state.mode !== 'play') return;
  const plane = state.plane;
  const obj = objective(state.sortie, plane);
  const dist = obj.distance;
  const distLabel = dist >= 1000
    ? `${(dist / 1000).toFixed(2)} KM`
    : `${Math.round(dist)} M`;
  // Closing speed along the bearing: groundspeed projected onto the
  // direction of the target, so a beam reach reads near zero honestly.
  const relBearing = wrapAngle(obj.bearing - plane.heading);
  const closing = Math.cos(relBearing) * plane.speed;
  const eta = closing > 4 ? dist / closing : null;
  const etaLabel = eta === null
    ? 'NOT CLOSING — TURN IN'
    : eta < 60
      ? `${Math.ceil(eta)} S TO RUN`
      : `${Math.floor(eta / 60)}:${String(Math.ceil(eta % 60)).padStart(2, '0')} TO RUN`;
  const lines = [
    `${obj.label}`,
    `${distLabel} · ${etaLabel}`,
  ];
  ctx.save();
  ctx.font = 'bold 12px system-ui, sans-serif';
  const tw = Math.max(...lines.map((line) => ctx.measureText(line).width));
  rounded(ctx, 14, 196, tw + 22, 46, 9);
  ctx.fillStyle = 'rgba(18,28,36,0.62)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.35)';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd166';
  ctx.fillText(lines[0], 25, 215);
  ctx.fillStyle = eta === null ? '#ff8a70' : '#fff7dd';
  ctx.fillText(lines[1], 25, 233);
  ctx.restore();
}

/**
 * Sortie briefing card: the dispatcher's one line of context, shown for
 * the first seconds of a sortie under the mission card, then gone. It
 * fades rather than vanishing, so it never startles mid-ring.
 */
function drawBriefing(ctx, state, w, h) {
  if (!state.briefing || state.mode !== 'play') return;
  const remaining = (state.briefingUntil || 0) - state.time;
  if (remaining <= 0) return;
  const alpha = Math.min(1, remaining / 1.6);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = 'italic 16px Georgia, serif';
  const tw = ctx.measureText(state.briefing).width;
  rounded(ctx, (w - tw) / 2 - 20, h * 0.155, tw + 40, 36, 10);
  ctx.fillStyle = 'rgba(18,28,36,0.66)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.4)';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.fillStyle = '#fff7dd';
  ctx.textAlign = 'center';
  ctx.fillText(state.briefing, w / 2, h * 0.155 + 24);
  ctx.restore();
}

/**
 * Feat toast: when a feat is earned mid-flight it slides in from the
 * right edge with its name and points, holds, then slides away. The
 * centre message stays free for mission calls; feats get their own
 * corner so a DEAD-EYE never hides a STALL warning.
 */
function drawFeatToast(ctx, state, w, h) {
  const toast = state.featToast;
  if (!toast) return;
  const age = state.time - toast.at;
  if (age < 0 || age > 3.6) return;
  // Slide in over 0.35 s, hold, slide out over the last 0.5 s.
  const slide = age < 0.35
    ? age / 0.35
    : age > 3.1
      ? Math.max(0, (3.6 - age) / 0.5)
      : 1;
  const ease = 1 - Math.pow(1 - slide, 3);
  const boxW = 252;
  const x = w - (boxW + 18) * ease;
  const y = 118;
  ctx.save();
  ctx.globalAlpha = Math.min(1, slide * 1.6);
  rounded(ctx, x, y, boxW, 58, 11);
  ctx.fillStyle = 'rgba(24, 38, 30, 0.9)';
  ctx.fill();
  ctx.strokeStyle = '#37e08b';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // Medal disc with a star.
  ctx.fillStyle = '#ffd166';
  ctx.beginPath();
  ctx.arc(x + 32, y + 29, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8a5a12';
  ctx.font = 'bold 19px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('★', x + 32, y + 36);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#37e08b';
  ctx.font = 'bold 11px system-ui, sans-serif';
  ctx.fillText('FEAT EARNED', x + 60, y + 22);
  ctx.fillStyle = '#fff7dd';
  ctx.font = 'bold 17px Georgia, serif';
  ctx.fillText(toast.name, x + 60, y + 44);
  ctx.fillStyle = '#ffd166';
  ctx.font = 'bold 14px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('+250', x + boxW - 14, y + 36);
  ctx.restore();
}

/**
 * Controls overlay, toggled with H: every key on one card, plus the
 * three jobs in order, for a pilot who joined mid-season. It dims the
 * world but never pauses it — reading the card in a storm is its own
 * lesson, and P is right there beside H.
 */
export function drawHelp(ctx, state, w, h) {
  if (!state.helpOpen) return;
  ctx.save();
  ctx.fillStyle = 'rgba(10,18,26,0.62)';
  ctx.fillRect(0, 0, w, h);
  const cardW = 460;
  const cardH = 430;
  const x = (w - cardW) / 2;
  const y = (h - cardH) / 2;
  rounded(ctx, x, y, cardW, cardH, 16);
  ctx.fillStyle = 'rgba(18,28,36,0.96)';
  ctx.fill();
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = AMBER;
  ctx.font = 'bold 26px Georgia, serif';
  ctx.fillText('DAWN COURIER — CONTROLS', w / 2, y + 44);
  ctx.font = '15px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,247,221,0.88)';
  ctx.fillText('Thread the rings · drop the crate · bring her home', w / 2, y + 72);
  let rowY = y + 112;
  for (const [keys, action] of KEYS_HELP) {
    ctx.textAlign = 'right';
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.fillStyle = '#7fd4ff';
    ctx.fillText(keys, w / 2 - 18, rowY);
    ctx.textAlign = 'left';
    ctx.font = '15px system-ui, sans-serif';
    ctx.fillStyle = '#fff7dd';
    ctx.fillText(action, w / 2 + 18, rowY);
    rowY += 27;
  }
  ctx.textAlign = 'center';
  ctx.font = 'italic 14px Georgia, serif';
  ctx.fillStyle = 'rgba(255,247,221,0.75)';
  ctx.fillText('H closes this card · P pauses · M mutes', w / 2, y + cardH - 24);
  ctx.restore();
}

/** Full in-flight HUD: top layer, instrument panel, then warnings. */
export function drawHud(ctx, state, w, h) {
  drawTopHud(ctx, state, w, h);
  drawPanel(ctx, state, w, h);
  drawWindCompass(ctx, state, w, h);
  drawObjectiveRange(ctx, state, w, h);
  drawVerticalSpeed(ctx, state, w, h);
  drawWeatherAndEndurance(ctx, state, w, h);
  drawMinimap(ctx, state, w, h);
  drawBriefing(ctx, state, w, h);
  drawFeatToast(ctx, state, w, h);
  drawWarnings(ctx, state, w, h);
  drawHelp(ctx, state, w, h);
}

/**
 * Title screen over the attract-mode flight: masthead, the three jobs,
 * key help, best score and the pulsing take-off button.
 */
export function drawTitle(ctx, state, w, h) {
  // Left-to-right scrim so text stays readable over the dawn sky.
  const grad = ctx.createLinearGradient(0, 0, w * 0.72, 0);
  grad.addColorStop(0, 'rgba(12,24,34,0.88)');
  grad.addColorStop(0.75, 'rgba(12,24,34,0.55)');
  grad.addColorStop(1, 'rgba(12,24,34,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.textAlign = 'left';
  ctx.fillStyle = AMBER;
  ctx.font = 'bold 17px system-ui, sans-serif';
  ctx.fillText('✈  THE ARCHIPELAGO COURIER SERVICE', 54, 74);
  ctx.fillStyle = INK;
  ctx.font = 'bold 76px Georgia, serif';
  ctx.fillText('DAWN COURIER', 50, 148);
  ctx.font = 'italic 23px Georgia, serif';
  ctx.fillStyle = '#f3d9ae';
  ctx.fillText('Thread the rings. Drop the crate. Bring her home.', 54, 188);
  ctx.font = 'bold 16px system-ui, sans-serif';
  ctx.fillStyle = AMBER;
  ctx.fillText('9-sortie campaign · storm fronts · refits between landings · 6 feats', 54, 214);

  // The three jobs of every sortie, as numbered cards.
  MISSIONS.forEach((mission, i) => {
    const y = 238 + i * 74;
    rounded(ctx, 54, y, 520, 62, 12);
    ctx.fillStyle = 'rgba(255,247,221,0.1)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,209,102,0.45)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(88, y + 31, 19, 0, Math.PI * 2);
    ctx.fillStyle = AMBER;
    ctx.fill();
    ctx.fillStyle = '#26313a';
    ctx.font = 'bold 19px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(i + 1), 88, y + 38);
    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = 'bold 19px system-ui, sans-serif';
    ctx.fillText(mission.name, 122, y + 27);
    ctx.font = '15px system-ui, sans-serif';
    ctx.fillStyle = '#d8e4e8';
    ctx.fillText(mission.brief, 122, y + 49);
  });

  // Two-column key help.
  ctx.font = '15px system-ui, sans-serif';
  KEYS_HELP.slice(0, 6).forEach(([key, what], i) => {
    const x = 54 + (i % 2) * 272;
    const y = 472 + Math.floor(i / 2) * 30;
    ctx.fillStyle = AMBER;
    ctx.font = 'bold 14px ui-monospace, monospace';
    ctx.fillText(key, x, y);
    ctx.fillStyle = '#e8eef0';
    ctx.font = '14px system-ui, sans-serif';
    ctx.fillText(what, x + 134, y);
  });

  // Pulsing call to action.
  const pulse = 0.75 + Math.sin(state.time * 3.2) * 0.25;
  rounded(ctx, 54, h - 104, 420, 58, 14);
  ctx.fillStyle = `rgba(228,87,46,${pulse})`;
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 24px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('▶  TAKE OFF — ENTER OR CLICK', 264, h - 67);
  ctx.textAlign = 'left';
  if (state.best > 0) {
    ctx.fillStyle = '#f3d9ae';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.fillText(`Best score so far: ${state.best.toLocaleString('en-US')} pts`, 54, h - 122);
  }
  if (state.logbookLine) {
    ctx.fillStyle = 'rgba(255,247,221,0.85)';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText(state.logbookLine, 54, h - 142);
  }
}

/**
 * End-of-sortie card: stars and refit choices on a win, the reason and
 * a retry prompt on a loss, sortie stats either way.
 */
export function drawDebrief(ctx, state, w, h) {
  ctx.fillStyle = 'rgba(10,18,26,0.55)';
  ctx.fillRect(0, 0, w, h);
  const won = state.mode === 'won';
  const cardW = 600;
  const cardH = won ? 566 : 470;
  const x = (w - cardW) / 2;
  const y = (h - cardH) / 2;
  rounded(ctx, x, y, cardW, cardH, 20);
  ctx.fillStyle = 'rgba(18,28,36,0.95)';
  ctx.fill();
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = won ? AMBER : ALERT;
  ctx.font = 'bold 44px Georgia, serif';
  ctx.fillText(won ? 'SORTIE COMPLETE!' : 'DOWN IN THE ARCHIPELAGO', w / 2, y + 66);
  ctx.font = 'italic 19px Georgia, serif';
  ctx.fillStyle = '#d8e4e8';
  ctx.fillText(state.endReason || '', w / 2, y + 98);

  if (won) {
    const stars = state.stars;
    ctx.font = '52px Georgia, serif';
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i < stars ? AMBER : 'rgba(255,247,221,0.25)';
      ctx.fillText('★', w / 2 + (i - 1) * 72, y + 162);
    }
  }

  const stats = state.sortie.stats;
  const rows = [
    ['Rings threaded', `${stats.rings} (${stats.centreHits} dead-centre)`],
    ['Cargo drop', stats.cargoScore ? `${stats.cargoScore} pts` : 'missed'],
    ['Landing', stats.landingScore ? `${stats.landingScore} pts` : '—'],
    ['Time aloft', formatTime(state.time)],
    ['Fuel remaining', `${Math.round(state.plane.fuel)}%`],
    ['Hull remaining', `${Math.round(state.plane.hull)}%`],
    ['Weather flown', state.weatherNote || 'calm dawn'],
    ['Season logbook', state.logbookLine
      ? state.logbookLine.replace('LOGBOOK: ', '')
      : 'first season'],
  ];
  ctx.font = '19px system-ui, sans-serif';
  rows.forEach(([label, value], i) => {
    const ry = y + 192 + i * 29;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#b9cdd4';
    ctx.fillText(label, x + 70, ry);
    ctx.textAlign = 'right';
    ctx.fillStyle = INK;
    ctx.font = 'bold 19px system-ui, sans-serif';
    ctx.fillText(value, x + cardW - 70, ry);
    ctx.font = '19px system-ui, sans-serif';
  });

  // Feats earned this sortie, plus lifetime progress in the log.
  if (state.sortieFeats && state.sortieFeats.length) {
    ctx.textAlign = 'center';
    ctx.fillStyle = GOOD;
    ctx.font = 'bold 16px system-ui, sans-serif';
    const names = state.sortieFeats
      .map((id) => FEATS.find((f) => f.id === id)?.name || id)
      .join(' · ');
    ctx.fillText(`FEATS: ${names}  (${state.feats.length}/${FEATS.length} in the log)`, w / 2, y + 448);
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = AMBER;
  ctx.font = 'bold 34px ui-monospace, monospace';
  ctx.fillText(`${state.score.toLocaleString('en-US')} PTS`, w / 2, y + cardH - (won ? 118 : 62));
  if (won && state.refitChoices && state.refitChoices.length) {
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.fillStyle = INK;
    ctx.fillText(`Choose a refit for sortie ${state.level + 1}:`, w / 2, y + cardH - 86);
    ctx.font = '15px system-ui, sans-serif';
    state.refitChoices.forEach((refit, i) => {
      ctx.fillStyle = AMBER;
      ctx.fillText(
        `${i + 1}  ${refit.name} — ${refit.desc}`,
        w / 2, y + cardH - 60 + i * 22,
      );
    });
  } else {
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 19px system-ui, sans-serif';
    ctx.fillText('ENTER — fly again', w / 2, y + cardH - 26);
  }
}

/** Pause overlay: dim the scene and remind the pilot of the keys. */
export function drawPause(ctx, w, h) {
  ctx.fillStyle = 'rgba(10,18,26,0.5)';
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.fillStyle = INK;
  ctx.font = 'bold 52px Georgia, serif';
  ctx.fillText('PAUSED', w / 2, h / 2 - 10);
  ctx.font = '20px system-ui, sans-serif';
  ctx.fillStyle = '#d8e4e8';
  ctx.fillText('P or ESC to keep flying · C camera · M mute', w / 2, h / 2 + 34);
}
