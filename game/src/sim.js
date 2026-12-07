// Derby Day — 5-a-side street soccer: pure match simulation, no DOM.
// Runs identically in the browser and in Node (main.ts --selftest imports it).
// All randomness comes from the seeded rng, so a match is fully deterministic.

export const PITCH_W = 960;
export const PITCH_H = 600;
export const MARGIN_X = 48; // touchline-to-goal-line inset on x
export const MARGIN_Y = 44; // touchline inset on y
export const GOAL_HALF = 68; // half the goal-mouth height
export const GOAL_DEPTH = 26;
export const GOAL_Y = PITCH_H / 2;
export const HALF_REAL_SECONDS = 90; // one real second = 30 game-seconds
export const HALFTIME_PAUSE = 6;
export const GOAL_PAUSE = 3.5;
export const RESTART_PAUSE = 1.4;

export const HOME = { name: 'AZURE', short: 'AZR', color: '#2f7fe0', dark: '#1c4f92' };
export const AWAY = { name: 'CRIMSON', short: 'CRI', color: '#e0453a', dark: '#8f231b' };

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const len = (x, y) => Math.hypot(x, y) || 1;

const FORMATION = [
  // role, home-spot x (0..1 of the attacking half), y (0..1 of pitch height)
  { role: 'GK', fx: 0.06, fy: 0.5, speed: 235 },
  { role: 'DF', fx: 0.3, fy: 0.24, speed: 250 },
  { role: 'DF', fx: 0.3, fy: 0.76, speed: 250 },
  { role: 'MF', fx: 0.55, fy: 0.5, speed: 265 },
  { role: 'FW', fx: 0.76, fy: 0.5, speed: 280 },
];

export function makePlayer(team, index, attackDir) {
  const f = FORMATION[index];
  const cx = MARGIN_X + (PITCH_W - 2 * MARGIN_X) / 2;
  const baseX = attackDir > 0
    ? MARGIN_X + f.fx * (PITCH_W - 2 * MARGIN_X)
    : PITCH_W - MARGIN_X - f.fx * (PITCH_W - 2 * MARGIN_X);
  return {
    id: `${team}-${index}`,
    team,
    role: f.role,
    num: index + 1,
    x: baseX,
    y: MARGIN_Y + f.fy * (PITCH_H - 2 * MARGIN_Y),
    vx: 0,
    vy: 0,
    homeX: baseX,
    homeY: MARGIN_Y + f.fy * (PITCH_H - 2 * MARGIN_Y),
    fx: f.fx,
    fy: f.fy,
    speed: f.speed,
    stamina: 100,
    faceX: attackDir,
    faceY: 0,
    tackleT: 0,
    celebrateT: 0,
  };
}

export function createMatch(seed = 1, difficulty = 'pro') {
  const rng = mulberry32(seed);
  const diff = { amateur: 0.82, pro: 1.0, world: 1.18 }[difficulty] ?? 1.0;
  const m = {
    seed,
    difficulty,
    rng,
    aiSkill: diff,
    phase: 'title', // title | kickoff | play | goal | restart | halftime | fulltime
    phaseT: 0,
    half: 1,
    clock: 0, // game-seconds shown on the clock (0..5400)
    score: { home: 0, away: 0 },
    attackDir: { home: 1, away: -1 },
    players: [],
    ball: { x: PITCH_W / 2, y: PITCH_H / 2, vx: 0, vy: 0, owner: null, lastTouch: 'home' },
    controlledId: 'home-4',
    kickoffTeam: 'home',
    scorer: null,
    lastEvent: '',
    events: [],
    shots: { home: 0, away: 0 },
    onGoal: 0,
    possession: 'home',
    message: '',
    messageT: 0,
  };
  for (let i = 0; i < 5; i++) m.players.push(makePlayer('home', i, 1));
  for (let i = 0; i < 5; i++) m.players.push(makePlayer('away', i, -1));
  resetKickoff(m, 'home');
  return m;
}

export function clockText(m) {
  const total = Math.floor(m.clock);
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function halfText(m) {
  if (m.phase === 'fulltime') return 'FULL TIME';
  return m.half === 1 ? '1st HALF' : '2nd HALF';
}

function logEvent(m, text) {
  m.lastEvent = text;
  m.events.unshift({ clock: clockText(m), text });
  if (m.events.length > 6) m.events.pop();
}

function teamPlayers(m, team) {
  return m.players.filter((p) => p.team === team);
}

function ballOwner(m) {
  return m.ball.owner ? m.players.find((p) => p.id === m.ball.owner) : null;
}

function goalLineX(team) {
  // the x of the goal a team ATTACKS
  return team === 'home' ? PITCH_W - MARGIN_X : MARGIN_X;
}

function resetPositions(m) {
  for (const p of m.players) {
    const dir = m.attackDir[p.team];
    const f = FORMATION[p.num - 1];
    p.homeX = dir > 0
      ? MARGIN_X + f.fx * (PITCH_W - 2 * MARGIN_X)
      : PITCH_W - MARGIN_X - f.fx * (PITCH_W - 2 * MARGIN_X);
    p.homeY = MARGIN_Y + f.fy * (PITCH_H - 2 * MARGIN_Y);
    // kickoff shape: forwards and midfielders tuck in near the centre circle
    if (p.role === 'FW') {
      p.x = PITCH_W / 2 - m.attackDir[p.team] * 44;
      p.y = PITCH_H / 2 + (p.team === 'home' ? -34 : 34);
    } else if (p.role === 'MF') {
      p.x = PITCH_W / 2 - m.attackDir[p.team] * 110;
      p.y = p.homeY;
    } else {
      p.x = p.homeX;
      p.y = p.homeY;
    }
    p.vx = 0; p.vy = 0;
    p.faceX = m.attackDir[p.team];
    p.faceY = 0;
    p.celebrateT = 0;
  }
  // the kickoff taker stands on the ball
  const taker = teamPlayers(m, m.kickoffTeam).find((p) => p.role === 'FW');
  taker.x = PITCH_W / 2 - 16 * m.attackDir[m.kickoffTeam];
  taker.y = PITCH_H / 2;
  m.ball.x = PITCH_W / 2;
  m.ball.y = PITCH_H / 2;
  m.ball.vx = 0;
  m.ball.vy = 0;
  m.ball.owner = taker.id;
  m.ball.lastTouch = m.kickoffTeam;
  m.possession = m.kickoffTeam;
  m.controlledId = m.kickoffTeam === 'home' ? taker.id : 'home-4';
}

export function resetKickoff(m, team) {
  m.kickoffTeam = team;
  resetPositions(m);
  m.phase = 'kickoff';
  m.phaseT = 0;
  m.scorer = null;
}

function otherTeam(t) {
  return t === 'home' ? 'away' : 'home';
}

function teamName(m, team) {
  return team === 'home' ? HOME.name : AWAY.name;
}

function giveBall(m, player) {
  m.ball.owner = player.id;
  m.ball.lastTouch = player.team;
  m.possession = player.team;
  m.ball.vx = 0;
  m.ball.vy = 0;
}

function kickBall(m, player, dirX, dirY, power) {
  const sp = 320 + power * 520;
  const l = len(dirX, dirY);
  m.ball.vx = (dirX / l) * sp;
  m.ball.vy = (dirY / l) * sp;
  m.ball.owner = null;
  m.ball.lastTouch = player.team;
  m.shots[player.team] += power > 0.55 ? 1 : 0;
}

function nearestToBall(m, team, excludeGk = false) {
  let best = null;
  let bd = Infinity;
  for (const p of teamPlayers(m, team)) {
    if (excludeGk && p.role === 'GK') continue;
    const d = dist(p.x, p.y, m.ball.x, m.ball.y);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

function moveToward(p, tx, ty, dt, speedMul = 1) {
  const dx = tx - p.x;
  const dy = ty - p.y;
  const d = len(dx, dy);
  if (d < 4) return;
  const sp = p.speed * speedMul;
  const stepLen = Math.min(d, sp * dt);
  p.vx = (dx / d) * sp;
  p.vy = (dy / d) * sp;
  p.x += (dx / d) * stepLen;
  p.y += (dy / d) * stepLen;
  p.faceX = dx / d;
  p.faceY = dy / d;
}

function clampToPitch(p) {
  p.x = clamp(p.x, MARGIN_X - 14, PITCH_W - MARGIN_X + 14);
  p.y = clamp(p.y, MARGIN_Y - 10, PITCH_H - MARGIN_Y + 10);
}

function aiMove(m, p, dt) {
  const ball = m.ball;
  const dir = m.attackDir[p.team];
  const owner = ballOwner(m);
  const myTeamHasBall = owner && owner.team === p.team;
  const ballLoose = !owner;
  let tx = p.homeX;
  let ty = p.homeY;
  let mul = 0.85;

  if (p.role === 'GK') {
    // hold the line between the posts, shuffle with the ball, rush loose balls close by
    const gx = p.team === 'home' ? MARGIN_X + 8 : PITCH_W - MARGIN_X - 8;
    tx = gx;
    ty = GOAL_Y + clamp((ball.y - GOAL_Y) * 0.3, -40, 40);
    if (ballLoose && dist(p.x, p.y, ball.x, ball.y) < 150) { tx = ball.x; ty = ball.y; mul = 1; }
    else if (myTeamHasBall && owner && owner.role !== 'GK') { tx = gx + dir * 40; ty = GOAL_Y; }
    // a fast ball flying at the goal: the keeper reacts late, he cannot track it at full pace
    if (!ball.owner && len(ball.vx, ball.vy) > 400) {
      const flyingAtMe = (p.team === 'home' && ball.vx < 0) || (p.team === 'away' && ball.vx > 0);
      if (flyingAtMe) mul = 0.5;
    }
    moveToward(p, tx, ty, dt, mul);
    return;
  }

  if (myTeamHasBall) {
    // support: shift up the pitch toward the ball, forward makes a run in behind
    const push = 90;
    tx = p.homeX + dir * push * 0.55 + (ball.x - PITCH_W / 2) * 0.22;
    ty = p.homeY + (ball.y - PITCH_H / 2) * 0.3;
    if (p.role === 'FW' && owner.id !== p.id) {
      tx = ball.x + dir * 170;
      ty = clamp(ball.y + (p.fy - 0.5) * 260, MARGIN_Y + 30, PITCH_H - MARGIN_Y - 30);
      mul = 1;
    }
    if (owner.id === p.id) {
      // dribble upfield: push hard toward goal, veer sideways off the nearest opponent
      const opp = nearestToBall(m, otherTeam(p.team));
      const awayY = opp ? (p.y - opp.y) : 0;
      tx = p.x + dir * 220;
      ty = p.y + awayY * 0.9 + (GOAL_Y - p.y) * 0.25;
      mul = 1.0;
    }
  } else if (ballLoose) {
    const chase = nearestToBall(m, p.team, true);
    if (chase && chase.id === p.id) { tx = ball.x; ty = ball.y; mul = 1; }
    else {
      tx = p.homeX + (ball.x - PITCH_W / 2) * 0.3;
      ty = p.homeY + (ball.y - PITCH_H / 2) * 0.3;
    }
  } else {
    // defending: nearest two press, the rest goal-side
    const pressers = teamPlayers(m, p.team)
      .filter((q) => q.role !== 'GK')
      .sort((a, b) => dist(a.x, a.y, ball.x, ball.y) - dist(b.x, b.y, ball.x, ball.y))
      .slice(0, 2);
    if (pressers.some((q) => q.id === p.id)) { tx = ball.x; ty = ball.y; mul = 0.97; }
    else {
      const ownGoalX = p.team === 'home' ? MARGIN_X : PITCH_W - MARGIN_X;
      tx = (p.homeX + ownGoalX) / 2 + (ball.x - PITCH_W / 2) * 0.15;
      ty = p.homeY * 0.6 + ball.y * 0.4;
    }
  }
  // Either side's AI shoots when close and central, passes otherwise when crowded
  if (owner && owner.id === p.id) {
    const gx = goalLineX(p.team);
    const dGoal = dist(p.x, p.y, gx, GOAL_Y);
    const laneOpen = m.rng() < 0.45;
    if (dGoal < 240 && Math.abs(p.y - GOAL_Y) < 150 && laneOpen) {
      // pick a corner: keepers cover the middle, not the posts; sometimes it misses
      const side = m.rng() < 0.5 ? -1 : 1;
      const aimY = GOAL_Y + side * (25 + m.rng() * 45);
      kickBall(m, p, gx - p.x, aimY - p.y, 0.55 + m.rng() * 0.45);
      return;
    }
    const nearestOpp = nearestToBall(m, otherTeam(p.team));
    if (nearestOpp && dist(p.x, p.y, nearestOpp.x, nearestOpp.y) < 42 && m.rng() < 0.6) {
      passBall(m, p);
      return;
    }
  }
  moveToward(p, tx, ty, dt, mul * (p.team === 'away' ? m.aiSkill : 1));
}

function passBall(m, p) {
  // pick the teammate best aligned with the direction of attack, with a lead
  const dir = m.attackDir[p.team];
  let best = null;
  let bestScore = -Infinity;
  for (const q of teamPlayers(m, p.team)) {
    if (q.id === p.id || q.role === 'GK') continue;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const d = len(dx, dy);
    const forward = (dx * dir) / d;
    const score = forward * 2 - d / 500 + (q.role === 'FW' ? 0.35 : 0);
    if (score > bestScore) { bestScore = score; best = q; }
  }
  if (!best) return;
  const lead = 26;
  const tx = best.x + best.vx * 0.12 + dir * lead * 0.4;
  const ty = best.y + best.vy * 0.12;
  const d = dist(p.x, p.y, tx, ty);
  const sp = clamp(300 + d * 0.9, 320, 410); // slow enough for a teammate to trap
  const l = len(tx - p.x, ty - p.y);
  m.ball.vx = ((tx - p.x) / l) * sp;
  m.ball.vy = ((ty - p.y) / l) * sp;
  m.ball.owner = null;
  m.ball.lastTouch = p.team;
}

function separatePlayers(m) {
  const ps = m.players;
  for (let i = 0; i < ps.length; i++) {
    for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i];
      const b = ps[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = len(dx, dy);
      if (d < 24 && d > 0.01) {
        const push = (24 - d) / 2;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
      }
    }
  }
}

function bouncePosts(m) {
  const posts = [
    [MARGIN_X, GOAL_Y - GOAL_HALF], [MARGIN_X, GOAL_Y + GOAL_HALF],
    [PITCH_W - MARGIN_X, GOAL_Y - GOAL_HALF], [PITCH_W - MARGIN_X, GOAL_Y + GOAL_HALF],
  ];
  for (const [px, py] of posts) {
    const d = dist(m.ball.x, m.ball.y, px, py);
    if (d < 15 && d > 0.01) {
      const nx = (m.ball.x - px) / d;
      const ny = (m.ball.y - py) / d;
      const dot = m.ball.vx * nx + m.ball.vy * ny;
      if (dot < 0) {
        m.ball.vx -= 2 * dot * nx;
        m.ball.vy -= 2 * dot * ny;
        m.ball.vx *= 0.82;
        m.ball.vy *= 0.82;
      }
      m.ball.x = px + nx * 15;
      m.ball.y = py + ny * 15;
    }
  }
}

function checkGoal(m) {
  const b = m.ball;
  if (b.x < MARGIN_X - 4 && Math.abs(b.y - GOAL_Y) < GOAL_HALF - 4) return 'away'; // into home's goal
  if (b.x > PITCH_W - MARGIN_X + 4 && Math.abs(b.y - GOAL_Y) < GOAL_HALF - 4) return 'home';
  return null;
}

function doGoal(m, team) {
  m.score[team] += 1;
  m.phase = 'goal';
  m.phaseT = 0;
  m.scorer = team; // scoring team; the celebration picks the nearest attacker
  const gx = goalLineX(team);
  const scorer = teamPlayers(m, team)
    .filter((p) => p.role !== 'GK')
    .sort((a, b) => dist(a.x, a.y, gx, GOAL_Y) - dist(b.x, b.y, gx, GOAL_Y))[0];
  if (scorer) scorer.celebrateT = GOAL_PAUSE;
  logEvent(m, `GOAL! ${teamName(m, team)} ${m.score.home}–${m.score.away}`);
  m.message = `GOAL! ${teamName(m, team)}`;
  m.messageT = GOAL_PAUSE;
}

function restartFromOut(m, kind, team) {
  // kind: 'throw' | 'corner' | 'goalkick'
  const b = m.ball;
  if (kind === 'throw') {
    const taker = nearestToBall(m, team, true);
    b.x = clamp(b.x, MARGIN_X + 30, PITCH_W - MARGIN_X - 30);
    b.y = b.y < PITCH_H / 2 ? MARGIN_Y + 16 : PITCH_H - MARGIN_Y - 16;
    taker.x = b.x; taker.y = b.y + (b.y < PITCH_H / 2 ? 26 : -26);
    giveBall(m, taker);
  } else if (kind === 'corner') {
    const taker = teamPlayers(m, team).find((p) => p.role === 'FW');
    const leftSide = b.y < PITCH_H / 2;
    b.x = m.attackDir[team] > 0 ? PITCH_W - MARGIN_X - 14 : MARGIN_X + 14;
    b.y = leftSide ? MARGIN_Y + 14 : PITCH_H - MARGIN_Y - 14;
    taker.x = b.x - m.attackDir[team] * 30;
    taker.y = b.y + (leftSide ? 30 : -30);
    giveBall(m, taker);
  } else {
    const gk = teamPlayers(m, team).find((p) => p.role === 'GK');
    b.x = gk.x + m.attackDir[team] * 30;
    b.y = GOAL_Y;
    giveBall(m, gk);
  }
  m.phase = 'restart';
  m.phaseT = 0;
  m.message = kind === 'throw' ? 'Throw-in' : kind === 'corner' ? 'Corner!' : 'Goal kick';
  m.messageT = RESTART_PAUSE;
}

function checkOutOfBounds(m) {
  const b = m.ball;
  if (b.owner) return;
  if (b.y < MARGIN_Y - 2 || b.y > PITCH_H - MARGIN_Y + 2) {
    // touchline: throw to the team that did NOT touch it last
    restartFromOut(m, 'throw', otherTeam(b.lastTouch));
    return;
  }
  if (b.x < MARGIN_X - 2 || b.x > PITCH_W - MARGIN_X + 2) {
    // goal line outside the mouth
    const attacking = b.x > PITCH_W / 2 ? 'home' : 'away';
    if (b.lastTouch === attacking) restartFromOut(m, 'goalkick', otherTeam(attacking));
    else restartFromOut(m, 'corner', attacking);
  }
}

function tryPickup(m) {
  const b = m.ball;
  if (b.owner) return;
  const speed = len(b.vx, b.vy);
  for (const p of m.players) {
    // a fast ball is stopped only by a glove or a boot right on its line:
    // the keeper's reach shrinks against shots, so placed shots can beat him
    const reach = speed > 430 ? (p.role === 'GK' ? 12 : 9) : (p.role === 'GK' ? 23 : 17);
    const d = dist(p.x, p.y, b.x, b.y);
    if (d < reach) {
      if (speed > 560) {
        // a rocket: it can only be parried, never trapped
        b.vx *= 0.45; b.vy *= 0.45;
        b.x += (b.x - p.x) * 0.4;
        b.y += (b.y - p.y) * 0.4;
        return;
      }
      if (speed > 430 && m.rng() < 0.5) {
        // a hard shot: half the time it is parried away
        b.vx *= 0.5; b.vy *= 0.5;
        b.x += (b.x - p.x) * 0.4;
        b.y += (b.y - p.y) * 0.4;
        return;
      }
      giveBall(m, p);
      return;
    }
  }
}

function tackleCheck(m, dt) {
  const owner = ballOwner(m);
  if (!owner) return;
  for (const p of m.players) {
    if (p.team === owner.team) continue;
    const d = dist(p.x, p.y, m.ball.x, m.ball.y);
    if (d < 20) {
      p.tackleT += dt;
      if (p.tackleT > 0.5) {
        // won the ball: it spills loose toward the tackler's goal
        p.tackleT = 0;
        const dir = m.attackDir[p.team];
        m.ball.owner = null;
        m.ball.vx = dir * 190 + (m.rng() - 0.5) * 120;
        m.ball.vy = (m.rng() - 0.5) * 160;
        m.ball.lastTouch = p.team;
        m.possession = p.team;
      }
    } else {
      p.tackleT = Math.max(0, p.tackleT - dt * 2);
    }
  }
}

function updateControlled(m) {
  const owner = ballOwner(m);
  if (owner && owner.team === 'home') { m.controlledId = owner.id; return; }
  // otherwise control the home outfielder nearest the ball
  const c = nearestToBall(m, 'home', true);
  if (c) m.controlledId = c.id;
}

export function controlledPlayer(m) {
  return m.players.find((p) => p.id === m.controlledId) ?? m.players[4];
}

// One fixed step. `input` may be null (AI plays both sides, used by selftest/shots).
export function step(m, dt, input) {
  if (m.phase === 'title') return;
  if (m.phase === 'fulltime') return;

  if (m.phase === 'goal' || m.phase === 'halftime' || m.phase === 'restart') {
    m.phaseT += dt;
    if (m.phase === 'goal' && m.phaseT >= GOAL_PAUSE) {
      // the team that conceded kicks off again
      const scoringTeam = m.scorer && m.scorer.startsWith('home') ? 'home' : 'away';
      resetKickoff(m, otherTeam(scoringTeam));
    } else if (m.phase === 'halftime' && m.phaseT >= HALFTIME_PAUSE) {
      m.half = 2;
      m.attackDir.home *= -1;
      m.attackDir.away *= -1;
      resetKickoff(m, 'away');
      logEvent(m, 'Second half underway');
    } else if (m.phase === 'restart' && m.phaseT >= RESTART_PAUSE) {
      m.phase = 'play';
      m.phaseT = 0;
    }
    // ball and players idle during pauses, but keep them drawn in place
    return;
  }

  if (m.phase === 'kickoff') {
    m.phaseT += dt;
    if (m.phaseT >= 0.8) { m.phase = 'play'; m.phaseT = 0; }
    return;
  }

  // ---- play ----
  m.clock += dt * 30; // 1 real second = 30 game-seconds
  if (m.half === 1 && m.clock >= 2700) {
    m.phase = 'halftime';
    m.phaseT = 0;
    logEvent(m, `Half time: ${teamName(m, 'home')} ${m.score.home}–${m.score.away} ${teamName(m, 'away')}`);
    m.message = 'HALF TIME';
    m.messageT = HALFTIME_PAUSE;
    return;
  }
  if (m.half === 2 && m.clock >= 5400) {
    m.clock = 5400;
    m.phase = 'fulltime';
    m.phaseT = 0;
    const res = m.score.home > m.score.away ? `${HOME.name} WIN!` : m.score.home < m.score.away ? `${AWAY.name} WIN!` : 'DRAW!';
    logEvent(m, `Full time: ${HOME.name} ${m.score.home}–${m.score.away} ${AWAY.name}`);
    m.message = `FULL TIME — ${res}`;
    m.messageT = 999;
    return;
  }

  const me = controlledPlayer(m);
  const owner = ballOwner(m);

  // ---- human input on the controlled player ----
  if (input) {
    let mx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    let my = (input.down ? 1 : 0) - (input.up ? 1 : 0);
    if (input.mouseMove) { mx = input.mouseMove.x; my = input.mouseMove.y; }
    const ml = len(mx, my);
    const sprinting = input.sprint && me.stamina > 1 && ml > 0;
    if (sprinting) me.stamina = Math.max(0, me.stamina - 26 * dt);
    else me.stamina = Math.min(100, me.stamina + 13 * dt);
    if (ml > 0.01) {
      const sp = me.speed * (sprinting ? 1.32 : 1) * (me.stamina <= 0 ? 0.85 : 1);
      me.x += (mx / ml) * sp * dt;
      me.y += (my / ml) * sp * dt;
      me.faceX = mx / ml;
      me.faceY = my / ml;
      me.vx = (mx / ml) * sp;
      me.vy = (my / ml) * sp;
    } else {
      me.vx = 0; me.vy = 0;
    }
    if (input.shootPressed && owner && owner.id === me.id) {
      input.charge = 0;
    }
    if (input.shootReleased && owner && owner.id === me.id) {
      const power = clamp((input.charge ?? 0.2) / 0.6, 0.15, 1);
      const gx = goalLineX('home');
      // aim with the movement keys: hold up/down while shooting to pick a corner
      const aimY = GOAL_Y + (input.up ? -42 : input.down ? 42 : (m.rng() - 0.5) * 50);
      kickBall(m, me, gx - me.x, aimY - me.y, power);
      m.onGoal += 1;
    }
    if (input.shootPressed && !owner && dist(me.x, me.y, m.ball.x, m.ball.y) < 30) {
      const gx = goalLineX('home');
      kickBall(m, me, gx - me.x, GOAL_Y + (m.rng() - 0.5) * 80 - me.y, 0.7);
    }
    if (input.passPressed && owner && owner.id === me.id) passBall(m, me);
    if (input.mousePass && owner && owner.id === me.id) {
      // click to pass toward the clicked point: pick the teammate nearest that point
      let best = null;
      let bd = Infinity;
      for (const q of teamPlayers(m, 'home')) {
        if (q.id === me.id || q.role === 'GK') continue;
        const d = dist(q.x, q.y, input.mousePass.x, input.mousePass.y);
        if (d < bd) { bd = d; best = q; }
      }
      if (best) {
        const d = dist(me.x, me.y, best.x, best.y);
        const sp = clamp(300 + d * 0.9, 320, 410); // slow enough to trap
        const l = len(best.x - me.x, best.y - me.y);
        m.ball.vx = ((best.x - me.x) / l) * sp;
        m.ball.vy = ((best.y - me.y) / l) * sp;
        m.ball.owner = null;
        m.ball.lastTouch = 'home';
      }
    }
  }

  // ---- AI for everyone else (and for the controlled player with no input) ----
  for (const p of m.players) {
    if (input && p.id === me.id) continue;
    aiMove(m, p, dt);
    if (p.id !== me.id || !input) {
      if (p.team === 'home' && p.stamina !== undefined) p.stamina = Math.min(100, p.stamina + 8 * dt);
    }
  }

  // ---- ball ----
  const b = m.ball;
  if (b.owner) {
    const o = ballOwner(m);
    if (o) {
      const ahead = 15;
      b.x = o.x + o.faceX * ahead;
      b.y = o.y + o.faceY * ahead;
      // a dribble can never cross the line: only a kicked ball scores
      b.x = clamp(b.x, MARGIN_X + 2, PITCH_W - MARGIN_X - 2);
      b.y = clamp(b.y, MARGIN_Y + 2, PITCH_H - MARGIN_Y - 2);
      b.vx = o.vx;
      b.vy = o.vy;
    }
  } else {
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    const fr = Math.exp(-1.1 * dt);
    b.vx *= fr;
    b.vy *= fr;
    if (len(b.vx, b.vy) < 8) { b.vx = 0; b.vy = 0; }
    bouncePosts(m);
    tryPickup(m);
  }

  separatePlayers(m);
  for (const p of m.players) clampToPitch(p);
  tackleCheck(m, dt);
  updateControlled(m);

  const goal = checkGoal(m);
  if (goal) { doGoal(m, goal); return; }
  checkOutOfBounds(m);
  if (m.messageT > 0) m.messageT -= dt;
}

// Run a headless match with no human input; returns a summary. Used by --selftest and shots.
export function autoPlay(m, maxRealSeconds = 400) {
  const dt = 1 / 60;
  let steps = 0;
  const maxSteps = Math.ceil(maxRealSeconds / dt);
  while (m.phase !== 'fulltime' && steps < maxSteps) {
    step(m, dt, null);
    steps++;
  }
  return {
    steps,
    phase: m.phase,
    clock: clockText(m),
    score: { ...m.score },
    shots: { ...m.shots },
    events: m.events.map((e) => `${e.clock} ${e.text}`),
  };
}

export function stateHash(m) {
  // cheap deterministic fingerprint for the selftest's determinism check
  let h = 2166136261;
  const mix = (n) => {
    h ^= Math.floor(n * 1000) & 0xffff;
    h = Math.imul(h, 16777619) >>> 0;
  };
  mix(m.clock);
  mix(m.score.home * 7 + m.score.away);
  for (const p of m.players) { mix(p.x); mix(p.y); }
  mix(m.ball.x); mix(m.ball.y); mix(m.ball.vx); mix(m.ball.vy);
  return h.toString(16);
}
