// main.js — Dawn Courier's game loop and state machine.
//
// Modes: title (attract flight) → play (the three jobs of a sortie:
// rings, cargo drop, landing) → won / lost (debrief) → next sortie,
// with pause available while flying. This module wires input, flight
// physics, missions, rendering, HUD and sound together; the rules
// themselves live in flight.js and missions.js, the drawing in
// render.js and hud.js.

import { FEATS, REFITS, SCORE, SORTIES, clamp, lerp, wrapAngle } from './config.js';
import {
  damage, groundContact, landingVerdict, newPlane, stepPlane,
} from './flight.js';
import { createInput } from './input.js';
import {
  buildSortie, checkRing, currentMission, dropCrate, objective,
  stepCrate, stepDrones,
} from './missions.js';
import { renderScene } from './render.js';
import { drawDebrief, drawHud, drawPause, drawTitle } from './hud.js';
import { createAudio } from './audio.js';
import { scatterWorld, heightAt } from './world.js';
import { stageShot } from './shots.js';
import {
  createWeather, stepWeather, drawRain, drawLightning, weatherReport,
} from './weather.js';
import { createBirds, stepBirds } from './birds.js';
import { createBoats, stepBoats } from './scenery.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusLine = document.getElementById('status');
const audio = createAudio();

// Canvas sizing: CSS pixels for layout, device pixels (capped at 1.5x
// for performance) for the backing store.
let w = 1280;
let h = 720;
function resize() {
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  w = window.innerWidth;
  h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

// Best score persistence; storage failures (private mode) are harmless.
function loadBest() {
  try {
    return Number(localStorage.getItem('dawn-courier-best')) || 0;
  } catch {
    return 0;
  }
}
function saveBest(value) {
  try {
    localStorage.setItem('dawn-courier-best', String(value));
  } catch {
    // Private mode: the best score simply does not persist.
  }
}

// The courier's logbook: one line per finished sortie, kept across
// visits. It is the campaign's memory — which sorties were flown, how
// they ended, and the best score each one earned — shown on the title
// screen so a returning pilot sees the season so far.
const LOGBOOK_KEY = 'dawn-courier-logbook';
function loadLogbook() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOGBOOK_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.slice(-18) : [];
  } catch {
    return [];
  }
}
function recordLogbook(entry) {
  const book = loadLogbook();
  const existing = book.findIndex((row) => row.level === entry.level);
  if (existing >= 0) {
    const row = book[existing];
    row.flights += 1;
    row.best = Math.max(row.best, entry.score);
    row.won = row.won || entry.won;
    row.stars = Math.max(row.stars, entry.stars);
    row.lastNote = entry.note;
  } else {
    book.push({ ...entry, flights: 1, best: entry.score });
  }
  try {
    localStorage.setItem(LOGBOOK_KEY, JSON.stringify(book.slice(-18)));
  } catch {
    // Private mode: the logbook lives for this visit only.
  }
  return book;
}
function logbookSummary(book) {
  if (!book.length) return 'LOGBOOK EMPTY — FIRST SEASON';
  const won = book.filter((row) => row.won).length;
  const stars = book.reduce((sum, row) => sum + (row.stars || 0), 0);
  const flights = book.reduce((sum, row) => sum + (row.flights || 1), 0);
  return `LOGBOOK: ${won}/${book.length} SORTIES HOME · ${stars} STARS · ${flights} FLIGHTS`;
}

/**
 * Fresh game state for one sortie. Refits raise the fuel / hull caps;
 * feats and score carry across the campaign.
 */
function newState(level, score, refits = {}, feats = []) {
  const plane = newPlane();
  plane.fuel = 100 + (refits.tank || 0) * 25;
  plane.hull = 100 + (refits.hull || 0) * 20;
  return {
    mode: 'title', // title | play | pause | won | lost
    level,
    score,
    best: loadBest(),
    logbook: loadLogbook(),
    logbookLine: logbookSummary(loadLogbook()),
    time: 0,
    plane,
    refits,
    feats,
    sortieFeats: [],
    refitChoices: [],
    fuelCap: plane.fuel,
    hullCap: plane.hull,
    sortie: buildSortie(level, refits),
    scatter: scatterWorld(level),
    weather: createWeather(level),
    birds: createBirds(level),
    boats: createBoats(),
    weatherNote: '',
    thunderTimer: 0,
    camera: 'chase',
    camHeading: plane.heading,
    camPitch: -0.04,
    stick: { pitch: 0, bank: 0 },
    particles: [],
    message: '',
    messageUntil: 0,
    clearance: 300,
    stars: 0,
    endReason: '',
    endTimer: 0,
    frozen: false,
    alarmTimer: 0,
    exhaustTimer: 0,
  };
}

let state = newState(1, 0);

/** Show a centre-screen message (and mirror it to the status line). */
function say(message, seconds = 2.6) {
  state.message = message;
  state.messageUntil = state.time + seconds;
  statusLine.textContent = message;
}

/** Spray a burst of short-lived particles (impacts, pickups, confetti). */
function burst(x, y, z, colour, count = 26, speed = 26) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const up = Math.random() * 0.9;
    state.particles.push({
      x, y, z,
      vx: Math.cos(a) * speed * Math.random(),
      vy: up * speed,
      vz: Math.sin(a) * speed * Math.random(),
      life: 1,
      size: 0.7 + Math.random() * 0.9,
      colour,
    });
  }
}

/** Begin a sortie, keeping the player's chosen camera view. */
function startSortie(level, score, refits = state.refits, feats = state.feats) {
  const camera = state.camera;
  state = newState(level, score, refits, feats);
  state.camera = camera;
  state.mode = 'play';
  const sortieInfo = SORTIES[(level - 1) % SORTIES.length];
  say(`SORTIE ${level} · ${sortieInfo.name} — ${sortieInfo.weather}!`, 3.4);
  state.briefing = sortieInfo.briefing || '';
  state.briefingUntil = state.time + 7;
}

/** Award a feat once per campaign: +250 points and a banner. */
function earnFeat(id) {
  if (state.feats.includes(id)) return;
  state.feats.push(id);
  state.sortieFeats.push(id);
  state.score += 250;
  const feat = FEATS.find((f) => f.id === id);
  state.featToast = { name: feat.name, at: state.time };
  audio.pickup();
}

/**
 * Close out a sortie: stars and end-of-sortie feats on a win, refit
 * choices for the next sortie, best-score bookkeeping either way.
 */
function finishSortie(won, reason) {
  state.mode = won ? 'won' : 'lost';
  state.endReason = reason;
  if (won) {
    const stats = state.sortie.stats;
    state.stars =
      1 + (stats.cargoScore >= 450 ? 1 : 0) + (state.plane.hull >= 70 ? 1 : 0);
    if (state.plane.hull >= 95) earnFeat('untouchable');
    if (state.plane.fuel >= state.fuelCap / 2) earnFeat('miser');
    if (state.sortie.storm) earnFeat('stormrider');
    state.refitChoices = [0, 1, 2].map((i) => REFITS[(state.level + i) % REFITS.length]);
    audio.fanfare();
  } else {
    audio.thud();
  }
  if (state.score > state.best) {
    state.best = state.score;
    saveBest(state.best);
  }
  state.logbook = recordLogbook({
    level: state.level,
    won,
    stars: state.stars || 0,
    score: state.score,
    note: state.landingNote || state.weatherNote || '',
  });
  state.logbookLine = logbookSummary(state.logbook);
  statusLine.textContent = reason;
}

// Input callbacks: each one is a small mode transition or action.
const input = createInput(canvas, {
  onDrop() {
    if (state.mode !== 'play') return;
    if (dropCrate(state.sortie, state.plane)) {
      audio.drop();
      say('CRATE AWAY!', 2.2);
    } else if (currentMission(state.sortie).id !== 'cargo') {
      say('THE CRATE STAYS PUT UNTIL JOB 2', 2);
    }
  },
  onConfirm() {
    audio.unlock();
    if (state.mode === 'title') startSortie(1, 0, {}, []);
    else if (state.mode === 'won') startSortie(state.level + 1, state.score);
    else if (state.mode === 'lost') startSortie(1, 0, {}, []);
  },
  onNumber(n) {
    // Number keys pick a refit on the debrief screen.
    if (state.mode !== 'won' || !state.refitChoices[n - 1]) return;
    audio.unlock();
    const refit = state.refitChoices[n - 1];
    const refits = { ...state.refits, [refit.id]: (state.refits[refit.id] || 0) + 1 };
    startSortie(state.level + 1, state.score, refits, state.feats);
    say(`REFIT FITTED: ${refit.name}`, 3);
  },
  onCamera() {
    state.camera = state.camera === 'chase' ? 'cockpit' : 'chase';
    say(state.camera === 'cockpit' ? 'COCKPIT VIEW' : 'CHASE VIEW', 1.4);
  },
  onPause() {
    if (state.mode === 'play') state.mode = 'pause';
    else if (state.mode === 'pause') state.mode = 'play';
  },
  onMute() {
    audio.unlock();
    say(audio.setMuted(!audio.isMuted()) ? 'SOUND OFF' : 'SOUND ON', 1.2);
  },
  onHelp() {
    state.helpOpen = !state.helpOpen;
  },
  onGesture() {
    audio.unlock();
    if (state.mode === 'title') startSortie(1, 0, {}, []);
  },
});

// Touch / mouse buttons beside the panel.
const bindHold = (id, on, off) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); audio.unlock(); on(); });
  el.addEventListener('pointerup', off);
  el.addEventListener('pointerleave', off);
};
bindHold('thr-up', () => { input.state.touchThrottle = 1; }, () => { input.state.touchThrottle = 0; });
bindHold('thr-down', () => { input.state.touchThrottle = -1; }, () => { input.state.touchThrottle = 0; });
document.getElementById('drop-btn')?.addEventListener('click', () => {
  audio.unlock();
  if (state.mode === 'title') startSortie(1, 0, {}, []);
  else if (dropCrate(state.sortie, state.plane)) {
    audio.drop();
    say('CRATE AWAY!', 2.2);
  }
});

/**
 * Proximity interactions while flying: drone and balloon strikes cost
 * hull (with damage() enforcing a brief grace period), pickups grant
 * fuel, repairs or star points.
 */
function collisions(dt) {
  const plane = state.plane;
  const sortie = state.sortie;
  for (const drone of sortie.drones) {
    const dist = Math.hypot(drone.x - plane.x, drone.y - plane.y, drone.z - plane.z);
    if (dist < 30 && damage(plane, 22)) {
      burst(plane.x, plane.y, plane.z, '#ff8a70', 30, 34);
      audio.thud();
      say('DRONE STRIKE! HULL −22', 2.4);
    }
  }
  for (const balloon of sortie.balloons) {
    const dist = Math.hypot(balloon.x - plane.x, balloon.y - plane.y, balloon.z - plane.z);
    if (dist < balloon.r + 12 && damage(plane, 14)) {
      burst(balloon.x, balloon.y, balloon.z, balloon.hue, 34, 30);
      audio.thud();
      say('BALLOON BURST ON THE WING! HULL −14', 2.4);
      balloon.y = -500; // gone
    }
  }
  for (const pickup of sortie.pickups) {
    if (pickup.taken) continue;
    const dist = Math.hypot(pickup.x - plane.x, pickup.y - plane.y, pickup.z - plane.z);
    if (dist > 42) continue;
    pickup.taken = true;
    audio.pickup();
    if (pickup.kind === 'fuel') {
      plane.fuel = clamp(plane.fuel + 38, 0, state.fuelCap);
      state.score += SCORE.pickup;
      say('FUEL +38 — THE COURIER DRINKS DEEP', 2.4);
      burst(pickup.x, pickup.y, pickup.z, '#ff9d2e', 22, 22);
    } else if (pickup.kind === 'repair') {
      plane.hull = clamp(plane.hull + 32, 0, state.hullCap);
      state.score += SCORE.pickup;
      say('REPAIR KIT — HULL +32', 2.4);
      burst(pickup.x, pickup.y, pickup.z, '#37e08b', 22, 22);
    } else {
      state.score += SCORE.star;
      say(`GOLDEN STAR +${SCORE.star}`, 2.4);
      burst(pickup.x, pickup.y, pickup.z, '#ffd166', 30, 26);
    }
  }
  void dt;
}

/** Advance the world by dt seconds (already clamped by the frame loop). */
function update(dt) {
  const plane = state.plane;
  const sortie = state.sortie;
  state.time += dt;
  stepDrones(sortie, state.time);
  stepBirds(state.birds, plane, dt);
  stepBoats(state.boats, dt);
  for (const cloud of state.scatter.clouds) {
    cloud.x += cloud.drift * dt;
    if (cloud.x > 2900) cloud.x = -2900;
  }

  if (state.mode === 'title') {
    // Attract mode: she flies herself gently toward the first ring,
    // then loops back to the start of the run.
    const obj = objective(sortie, plane);
    const turn = clamp(wrapAngle(obj.bearing - plane.heading), -0.5, 0.5);
    const stick = { pitch: clamp((340 - plane.y) / 220, -0.4, 0.4), bank: turn * 1.4, throttleDelta: 0, brake: false };
    state.stick = stick;
    plane.throttle = 0.6;
    plane.fuel = 100;
    stepPlane(plane, stick, dt, { x: 0, z: 0 });
    if (plane.z > 900) {
      Object.assign(plane, { x: 0, y: 330, z: -700, heading: 0, bank: 0, pitch: 0.02 });
    }
  } else if (state.mode === 'play') {
    const stick = input.read(dt);
    state.stick = stick;
    const prev = { x: plane.x, y: plane.y, z: plane.z };
    const gust = sortie.gust ? Math.sin(state.time * 0.7) * sortie.gust : 0;
    // Living weather: storm cells add turbulence on top of the steady
    // wind, and the report line tells the pilot what she is in.
    const turb = stepWeather(state.weather, plane, dt);
    state.weatherNote = weatherReport(state.weather);
    if (audio.rain) audio.rain(state.weather.rain);
    if (state.weather.flash > 0.7 && state.thunderTimer <= 0) {
      state.thunderTimer = 6;
      if (audio.thunder) audio.thunder(state.weather.rain);
    }
    state.thunderTimer = Math.max(0, state.thunderTimer - dt);
    stepPlane(plane, stick, dt, {
      x: sortie.wind.x + gust + turb.x,
      z: sortie.wind.z + gust * 0.4 + turb.z,
    });
    // Turbulent lift is applied after the flight step so the wing's own
    // sink model stays honest; the shove is small and always temporary.
    if (!plane.landed) plane.y += turb.lift * dt;
    // Tuned-engine refit: extra pace when the throttle is well open.
    if (state.refits.engine && plane.throttle > 0.55 && !plane.landed) {
      plane.speed = Math.min(plane.speed + state.refits.engine * 3.2 * dt, 112 + state.refits.engine * 5);
    }

    // Job 1: threading rings (centre hits pay a bonus).
    const ringPoints = checkRing(sortie, plane, prev);
    if (ringPoints > 0) {
      state.score += ringPoints;
      const centre = ringPoints > SCORE.ring + SCORE.ringCentreBonus * 0.6;
      audio.ring(centre);
      const ring = sortie.rings[sortie.ringIndex - 1];
      burst(ring.x, ring.y, ring.z, '#ffd166', 30, 30);
      if (sortie.stats.centreHits >= 3) earnFeat('deadeye');
      say(
        currentMission(sortie).id === 'cargo'
          ? 'ALL RINGS THREADED — TO THE VILLAGE!'
          : `${centre ? 'DEAD CENTRE! ' : ''}RING +${ringPoints}`,
        2.4,
      );
    }

    // Job 2: the falling crate scores when it lands.
    const cargoScore = stepCrate(sortie, dt);
    if (cargoScore !== null) {
      state.score += cargoScore;
      if (cargoScore >= SCORE.cargoBullseye) {
        say('BULLSEYE! THE VILLAGE CHEERS', 3);
        audio.fanfare();
        earnFeat('bullseye');
      } else if (cargoScore > 0) {
        say(`CRATE DELIVERED +${cargoScore} — NOW LAND AT HOME`, 3);
        audio.pickup();
      } else {
        say('THE CRATE IS IN THE SEA… LAND AT HOME ANYWAY', 3);
      }
      if (sortie.crate) burst(sortie.crate.x, sortie.crate.y + 8, sortie.crate.z, '#f7efe0', 20, 18);
    }

    collisions(dt);

    // Ground contact: clean landing, rough arrival, or a crash. Only
    // the landing job ends the sortie; earlier touchdowns can take
    // off again (with a splash of fuel if they were gentle).
    const contact = groundContact(plane);
    state.clearance = contact.clearance;
    if (!plane.landed && contact.kind === 'landed') {
      // Capture the verdict before pitch/bank are levelled for rollout.
      state.landingNote = landingVerdict(plane, sortie.wind);
      plane.landed = true;
      plane.y = contact.ground + 3;
      plane.pitch = 0;
      plane.bank = 0;
      if (currentMission(sortie).id === 'landing') {
        const points = SCORE.landing + (contact.smooth ? SCORE.smoothLanding : 0)
          + SCORE.levelClear + Math.round(plane.fuel) * 2;
        sortie.stats.landingScore = points;
        state.score += points;
        state.endTimer = 1.6;
        say(contact.smooth ? 'A GREASER! WELCOME HOME' : 'DOWN SAFE — WELCOME HOME', 3);
        audio.fanfare();
        if (contact.smooth) earnFeat('greaser');
      } else {
        say('DOWN EARLY — JOBS UNFINISHED. FULL THROTTLE TO TAKE OFF AGAIN', 3.4);
        plane.fuel = clamp(plane.fuel + 25, 0, 100);
      }
    } else if (!plane.landed && contact.kind === 'rough') {
      plane.landed = true;
      plane.y = contact.ground + 3;
      plane.hull = clamp(plane.hull - 18, 0, 100);
      plane.shake = 1;
      audio.thud();
      burst(plane.x, plane.y + 4, plane.z, '#c9b183', 36, 30);
      if (currentMission(sortie).id === 'landing' && plane.hull > 0) {
        const points = contact.offStrip ? Math.round(SCORE.landing / 2) : SCORE.landing;
        sortie.stats.landingScore = points;
        state.score += points;
        state.endTimer = 1.6;
        say(contact.offStrip ? 'DOWN IN THE GRASS BESIDE THE STRIP — HOME, BENT' : 'A ROUGH ARRIVAL, BUT HOME', 3);
      } else {
        say('ROUGH TOUCHDOWN — HULL −18. FULL THROTTLE TO GO AGAIN', 3.2);
      }
    } else if (!plane.landed && contact.kind === 'crashed') {
      burst(plane.x, plane.y + 6, plane.z, '#ff8a70', 60, 46);
      burst(plane.x, plane.y + 6, plane.z, '#39424c', 40, 30);
      finishSortie(false, contact.reason);
    }

    // Brief roll-out after the final landing, then the debrief.
    if (plane.landed && state.endTimer > 0) {
      state.endTimer -= dt;
      if (state.endTimer <= 0 && state.mode === 'play') {
        const note = state.landingNote ? ` She ${state.landingNote}.` : '';
        const sky = state.weatherNote ? ` Weather: ${state.weatherNote.toLowerCase()}.` : '';
        finishSortie(true, `The mail is delivered and the courier is home for tea.${note}${sky}`);
      }
    }
    // Taking off again after an early or rough touchdown.
    if (plane.landed && state.endTimer <= 0 && plane.throttle > 0.82 && stick.pitch > 0.2) {
      plane.landed = false;
      plane.speed = Math.max(plane.speed, 34);
      plane.y += 6;
      say('AIRBORNE AGAIN — FINISH THE JOBS', 2.4);
    }
    if (plane.hull <= 0 && state.mode === 'play') {
      burst(plane.x, plane.y, plane.z, '#ff8a70', 60, 44);
      finishSortie(false, 'The hull gave out over the archipelago.');
    }

    // Stall / fuel alarm beeps, throttled.
    state.alarmTimer -= dt;
    if ((plane.stalled || plane.fuel <= 0) && state.alarmTimer <= 0) {
      audio.alarm();
      state.alarmTimer = 0.9;
    }
    audio.engine(plane.throttle, plane.speed, true);
  } else {
    // Pause / debrief: engine off, and a landed plane rolls to a stop.
    audio.engine(0, 0, false);
    if (plane.landed) stepPlane(plane, { pitch: 0, bank: 0, throttleDelta: -dt, brake: true }, dt, { x: 0, z: 0 });
  }

  // Exhaust puffs while the engine works.
  state.exhaustTimer -= dt;
  if (state.exhaustTimer <= 0 && plane.throttle > 0.15 && state.mode !== 'lost') {
    // Puff rate and size follow the throttle: idle putters, full power
    // streams. In rain the trail turns to steam-white and hangs longer,
    // and a hard-working engine at low speed leaves a faint heat shimmer
    // of darker puffs mixed in.
    const rain = state.weather ? state.weather.rain : 0;
    state.exhaustTimer = 0.11 - plane.throttle * 0.055;
    const back = 9;
    const jitter = () => (Math.random() - 0.5) * 1.6;
    state.particles.push({
      x: plane.x - Math.sin(plane.heading) * back + jitter(),
      y: plane.y - 2.5 + jitter() * 0.5,
      z: plane.z - Math.cos(plane.heading) * back + jitter(),
      vx: -Math.sin(plane.heading) * plane.speed * 0.12,
      vy: 2 + plane.throttle * 2.5,
      vz: -Math.cos(plane.heading) * plane.speed * 0.12,
      life: 0.7 + rain * 0.7 + plane.throttle * 0.3,
      size: 0.4 + plane.throttle * 0.35,
      colour: rain > 0.35 ? '#eef4f8' : '#f3e2cd',
    });
    if (plane.throttle > 0.82 && plane.speed < 46 && Math.random() < 0.4) {
      state.particles.push({
        x: plane.x - Math.sin(plane.heading) * back,
        y: plane.y - 3,
        z: plane.z - Math.cos(plane.heading) * back,
        vx: 0, vy: 3.2, vz: 0,
        life: 0.55, size: 0.34, colour: '#8d8578',
      });
    }
  }
  for (const particle of state.particles) {
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.z += particle.vz * dt;
    particle.life -= dt * 0.75;
    particle.size += dt * 0.8;
  }
  state.particles = state.particles.filter((p) => p.life > 0);

  // Camera follows with a gentle lag so turns feel flown, not snapped;
  // cockpit view tracks the nose much more tightly.
  const headingLag = state.camera === 'cockpit' ? 14 : 3.4;
  state.camHeading += wrapAngle(plane.heading - state.camHeading) * Math.min(1, dt * headingLag);
  const pitchTarget = state.camera === 'cockpit' ? plane.pitch : plane.pitch * 0.52 - 0.055;
  state.camPitch = lerp(state.camPitch, pitchTarget, Math.min(1, dt * 4));
  state.clearance = plane.y - heightAt(plane.x, plane.z);
}

// Screenshot staging: ?shot=<name> poses a scene for promo captures.
const shot = new URLSearchParams(location.search).get('shot');
if (shot) {
  state.mode = shot === 'debrief' ? 'won' : 'play';
  stageShot(state, shot);
  stepDrones(state.sortie, state.time);
}

let last = performance.now();
function frame(now) {
  // Clamp dt so a backgrounded tab never produces a physics leap.
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (!state.frozen && state.mode !== 'pause') update(dt);
  if (state.mode === 'pause') audio.engine(0, 0, false);
  renderScene(ctx, state, w, h);
  // Weather sits between the world and the panel: rain on the glass,
  // lightning over everything, instruments still readable on top.
  drawRain(ctx, state.weather, w, h, state.sortie.wind.x, state.plane.speed);
  drawLightning(ctx, state.weather, w, h);
  if (state.mode === 'title') {
    drawTitle(ctx, state, w, h);
  } else {
    drawHud(ctx, state, w, h);
    if (state.mode === 'pause') drawPause(ctx, w, h);
    if (state.mode === 'won' || state.mode === 'lost') drawDebrief(ctx, state, w, h);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
