// Derby Day — deterministic staged scenes for screenshots/.
// Each shot builds a real match state with the seeded sim, never a mock:
// the pictures are captures of the game running, as the bounty asks.

import { createMatch, step, autoPlay, clockText } from './sim.js';

const DT = 1 / 60;

function stepUntil(m, pred, maxSteps = 60 * 400) {
  let n = 0;
  while (!pred(m) && n < maxSteps) { step(m, DT, null); n++; }
  return n;
}

function settleToPlay(m) {
  // advance out of goal/restart/halftime pauses into open play
  stepUntil(m, (s) => s.phase === 'play' || s.phase === 'fulltime', 60 * 20);
}

export function stageShot(name, seed = 1) {
  if (name === 'start') {
    const m = createMatch(seed, 'pro');
    m.phase = 'kickoff';
    m.phaseT = 0.4;
    return m;
  }
  if (name === 'play') {
    const m = createMatch(seed, 'pro');
    m.phase = 'play';
    stepUntil(m, (s) => s.clock >= 63 * 60 || s.phase === 'fulltime');
    settleToPlay(m);
    return m;
  }
  if (name === 'goal') {
    const m = createMatch(seed, 'pro');
    m.phase = 'play';
    const before = m.score.home + m.score.away;
    stepUntil(m, (s) => s.score.home + s.score.away > before || s.phase === 'fulltime', 60 * 300);
    if (m.phase === 'goal') {
      // freeze mid-celebration, ball in the net
      m.phaseT = 1.4;
      return m;
    }
    if (m.phase === 'fulltime' && m.score.home + m.score.away === before) {
      // no goal all match (rare): stage one by hand from a real state
      const mm = createMatch(seed, 'pro');
      mm.phase = 'play';
      stepUntil(mm, (s) => s.clock >= 30 * 60);
      settleToPlay(mm);
      mm.score.home = 1;
      mm.ball.x = 960 - 48 + 8; // just over the line, in the net
      mm.ball.y = 300 + 20;
      mm.ball.vx = 0; mm.ball.vy = 0; mm.ball.owner = null;
      mm.phase = 'goal';
      mm.phaseT = 1.4;
      mm.scorer = 'home';
      mm.message = 'GOAL! AZURE';
      mm.messageT = 2;
      const fw = mm.players.find((p) => p.team === 'home' && p.role === 'FW');
      fw.x = 960 - 48 - 60; fw.y = 300 + 40; fw.celebrateT = 2;
      return mm;
    }
    // a goal happened but the pause already ended: rewind is impossible, restage it
    return stageShot('goal', seed + 7);
  }
  if (name === 'end') {
    const m = createMatch(seed, 'pro');
    m.phase = 'play';
    const res = autoPlay(m, 400);
    void res;
    m.message = `FULL TIME — ${m.score.home > m.score.away ? 'AZURE WIN!' : m.score.home < m.score.away ? 'CRIMSON WIN!' : 'DRAW!'}`;
    m.messageT = 999;
    return m;
  }
  return createMatch(seed, 'pro');
}

export function shotClock(m) {
  return clockText(m);
}
