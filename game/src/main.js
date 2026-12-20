// main.js — Dawn Courier's conductor: state machine and frame loop.
//
// The game cycles through modes: title (the plane flies herself in an
// attract loop), play (the sortie's three jobs — rings, crate drop,
// landing), pause, and the won/lost debrief, from which the next
// sortie begins. This module owns no rules of its own; it wires the
// pieces together — input, flight physics, missions, weather,
// rendering, HUD and sound — and reacts to what they report. Rules
// live in flight.js and missions.js, drawing in render.js/hud.js.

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

const gameCanvas = document.getElementById('game');
const paint = gameCanvas.getContext('2d');
const statusEl = document.getElementById('status');
const sound = createAudio();

// Viewport sizing: layout happens in CSS pixels while the backing
// store uses device pixels, capped at 1.5x to keep fill-rate sane.
let viewWidth = 1280;
let viewHeight = 720;
function fitCanvasToWindow() {
  const pixelRatio = Math.min(1.5, window.devicePixelRatio || 1);
  viewWidth = window.innerWidth;
  viewHeight = window.innerHeight;
  gameCanvas.width = Math.round(viewWidth * pixelRatio);
  gameCanvas.height = Math.round(viewHeight * pixelRatio);
  paint.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
}
window.addEventListener('resize', fitCanvasToWindow);
fitCanvasToWindow();

// --- Persistence -----------------------------------------------------
// Best score and the courier's logbook survive between visits via
// localStorage. Every access is guarded: in private browsing the
// store may throw, and the game simply forgets between sessions.

function readBestScore() {
  try {
    return Number(localStorage.getItem('dawn-courier-best')) || 0;
  } catch {
    return 0;
  }
}

function storeBestScore(value) {
  try {
    localStorage.setItem('dawn-courier-best', String(value));
  } catch {
    // Private mode: the best score simply does not persist.
  }
}

// The logbook is the campaign's memory — one row per sortie number,
// tracking how often it was flown, whether it was ever brought home,
// its best score and stars, and a note from the latest attempt. The
// title screen shows it so a returning pilot sees the season so far.
const LOGBOOK_STORAGE_KEY = 'dawn-courier-logbook';

function readLogbook() {
  try {
    const decoded = JSON.parse(localStorage.getItem(LOGBOOK_STORAGE_KEY) || '[]');
    return Array.isArray(decoded) ? decoded.slice(-18) : [];
  } catch {
    return [];
  }
}

function updateLogbook(entry) {
  const book = readLogbook();
  const rowIndex = book.findIndex((row) => row.level === entry.level);
  if (rowIndex >= 0) {
    const row = book[rowIndex];
    row.flights += 1;
    row.best = Math.max(row.best, entry.score);
    row.won = row.won || entry.won;
    row.stars = Math.max(row.stars, entry.stars);
    row.lastNote = entry.note;
  } else {
    book.push({ ...entry, flights: 1, best: entry.score });
  }
  try {
    localStorage.setItem(LOGBOOK_STORAGE_KEY, JSON.stringify(book.slice(-18)));
  } catch {
    // Private mode: the logbook lives for this visit only.
  }
  return book;
}

function summariseLogbook(book) {
  if (!book.length) return 'LOGBOOK EMPTY — FIRST SEASON';
  const broughtHome = book.filter((row) => row.won).length;
  const starTotal = book.reduce((sum, row) => sum + (row.stars || 0), 0);
  const flightTotal = book.reduce((sum, row) => sum + (row.flights || 1), 0);
  return `LOGBOOK: ${broughtHome}/${book.length} SORTIES HOME · ${starTotal} STARS · ${flightTotal} FLIGHTS`;
}

// --- Game state ------------------------------------------------------

// Assemble everything a fresh sortie needs. Refits raise the fuel and
// hull ceilings; feats and score are campaign-wide and carry over.
function createGameState(level, score, refits = {}, feats = []) {
  const plane = newPlane();
  plane.fuel = 100 + (refits.tank || 0) * 25;
  plane.hull = 100 + (refits.hull || 0) * 20;
  const book = readLogbook();
  return {
    mode: 'title', // title | play | pause | won | lost
    level,
    score,
    best: readBestScore(),
    logbook: book,
    logbookLine: summariseLogbook(book),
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

let game = createGameState(1, 0);

// Put a message centre-screen for a few seconds, mirrored into the
// page's status line for anyone not watching the canvas.
function announce(text, seconds = 2.6) {
  game.message = text;
  game.messageUntil = game.time + seconds;
  statusEl.textContent = text;
}

// Spray a burst of short-lived particles — impacts, pickups, applause.
function emitParticles(x, y, z, colour, count = 26, speed = 26) {
  for (let i = 0; i < count; i++) {
    const direction = Math.random() * Math.PI * 2;
    const upward = Math.random() * 0.9;
    game.particles.push({
      x, y, z,
      vx: Math.cos(direction) * speed * Math.random(),
      vy: upward * speed,
      vz: Math.sin(direction) * speed * Math.random(),
      life: 1,
      size: 0.7 + Math.random() * 0.9,
      colour,
    });
  }
}

// Roll into a sortie. The camera preference survives the reset; the
// briefing line for this sortie is shown under the opening banner.
function beginSortie(level, score, refits = game.refits, feats = game.feats) {
  const chosenCamera = game.camera;
  game = createGameState(level, score, refits, feats);
  game.camera = chosenCamera;
  game.mode = 'play';
  const briefingCard = SORTIES[(level - 1) % SORTIES.length];
  announce(`SORTIE ${level} · ${briefingCard.name} — ${briefingCard.weather}!`, 3.4);
  game.briefing = briefingCard.briefing || '';
  game.briefingUntil = game.time + 7;
}

// Feats are earned once per campaign: 250 points and a toast banner.
function grantFeat(id) {
  if (game.feats.includes(id)) return;
  game.feats.push(id);
  game.sortieFeats.push(id);
  game.score += 250;
  const feat = FEATS.find((candidate) => candidate.id === id);
  game.featToast = { name: feat.name, at: game.time };
  sound.pickup();
}

// Close the books on a sortie. A win grades the flight with stars,
// checks the end-of-sortie feats, and deals three refit choices for
// the next leg; either way the best score and logbook are updated.
function closeSortie(won, reason) {
  game.mode = won ? 'won' : 'lost';
  game.endReason = reason;
  if (won) {
    const stats = game.sortie.stats;
    game.stars =
      1 + (stats.cargoScore >= 450 ? 1 : 0) + (game.plane.hull >= 70 ? 1 : 0);
    if (game.plane.hull >= 95) grantFeat('untouchable');
    if (game.plane.fuel >= game.fuelCap / 2) grantFeat('miser');
    if (game.sortie.storm) grantFeat('stormrider');
    game.refitChoices = [0, 1, 2].map((offset) => REFITS[(game.level + offset) % REFITS.length]);
    sound.fanfare();
  } else {
    sound.thud();
  }
  if (game.score > game.best) {
    game.best = game.score;
    storeBestScore(game.best);
  }
  game.logbook = updateLogbook({
    level: game.level,
    won,
    stars: game.stars || 0,
    score: game.score,
    note: game.landingNote || game.weatherNote || '',
  });
  game.logbookLine = summariseLogbook(game.logbook);
  statusEl.textContent = reason;
}

// --- Input -----------------------------------------------------------
// Each callback is a small mode transition or a single action; the
// input module decides which physical gesture maps to which callback.

const controls = createInput(gameCanvas, {
  onDrop() {
    if (game.mode !== 'play') return;
    if (dropCrate(game.sortie, game.plane)) {
      sound.drop();
      announce('CRATE AWAY!', 2.2);
    } else if (currentMission(game.sortie).id !== 'cargo') {
      announce('THE CRATE STAYS PUT UNTIL JOB 2', 2);
    }
  },
  onConfirm() {
    sound.unlock();
    if (game.mode === 'title') beginSortie(1, 0, {}, []);
    else if (game.mode === 'won') beginSortie(game.level + 1, game.score);
    else if (game.mode === 'lost') beginSortie(1, 0, {}, []);
  },
  onNumber(n) {
    // Number keys pick a refit on the debrief screen.
    if (game.mode !== 'won' || !game.refitChoices[n - 1]) return;
    sound.unlock();
    const chosenRefit = game.refitChoices[n - 1];
    const upgradedRefits = {
      ...game.refits,
      [chosenRefit.id]: (game.refits[chosenRefit.id] || 0) + 1,
    };
    beginSortie(game.level + 1, game.score, upgradedRefits, game.feats);
    announce(`REFIT FITTED: ${chosenRefit.name}`, 3);
  },
  onCamera() {
    game.camera = game.camera === 'chase' ? 'cockpit' : 'chase';
    announce(game.camera === 'cockpit' ? 'COCKPIT VIEW' : 'CHASE VIEW', 1.4);
  },
  onPause() {
    if (game.mode === 'play') game.mode = 'pause';
    else if (game.mode === 'pause') game.mode = 'play';
  },
  onMute() {
    sound.unlock();
    announce(sound.setMuted(!sound.isMuted()) ? 'SOUND OFF' : 'SOUND ON', 1.2);
  },
  onHelp() {
    game.helpOpen = !game.helpOpen;
  },
  onGesture() {
    sound.unlock();
    if (game.mode === 'title') beginSortie(1, 0, {}, []);
  },
});

// On-screen touch/mouse buttons beside the panel: throttle up/down
// act while held; the drop button doubles as a start button on the
// title screen.
const wireHoldButton = (elementId, onPress, onRelease) => {
  const element = document.getElementById(elementId);
  if (!element) return;
  element.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    sound.unlock();
    onPress();
  });
  element.addEventListener('pointerup', onRelease);
  element.addEventListener('pointerleave', onRelease);
};
wireHoldButton('thr-up', () => { controls.state.touchThrottle = 1; }, () => { controls.state.touchThrottle = 0; });
wireHoldButton('thr-down', () => { controls.state.touchThrottle = -1; }, () => { controls.state.touchThrottle = 0; });
document.getElementById('drop-btn')?.addEventListener('click', () => {
  sound.unlock();
  if (game.mode === 'title') beginSortie(1, 0, {}, []);
  else if (dropCrate(game.sortie, game.plane)) {
    sound.drop();
    announce('CRATE AWAY!', 2.2);
  }
});

// --- Proximity interactions ------------------------------------------
// While flying: drone and balloon strikes cost hull (damage() grants
// a brief grace period so one brush isn't counted repeatedly), and
// pickups grant fuel, repairs or star points.
function resolveContacts(dt) {
  const plane = game.plane;
  const sortie = game.sortie;
  const separationFromPlane = (thing) =>
    Math.hypot(thing.x - plane.x, thing.y - plane.y, thing.z - plane.z);

  for (const drone of sortie.drones) {
    if (separationFromPlane(drone) < 30 && damage(plane, 22)) {
      emitParticles(plane.x, plane.y, plane.z, '#ff8a70', 30, 34);
      sound.thud();
      announce('DRONE STRIKE! HULL −22', 2.4);
    }
  }
  for (const balloon of sortie.balloons) {
    if (separationFromPlane(balloon) < balloon.r + 12 && damage(plane, 14)) {
      emitParticles(balloon.x, balloon.y, balloon.z, balloon.hue, 34, 30);
      sound.thud();
      announce('BALLOON BURST ON THE WING! HULL −14', 2.4);
      balloon.y = -500; // gone
    }
  }
  for (const pickup of sortie.pickups) {
    if (pickup.taken) continue;
    if (separationFromPlane(pickup) > 42) continue;
    pickup.taken = true;
    sound.pickup();
    if (pickup.kind === 'fuel') {
      plane.fuel = clamp(plane.fuel + 38, 0, game.fuelCap);
      game.score += SCORE.pickup;
      announce('FUEL +38 — THE COURIER DRINKS DEEP', 2.4);
      emitParticles(pickup.x, pickup.y, pickup.z, '#ff9d2e', 22, 22);
    } else if (pickup.kind === 'repair') {
      plane.hull = clamp(plane.hull + 32, 0, game.hullCap);
      game.score += SCORE.pickup;
      announce('REPAIR KIT — HULL +32', 2.4);
      emitParticles(pickup.x, pickup.y, pickup.z, '#37e08b', 22, 22);
    } else {
      game.score += SCORE.star;
      announce(`GOLDEN STAR +${SCORE.star}`, 2.4);
      emitParticles(pickup.x, pickup.y, pickup.z, '#ffd166', 30, 26);
    }
  }
  void dt;
}

// --- Simulation ------------------------------------------------------

// Advance the world by dt seconds (the frame loop clamps dt first).
function advanceGame(dt) {
  const plane = game.plane;
  const sortie = game.sortie;
  game.time += dt;

  // Ambient life runs in every mode: drones patrol, birds flock,
  // boats putter, clouds drift east and wrap around the map.
  stepDrones(sortie, game.time);
  stepBirds(game.birds, plane, dt);
  stepBoats(game.boats, dt);
  for (const cloud of game.scatter.clouds) {
    cloud.x += cloud.drift * dt;
    if (cloud.x > 2900) cloud.x = -2900;
  }

  if (game.mode === 'title') {
    // Attract mode: she steers herself gently toward the first ring
    // at a fixed cruise, then loops back to the start of the run.
    const goal = objective(sortie, plane);
    const turn = clamp(wrapAngle(goal.bearing - plane.heading), -0.5, 0.5);
    const autopilot = {
      pitch: clamp((340 - plane.y) / 220, -0.4, 0.4),
      bank: turn * 1.4,
      throttleDelta: 0,
      brake: false,
    };
    game.stick = autopilot;
    plane.throttle = 0.6;
    plane.fuel = 100;
    stepPlane(plane, autopilot, dt, { x: 0, z: 0 });
    if (plane.z > 900) {
      Object.assign(plane, { x: 0, y: 330, z: -700, heading: 0, bank: 0, pitch: 0.02 });
    }
  } else if (game.mode === 'play') {
    const stick = controls.read(dt);
    game.stick = stick;
    const positionBefore = { x: plane.x, y: plane.y, z: plane.z };

    // Wind the pilot actually feels: the sortie's steady wind, a
    // slow sinusoidal gust, and whatever turbulence the living
    // weather system is generating around the plane right now.
    const gustPush = sortie.gust ? Math.sin(game.time * 0.7) * sortie.gust : 0;
    const turbulence = stepWeather(game.weather, plane, dt);
    game.weatherNote = weatherReport(game.weather);
    if (sound.rain) sound.rain(game.weather.rain);
    if (game.weather.flash > 0.7 && game.thunderTimer <= 0) {
      game.thunderTimer = 6;
      if (sound.thunder) sound.thunder(game.weather.rain);
    }
    game.thunderTimer = Math.max(0, game.thunderTimer - dt);

    stepPlane(plane, stick, dt, {
      x: sortie.wind.x + gustPush + turbulence.x,
      z: sortie.wind.z + gustPush * 0.4 + turbulence.z,
    });
    // Turbulent lift is applied after the flight step so the wing's
    // own sink model stays honest; the shove is small and temporary.
    if (!plane.landed) plane.y += turbulence.lift * dt;
    // Tuned-engine refit: extra pace when the throttle is well open.
    if (game.refits.engine && plane.throttle > 0.55 && !plane.landed) {
      plane.speed = Math.min(
        plane.speed + game.refits.engine * 3.2 * dt,
        112 + game.refits.engine * 5,
      );
    }

    // Job 1: threading rings. Centre hits pay a bonus on top.
    const ringPoints = checkRing(sortie, plane, positionBefore);
    if (ringPoints > 0) {
      game.score += ringPoints;
      const deadCentre = ringPoints > SCORE.ring + SCORE.ringCentreBonus * 0.6;
      sound.ring(deadCentre);
      const threadedRing = sortie.rings[sortie.ringIndex - 1];
      emitParticles(threadedRing.x, threadedRing.y, threadedRing.z, '#ffd166', 30, 30);
      if (sortie.stats.centreHits >= 3) grantFeat('deadeye');
      announce(
        currentMission(sortie).id === 'cargo'
          ? 'ALL RINGS THREADED — TO THE VILLAGE!'
          : `${deadCentre ? 'DEAD CENTRE! ' : ''}RING +${ringPoints}`,
        2.4,
      );
    }

    // Job 2: the falling crate scores the moment it lands.
    const cargoPoints = stepCrate(sortie, dt);
    if (cargoPoints !== null) {
      game.score += cargoPoints;
      if (cargoPoints >= SCORE.cargoBullseye) {
        announce('BULLSEYE! THE VILLAGE CHEERS', 3);
        sound.fanfare();
        grantFeat('bullseye');
      } else if (cargoPoints > 0) {
        announce(`CRATE DELIVERED +${cargoPoints} — NOW LAND AT HOME`, 3);
        sound.pickup();
      } else {
        announce('THE CRATE IS IN THE SEA… LAND AT HOME ANYWAY', 3);
      }
      if (sortie.crate) {
        emitParticles(sortie.crate.x, sortie.crate.y + 8, sortie.crate.z, '#f7efe0', 20, 18);
      }
    }

    resolveContacts(dt);

    // Ground contact: clean landing, rough arrival, or a crash. Only
    // the landing job ends the sortie; an earlier touchdown can take
    // off again, with a splash of fuel if it was gentle.
    const contact = groundContact(plane);
    game.clearance = contact.clearance;
    if (!plane.landed && contact.kind === 'landed') {
      // Capture the verdict before pitch/bank are levelled for rollout.
      game.landingNote = landingVerdict(plane, sortie.wind);
      plane.landed = true;
      plane.y = contact.ground + 3;
      plane.pitch = 0;
      plane.bank = 0;
      if (currentMission(sortie).id === 'landing') {
        const landingPoints = SCORE.landing
          + (contact.smooth ? SCORE.smoothLanding : 0)
          + SCORE.levelClear + Math.round(plane.fuel) * 2;
        sortie.stats.landingScore = landingPoints;
        game.score += landingPoints;
        game.endTimer = 1.6;
        announce(contact.smooth ? 'A GREASER! WELCOME HOME' : 'DOWN SAFE — WELCOME HOME', 3);
        sound.fanfare();
        if (contact.smooth) grantFeat('greaser');
      } else {
        announce('DOWN EARLY — JOBS UNFINISHED. FULL THROTTLE TO TAKE OFF AGAIN', 3.4);
        plane.fuel = clamp(plane.fuel + 25, 0, 100);
      }
    } else if (!plane.landed && contact.kind === 'rough') {
      plane.landed = true;
      plane.y = contact.ground + 3;
      plane.hull = clamp(plane.hull - 18, 0, 100);
      plane.shake = 1;
      sound.thud();
      emitParticles(plane.x, plane.y + 4, plane.z, '#c9b183', 36, 30);
      if (currentMission(sortie).id === 'landing' && plane.hull > 0) {
        const landingPoints = contact.offStrip ? Math.round(SCORE.landing / 2) : SCORE.landing;
        sortie.stats.landingScore = landingPoints;
        game.score += landingPoints;
        game.endTimer = 1.6;
        announce(
          contact.offStrip
            ? 'DOWN IN THE GRASS BESIDE THE STRIP — HOME, BENT'
            : 'A ROUGH ARRIVAL, BUT HOME',
          3,
        );
      } else {
        announce('ROUGH TOUCHDOWN — HULL −18. FULL THROTTLE TO GO AGAIN', 3.2);
      }
    } else if (!plane.landed && contact.kind === 'crashed') {
      emitParticles(plane.x, plane.y + 6, plane.z, '#ff8a70', 60, 46);
      emitParticles(plane.x, plane.y + 6, plane.z, '#39424c', 40, 30);
      closeSortie(false, contact.reason);
    }

    // A brief roll-out after the final landing, then the debrief,
    // with the landing verdict and weather folded into the epitaph.
    if (plane.landed && game.endTimer > 0) {
      game.endTimer -= dt;
      if (game.endTimer <= 0 && game.mode === 'play') {
        const verdictNote = game.landingNote ? ` She ${game.landingNote}.` : '';
        const weatherNote = game.weatherNote
          ? ` Weather: ${game.weatherNote.toLowerCase()}.`
          : '';
        closeSortie(true, `The mail is delivered and the courier is home for tea.${verdictNote}${weatherNote}`);
      }
    }
    // Taking off again after an early or rough touchdown.
    if (plane.landed && game.endTimer <= 0 && plane.throttle > 0.82 && stick.pitch > 0.2) {
      plane.landed = false;
      plane.speed = Math.max(plane.speed, 34);
      plane.y += 6;
      announce('AIRBORNE AGAIN — FINISH THE JOBS', 2.4);
    }
    if (plane.hull <= 0 && game.mode === 'play') {
      emitParticles(plane.x, plane.y, plane.z, '#ff8a70', 60, 44);
      closeSortie(false, 'The hull gave out over the archipelago.');
    }

    // Stall / empty-tank alarm beeps, throttled to one per 0.9s.
    game.alarmTimer -= dt;
    if ((plane.stalled || plane.fuel <= 0) && game.alarmTimer <= 0) {
      sound.alarm();
      game.alarmTimer = 0.9;
    }
    sound.engine(plane.throttle, plane.speed, true);
  } else {
    // Pause / debrief: engine off, and a landed plane rolls to a stop.
    sound.engine(0, 0, false);
    if (plane.landed) {
      stepPlane(
        plane,
        { pitch: 0, bank: 0, throttleDelta: -dt, brake: true },
        dt,
        { x: 0, z: 0 },
      );
    }
  }

  // Exhaust puffs while the engine works. Rate and size follow the
  // throttle — idle putters, full power streams. In rain the trail
  // turns steam-white and hangs longer, and a hard-working engine at
  // low speed mixes in faint darker heat-shimmer puffs.
  game.exhaustTimer -= dt;
  if (game.exhaustTimer <= 0 && plane.throttle > 0.15 && game.mode !== 'lost') {
    const rainAmount = game.weather ? game.weather.rain : 0;
    game.exhaustTimer = 0.11 - plane.throttle * 0.055;
    const tailOffset = 9;
    const wobble = () => (Math.random() - 0.5) * 1.6;
    game.particles.push({
      x: plane.x - Math.sin(plane.heading) * tailOffset + wobble(),
      y: plane.y - 2.5 + wobble() * 0.5,
      z: plane.z - Math.cos(plane.heading) * tailOffset + wobble(),
      vx: -Math.sin(plane.heading) * plane.speed * 0.12,
      vy: 2 + plane.throttle * 2.5,
      vz: -Math.cos(plane.heading) * plane.speed * 0.12,
      life: 0.7 + rainAmount * 0.7 + plane.throttle * 0.3,
      size: 0.4 + plane.throttle * 0.35,
      colour: rainAmount > 0.35 ? '#eef4f8' : '#f3e2cd',
    });
    if (plane.throttle > 0.82 && plane.speed < 46 && Math.random() < 0.4) {
      game.particles.push({
        x: plane.x - Math.sin(plane.heading) * tailOffset,
        y: plane.y - 3,
        z: plane.z - Math.cos(plane.heading) * tailOffset,
        vx: 0, vy: 3.2, vz: 0,
        life: 0.55, size: 0.34, colour: '#8d8578',
      });
    }
  }
  for (const particle of game.particles) {
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.z += particle.vz * dt;
    particle.life -= dt * 0.75;
    particle.size += dt * 0.8;
  }
  game.particles = game.particles.filter((particle) => particle.life > 0);

  // Camera follows with a gentle lag so turns feel flown, not snapped;
  // the cockpit view tracks the nose far more tightly.
  const headingLagRate = game.camera === 'cockpit' ? 14 : 3.4;
  game.camHeading +=
    wrapAngle(plane.heading - game.camHeading) * Math.min(1, dt * headingLagRate);
  const pitchGoal = game.camera === 'cockpit' ? plane.pitch : plane.pitch * 0.52 - 0.055;
  game.camPitch = lerp(game.camPitch, pitchGoal, Math.min(1, dt * 4));
  game.clearance = plane.y - heightAt(plane.x, plane.z);
}

// Screenshot staging: ?shot=<name> poses a scene for promo captures.
const shotName = new URLSearchParams(location.search).get('shot');
if (shotName) {
  game.mode = shotName === 'debrief' ? 'won' : 'play';
  stageShot(game, shotName);
  stepDrones(game.sortie, game.time);
}

// --- Frame loop ------------------------------------------------------

let previousFrameAt = performance.now();
function renderFrame(now) {
  // Clamp dt so a backgrounded tab never produces a physics leap.
  const dt = clamp((now - previousFrameAt) / 1000, 0, 0.05);
  previousFrameAt = now;
  if (!game.frozen && game.mode !== 'pause') advanceGame(dt);
  if (game.mode === 'pause') sound.engine(0, 0, false);

  renderScene(paint, game, viewWidth, viewHeight);
  // Weather sits between the world and the panel: rain on the glass,
  // lightning over everything, instruments still readable on top.
  drawRain(paint, game.weather, viewWidth, viewHeight, game.sortie.wind.x, game.plane.speed);
  drawLightning(paint, game.weather, viewWidth, viewHeight);
  if (game.mode === 'title') {
    drawTitle(paint, game, viewWidth, viewHeight);
  } else {
    drawHud(paint, game, viewWidth, viewHeight);
    if (game.mode === 'pause') drawPause(paint, viewWidth, viewHeight);
    if (game.mode === 'won' || game.mode === 'lost') {
      drawDebrief(paint, game, viewWidth, viewHeight);
    }
  }
  requestAnimationFrame(renderFrame);
}
requestAnimationFrame(renderFrame);
