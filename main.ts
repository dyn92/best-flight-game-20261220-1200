// main.ts — Dawn Courier's hand-in program (Node 22, standard library only).
// The game is the static site under game/ (index.html + ES modules, no build
// step, no network). This program copies game/ and screenshots/ beside it
// into /output (MAKEFUN_OUTPUT_DIR outside the grader) and writes
// dossier.json with the vendored make.fun library, as the bounty requires.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//   node serve.ts        # then open http://localhost:8080 to play

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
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

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(shotsDir)) {
  cpSync(shotsDir, join(out, 'screenshots'), { recursive: true });
}

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('dossier.json written to', out);
} catch (err) {
  if (err instanceof DossierError) {
    console.error('buildDossier refused this entry:', err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
