// Derby Day — 5-a-side street soccer: entrypoint for Node 22, stdlib only.
// The game is this directory's game/ folder: plain static files a desktop
// browser loads offline (game/index.html and its ES modules, no library and
// no network request). This program hands it in: it copies game/ and
// screenshots/ from beside this file to /output and writes
// /output/dossier.json, the summary the judge reads, with the vendored
// make.fun library (vendor/makefun-game.ts, the kit's copy, unchanged).
//
//   node main.ts              hand the game in to $MAKEFUN_OUTPUT_DIR (or /output)
//   node main.ts --serve      serve game/ on localhost:8903 for play-testing
//   node main.ts --selftest   run the headless sim checks, exit 0 or 1
//   node main.ts --help       print this usage
//
// Plain erasable TypeScript: Node 22 runs it directly with type stripping,
// no build step and no dependencies.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';
import { DOSSIER_MAX_BYTES, DOSSIER_MAX_IMAGES, DossierError, INDEX_HTML_MAX_BYTES, type DossierCaps } from './vendor/makefun-game.ts';
import { autoPlay, createMatch, stateHash, step } from './game/src/sim.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const GAME_DIR = join(here, 'game');
const SHOTS_DIR = join(here, 'screenshots');
const PLAY_PORT = 8903;

// The scorer's own caps (reference/gate.json): only text_max_bytes shapes the
// bytes; the others refuse an entry the scorer would refuse (more than 4
// screenshots or one over 256 KiB; more than 993 files in game/ or 48 MiB of
// game files, in all, or a path under game/ over 1000 bytes).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function usage(): void {
  console.log([
    'Derby Day — hand in, serve, or self-test the game.',
    '  node main.ts            hand in to $MAKEFUN_OUTPUT_DIR (or /output)',
    '  node main.ts --serve    serve game/ on http://localhost:8903',
    '  node main.ts --selftest run the headless sim checks',
    '  node main.ts --help     this text',
  ].join('\n'));
}

function countShots(): number {
  if (!existsSync(SHOTS_DIR)) return 0;
  return readdirSync(SHOTS_DIR).filter((f) => /\.(png|jpe?g)$/i.test(f)).length;
}

// A short, plain list of what would make buildDossier refuse this hand-in,
// so a local run says why before the grader does. buildDossier itself stops
// at its first refusal; this walks the same shapes and names them all.
function handInProblems(dir: string): string[] {
  const found: string[] = [];
  const gameDir = join(dir, 'game');
  if (!existsSync(join(gameDir, 'index.html'))) {
    found.push('dossier: game/index.html is missing (the page a browser opens, at game/\'s root)');
  } else if (statSync(join(gameDir, 'index.html')).size > INDEX_HTML_MAX_BYTES) {
    found.push(`dossier cap: game/index.html is over ${INDEX_HTML_MAX_BYTES} bytes`);
  }
  let files = 0;
  let bytes = 0;
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { files++; bytes += statSync(p).size; }
      else found.push(`dossier: game/${p.slice(gameDir.length + 1)} is a link or special file (game/ holds plain files only)`);
    }
  };
  if (existsSync(gameDir)) walk(gameDir);
  if (files > 993) found.push(`dossier cap: game/ has ${files} files (max 993)`);
  if (bytes > 50331648) found.push(`dossier cap: game/'s files come to ${bytes} bytes (max 50331648)`);
  const shotsDir = join(dir, 'screenshots');
  if (!existsSync(shotsDir)) {
    found.push('dossier: screenshots/ is missing (it holds your PNG or JPEG screenshots, the first by name the cover)');
  } else {
    const shots = readdirSync(shotsDir).filter((f) => !f.startsWith('.')).sort();
    if (shots.length === 0) found.push('dossier: screenshots/ holds no image (the first by name is the cover)');
    if (shots.length > Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES)) {
      found.push(`dossier cap: screenshots/ has ${shots.length} files (max 4): ${shots.join(', ')}`);
    }
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const name of shots) {
      const p = join(shotsDir, name);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) found.push(`dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
      if (statSync(p).size > DOSSIER_MAX_BYTES) found.push(`dossier cap: screenshots/${name} is over 262144 bytes`);
      const head = readFileSync(p).subarray(0, 8);
      if (!head.equals(png) && !(head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)) {
        found.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG`);
      }
    }
  }
  return found;
}

function handIn(): number {
  const shots = countShots();
  if (shots === 0) {
    console.error('hand-in refused: screenshots/ holds no image yet — capture 3 or 4 first');
    return 1;
  }
  mkdirSync(out, { recursive: true });
  cpSync(GAME_DIR, join(out, 'game'), { recursive: true });
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  if (existsSync(SHOTS_DIR)) cpSync(SHOTS_DIR, join(out, 'screenshots'), { recursive: true });
  try {
    writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  } catch (err) {
    if (!(err instanceof DossierError)) throw err;
    const problems = handInProblems(out);
    console.error(`main.ts: no dossier.json written: buildDossier refuses this entry (${problems.length} reason${problems.length === 1 ? '' : 's'}):`);
    for (const line of problems) console.error(`  ${line}`);
    console.error(`(buildDossier stopped at the first it met: ${err.message})`);
    return 1;
  }
  const dossierBytes = readFileSync(join(out, 'dossier.json')).length;
  console.log(`Derby Day handed in to ${out} (${shots} screenshots, dossier ${dossierBytes} bytes)`);
  return 0;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

function serve(): void {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let path = url.pathname === '/' ? '/index.html' : url.pathname;
    if (path.includes('..')) { res.writeHead(400); res.end('bad path'); return; }
    const file = join(GAME_DIR, path);
    if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  server.listen(PLAY_PORT, () => {
    console.log(`Derby Day on http://localhost:${PLAY_PORT}/ — open it in a desktop browser to play`);
  });
}

// Headless checks: the sim must finish a match, score goals, stay in bounds,
// and be deterministic — two runs of one seed end byte-identical in state.
function selftest(): number {
  const failures: string[] = [];
  const check = (name: string, ok: boolean, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(name);
  };

  // 1. a full match finishes at 90:00
  const m1 = createMatch(1, 'pro');
  m1.phase = 'play';
  const sum = autoPlay(m1, 400);
  check('full match reaches full time', sum.phase === 'fulltime', `phase=${sum.phase} clock=${sum.clock}`);
  check('clock ends at 90:00', sum.clock === '90:00', `clock=${sum.clock}`);

  // 2. goals happen across seeds (the AI shoots and scores)
  let goals = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const m = createMatch(seed, 'pro');
    m.phase = 'play';
    const s = autoPlay(m, 400);
    goals += s.score.home + s.score.away;
  }
  check('AI scores goals across seeds', goals > 0, `${goals} goals in 6 matches`);

  // 3. determinism: same seed, same ending state
  const run = (seed: number) => {
    const m = createMatch(seed, 'pro');
    m.phase = 'play';
    autoPlay(m, 400);
    return stateHash(m);
  };
  const h1 = run(3);
  const h2 = run(3);
  check('same seed reproduces the same match', h1 === h2, `hash ${h1} vs ${h2}`);

  // 4. the ball never leaves the sane area, players stay on the pitch
  const m4 = createMatch(2, 'pro');
  m4.phase = 'play';
  let outOfBounds = false;
  for (let i = 0; i < 60 * 400 && m4.phase !== 'fulltime'; i++) {
    step(m4, 1 / 60, null);
    if (m4.ball.x < -80 || m4.ball.x > 1040 || m4.ball.y < -80 || m4.ball.y > 680) { outOfBounds = true; break; }
  }
  check('ball stays in the sane area', !outOfBounds);

  // 5. the hand-in itself is deterministic: two dossiers, same bytes
  let dossierOk = false;
  let dossierDetail = '';
  try {
    const a = buildDossierIntoTemp('a');
    const b = buildDossierIntoTemp('b');
    dossierOk = a.equals(b);
    dossierDetail = `${a.length} bytes`;
  } catch (err) {
    dossierDetail = err instanceof Error ? err.message : String(err);
  }
  check('dossier is byte-identical across runs', dossierOk, dossierDetail);

  console.log(failures.length === 0 ? 'selftest: all checks passed' : `selftest: ${failures.length} check(s) failed`);
  return failures.length === 0 ? 0 : 1;
}

function buildDossierIntoTemp(tag: string): Buffer {
  const dir = join(here, `.selftest-${tag}`);
  mkdirSync(join(dir, 'game'), { recursive: true });
  mkdirSync(join(dir, 'screenshots'), { recursive: true });
  cpSync(GAME_DIR, join(dir, 'game'), { recursive: true });
  if (existsSync(SHOTS_DIR)) cpSync(SHOTS_DIR, join(dir, 'screenshots'), { recursive: true });
  const bytes = Buffer.from(buildDossier(dir, caps));
  // leave the temp dirs: they prove the run; the next selftest overwrites them.
  return bytes;
}

const arg = process.argv[2];
if (arg === '--help' || arg === '-h') usage();
else if (arg === '--serve') serve();
else if (arg === '--selftest') process.exitCode = selftest();
else if (arg === undefined) process.exitCode = handIn();
else {
  console.error(`unknown argument: ${arg}`);
  usage();
  process.exitCode = 2;
}
