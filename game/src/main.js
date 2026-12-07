// Derby Day — browser boot: input (keyboard + mouse), game loop, HUD, sound.
// The match itself lives in sim.js; the pictures in render.js; shots in shots.js.

import { createMatch, step, clockText, halfText, controlledPlayer, PITCH_W, PITCH_H, MARGIN_X, GOAL_Y } from './sim.js';
import { draw } from './render.js';
import { stageShot } from './shots.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const el = (id) => document.getElementById(id);
const scoreH = el('scoreH');
const scoreA = el('scoreA');
const clockEl = el('clock');
const halfEl = el('half');
const feedEl = el('feed');
const bannerEl = el('banner');
const titleEl = el('title');
const powerEl = el('power');
const powerFill = el('powerFill');
const powerLabel = el('powerLabel');

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const SEED = Number(params.get('seed') || '1') || 1;

const fx = { particles: [], shake: 0, trail: [] };
let match = createMatch(SEED, 'pro');
let difficulty = 'pro';
let paused = false;
let muted = false;
let time = 0;
let audio = null;

// ---------------- sound: tiny WebAudio bleeps, no files, no network ----------------
function ac() {
  if (!audio) {
    try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; }
  }
  if (audio && audio.state === 'suspended') audio.resume().catch(() => {});
  return audio;
}
function tone(freq, dur, type = 'square', vol = 0.05, when = 0) {
  if (muted) return;
  const a = ac();
  if (!a) return;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, a.currentTime + when);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + when + dur);
  o.connect(g).connect(a.destination);
  o.start(a.currentTime + when);
  o.stop(a.currentTime + when + dur + 0.02);
}
function whistle(long = false) {
  tone(2350, long ? 0.5 : 0.16, 'square', 0.045);
  tone(2350, long ? 0.5 : 0.16, 'square', 0.045, long ? 0.55 : 0.2);
  if (long) tone(2350, 0.7, 'square', 0.045, 1.1);
}
function kickSound() { tone(140, 0.09, 'sine', 0.09); }
function goalSound() {
  [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'triangle', 0.06, i * 0.09));
  tone(2093, 0.4, 'sine', 0.04, 0.4);
}

// ---------------- input ----------------
const keys = {};
let charge = 0;
let charging = false;
const edge = { shootPressed: false, shootReleased: false, passPressed: false, mousePass: null, mouseMove: null };

function keyDir() {
  return {
    up: keys['arrowup'] || keys['w'],
    down: keys['arrowdown'] || keys['s'],
    left: keys['arrowleft'] || keys['a'],
    right: keys['arrowright'] || keys['d'],
    sprint: keys['shift'],
  };
}

let mouseDownAt = null;
let mouseDownPos = null;
let mousePos = null;

function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * PITCH_W, y: ((e.clientY - r.top) / r.height) * PITCH_H };
}

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
  if (e.repeat) return;
  keys[k] = true;
  if (k === ' ') {
    if (match.phase === 'play' && !charging) { charging = true; charge = 0; edge.shootPressed = true; }
  }
  if (k === 'x') edge.passPressed = true;
  if (k === 'p') togglePause();
  if (k === 'r') restartMatch();
  if (k === 'm') { muted = !muted; }
  if (k === 'enter' && match.phase === 'title') startMatch();
});
window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  keys[k] = false;
  if (k === ' ' && charging) {
    charging = false;
    edge.shootReleased = true;
    edge.charge = charge;
    charge = 0;
  }
});
canvas.addEventListener('mousedown', (e) => {
  mouseDownAt = performance.now();
  mouseDownPos = canvasPos(e);
  mousePos = mouseDownPos;
});
canvas.addEventListener('mousemove', (e) => {
  mousePos = canvasPos(e);
  if (mouseDownAt !== null && mousePos && mouseDownPos) {
    const dx = mousePos.x - mouseDownPos.x;
    const dy = mousePos.y - mouseDownPos.y;
    if (Math.hypot(dx, dy) > 24) {
      // hold-and-drag steers the controlled player toward the cursor
      const me = controlledPlayer(match);
      const mx = mousePos.x - me.x;
      const my = mousePos.y - me.y;
      const l = Math.hypot(mx, my) || 1;
      edge.mouseMove = { x: mx / l, y: my / l };
    }
  }
});
canvas.addEventListener('mouseup', (e) => {
  const up = canvasPos(e);
  const quick = mouseDownAt !== null && performance.now() - mouseDownAt < 220;
  const still = mouseDownPos && Math.hypot(up.x - mouseDownPos.x, up.y - mouseDownPos.y) < 9;
  if (quick && still && match.phase === 'play') edge.mousePass = up; // click: pass toward that spot
  mouseDownAt = null;
  mouseDownPos = null;
  edge.mouseMove = null;
});
canvas.addEventListener('mouseleave', () => { mouseDownAt = null; edge.mouseMove = null; });

// ---------------- match flow ----------------
function startMatch() {
  match = createMatch((Math.random() * 1e9) | 0, difficulty);
  match.phase = 'kickoff';
  titleEl.classList.add('hidden');
  paused = false;
  fx.particles = [];
  fx.shake = 0;
  whistle();
  showBanner('KICK OFF', 'Azure vs Crimson — 90 minutes', 1200);
}
function restartMatch() {
  if (match.phase === 'title') return;
  startMatch();
}
function togglePause() {
  if (match.phase !== 'play' && !paused) return;
  paused = !paused;
  showBanner(paused ? 'PAUSED' : '', paused ? 'Press P to resume' : '', paused ? 999999 : 0);
  if (!paused) bannerEl.classList.remove('show');
}
function showBanner(text, sub, ms) {
  if (!text) { bannerEl.classList.remove('show'); return; }
  bannerEl.innerHTML = `${text}${sub ? `<small>${sub}</small>` : ''}`;
  bannerEl.classList.add('show');
  clearTimeout(showBanner._t);
  if (ms && ms < 99999) showBanner._t = setTimeout(() => bannerEl.classList.remove('show'), ms);
}

// difficulty buttons + kick-off button (mouse play, as well as keyboard)
document.querySelectorAll('.dbtn').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('.dbtn').forEach((x) => x.classList.remove('sel'));
    b.classList.add('sel');
    difficulty = b.dataset.diff;
    tone(660, 0.07, 'triangle', 0.04);
  });
});
el('playBtn').addEventListener('click', startMatch);

// ---------------- HUD ----------------
let lastFeedKey = '';
let lastPhase = '';
let lastScore = '';
function updateHud() {
  const s = `${match.score.home}-${match.score.away}`;
  if (s !== lastScore) {
    lastScore = s;
    scoreH.textContent = String(match.score.home);
    scoreA.textContent = String(match.score.away);
  }
  clockEl.textContent = clockText(match);
  halfEl.textContent = halfText(match);
  const feedKey = match.events.map((e) => e.clock + e.text).join('|');
  if (feedKey !== lastFeedKey) {
    lastFeedKey = feedKey;
    feedEl.innerHTML = match.events.slice(0, 4).map((e) => `<div>${e.clock} — ${e.text}</div>`).join('');
  }
  // banner follows the match message
  if (match.phase !== lastPhase) {
    if (match.phase === 'goal') {
      goalSound();
      const gx = match.scorer === 'home' ? PITCH_W - MARGIN_X : MARGIN_X;
      burstConfetti(gx, GOAL_Y);
      fx.shake = 9;
      showBanner('GOAL!', `${match.score.home} – ${match.score.away}`, 2600);
    }
    else if (match.phase === 'halftime') { whistle(); showBanner('HALF TIME', `${match.score.home} – ${match.score.away}`, 4000); }
    else if (match.phase === 'fulltime') { whistle(true); showBanner('FULL TIME', match.message.replace('FULL TIME — ', ''), 999999); }
    else if (match.phase === 'restart' && match.message) { showBanner(match.message, '', 1100); }
    lastPhase = match.phase;
  }
  // shot power bar
  if (charging && match.phase === 'play') {
    powerEl.classList.add('show');
    powerLabel.classList.add('show');
    powerFill.style.width = `${Math.min(100, (charge / 0.6) * 100)}%`;
  } else {
    powerEl.classList.remove('show');
    powerLabel.classList.remove('show');
  }
}

function burstConfetti(gx, gy) {
  const colors = ['#ffd23e', '#ffffff', '#2f7fe0', '#e0453a', '#7be382'];
  for (let i = 0; i < 90; i++) {
    fx.particles.push({
      x: gx + (Math.random() - 0.5) * 160,
      y: gy + (Math.random() - 0.5) * 160,
      vx: (Math.random() - 0.5) * 260,
      vy: 40 + Math.random() * 160,
      s: 3 + Math.random() * 5,
      color: colors[(Math.random() * colors.length) | 0],
      life: 1.6 + Math.random(),
    });
  }
}

function updateFx(dt) {
  for (const pt of fx.particles) {
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vy += 160 * dt;
    pt.life -= dt;
  }
  fx.particles = fx.particles.filter((p) => p.life > 0 && p.y < PITCH_H + 20);
  fx.shake = Math.max(0, fx.shake - dt * 22);
  fx.trail.unshift({ x: match.ball.x, y: match.ball.y });
  if (fx.trail.length > 7) fx.trail.pop();
}

// ---------------- main loop ----------------
let last = performance.now();
let acc = 0;
const DT = 1 / 60;
function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = Math.min(0.1, (now - last) / 1000);
  last = now;
  time += elapsed;
  if (!paused && match.phase !== 'title') {
    acc += elapsed;
    let guard = 0;
    while (acc >= DT && guard++ < 5) {
      acc -= DT;
      if (charging) charge = Math.min(0.6, charge + DT);
      const input = { ...keyDir(), shootPressed: edge.shootPressed, shootReleased: edge.shootReleased, charge: edge.charge, passPressed: edge.passPressed, mousePass: edge.mousePass, mouseMove: edge.mouseMove };
      const hadOwner = match.ball.owner !== null;
      step(match, DT, input);
      if (hadOwner && match.ball.owner === null) kickSound(); // a kick or pass left the foot
      edge.shootPressed = false;
      edge.shootReleased = false;
      edge.passPressed = false;
      edge.mousePass = null;
      edge.charge = 0;
    }
  }
  updateFx(elapsed);
  updateHud();
  draw(ctx, match, fx, time);
}

// ---------------- shot mode: one deterministic frame, then signal readiness ----------------
if (SHOT) {
  match = stageShot(SHOT, SEED);
  titleEl.classList.add('hidden');
  updateHud();
  updateFx(0.016);
  draw(ctx, match, fx, 1.2);
  // re-show the banner after updateHud: its timed one would already have
  // expired under virtual time in a headless capture
  if (match.phase === 'goal') {
    const gx = match.scorer === 'home' ? PITCH_W - MARGIN_X : MARGIN_X;
    burstConfetti(gx, GOAL_Y);
    showBanner('GOAL!', `${match.score.home} – ${match.score.away}`, 999999);
    draw(ctx, match, fx, 1.2);
  }
  if (match.phase === 'fulltime') showBanner('FULL TIME', match.message.replace('FULL TIME — ', ''), 999999);
  window.__shotReady = true;
  document.title = `Derby Day — shot ${SHOT}`;
} else {
  match.phase = 'title';
  updateHud();
  draw(ctx, match, fx, 0);
  requestAnimationFrame(frame);
}
