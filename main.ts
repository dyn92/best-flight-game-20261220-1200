// main.ts — Dawn Courier's hand-in program (Node 22, standard library only).
// The game is the static site under game/ (index.html + ES modules, no build
// step, no network). This program copies game/ and screenshots/ beside it
// into /output (MAKEFUN_OUTPUT_DIR outside the grader) and writes
// dossier.json with the vendored make.fun library, as the bounty requires.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//   node serve.ts        # then open http://localhost:8080 to play

import {
  cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's caps: at most 4 screenshots of 256 KiB, game/ within 993
// entries and 48 MiB, no path under game/ longer than 1000 bytes.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

// Preflight: fail loudly here rather than handing in a broken entry — the
// game entry page must exist and every screenshot must fit its cap.
const entryPage = join(here, 'game', 'index.html');
if (!existsSync(entryPage)) {
  console.error('game/index.html is missing; nothing to hand in');
  process.exit(1);
}
const shotsDir = join(here, 'screenshots');
if (existsSync(shotsDir)) {
  const shots = readdirSync(shotsDir).filter((name) => !name.startsWith('.'));
  if (shots.length > caps.screenshots.max) {
    console.error(`too many screenshots: ${shots.length} > ${caps.screenshots.max}`);
    process.exit(1);
  }
  for (const name of shots) {
    const size = statSync(join(shotsDir, name)).size;
    if (size > caps.screenshots.max_bytes) {
      console.error(`screenshot ${name} is ${size} bytes, over the ${caps.screenshots.max_bytes} cap`);
      process.exit(1);
    }
  }
}

// Screenshot dimensions, read from the JPEG start-of-frame marker with
// no image library: walk the marker segments until SOF0/SOF2, whose
// payload carries height then width as big-endian 16-bit values. A
// screenshot that is not a readable JPEG, or is portrait when the game
// is landscape, is a hand-in mistake worth failing here, not at grading.
function jpegSize(path: string): { width: number; height: number } | null {
  const bytes = readFileSync(path);
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === 0xc0 || marker === 0xc2) {
      return {
        height: bytes.readUInt16BE(offset + 5),
        width: bytes.readUInt16BE(offset + 7),
      };
    }
    const segmentLength = bytes.readUInt16BE(offset + 2);
    if (segmentLength < 2) return null;
    offset += 2 + segmentLength;
  }
  return null;
}

if (existsSync(shotsDir)) {
  for (const name of readdirSync(shotsDir).filter((n) => n.endsWith('.jpg'))) {
    const size = jpegSize(join(shotsDir, name));
    if (!size) {
      console.error(`screenshot ${name} is not a readable JPEG`);
      process.exit(1);
    }
    if (size.width < 640 || size.height < 360 || size.width <= size.height) {
      console.error(
        `screenshot ${name} is ${size.width}x${size.height}; ` +
        'the game is landscape and screenshots must read at a glance',
      );
      process.exit(1);
    }
    console.log(`screenshot ${name}: ${size.width}x${size.height}`);
  }
}

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(shotsDir)) {
  cpSync(shotsDir, join(out, 'screenshots'), { recursive: true });
}

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('dossier.json written to', out);
  console.log('Dawn Courier hand-in complete: game/, screenshots/, dossier.json');
  console.log('Nine sorties, living weather, gulls, boats and a logbook.');
} catch (err) {
  if (err instanceof DossierError) {
    console.error('buildDossier refused this entry:', err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
