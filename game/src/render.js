// Derby Day — canvas renderer: pitch, goals, players, ball, goal effects.
// Pure drawing from the match state; all animation state lives in `fx`.

import { PITCH_W, PITCH_H, MARGIN_X, MARGIN_Y, GOAL_HALF, GOAL_Y, GOAL_DEPTH, HOME, AWAY } from './sim.js';

const STRIPES = 12;

function teamColor(p) {
  if (p.role === 'GK') return p.team === 'home' ? '#f2c230' : '#a86fd6';
  return p.team === 'home' ? HOME.color : AWAY.color;
}
function teamDark(p) {
  if (p.role === 'GK') return p.team === 'home' ? '#9c7410' : '#5f3485';
  return p.team === 'home' ? HOME.dark : AWAY.dark;
}

function drawPitch(ctx) {
  // mow stripes
  for (let i = 0; i < STRIPES; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#2f9440' : '#2a8639';
    ctx.fillRect((PITCH_W / STRIPES) * i, 0, PITCH_W / STRIPES + 1, PITCH_H);
  }
  // surround
  ctx.fillStyle = '#237033';
  ctx.fillRect(0, 0, PITCH_W, MARGIN_Y - 14);
  ctx.fillRect(0, PITCH_H - MARGIN_Y + 14, PITCH_W, MARGIN_Y - 14);
  ctx.fillRect(0, 0, MARGIN_X - 14, PITCH_H);
  ctx.fillRect(PITCH_W - MARGIN_X + 14, 0, MARGIN_X - 14, PITCH_H);

  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.lineWidth = 3;
  // boundary
  ctx.strokeRect(MARGIN_X, MARGIN_Y, PITCH_W - 2 * MARGIN_X, PITCH_H - 2 * MARGIN_Y);
  // halfway line + centre circle
  ctx.beginPath();
  ctx.moveTo(PITCH_W / 2, MARGIN_Y);
  ctx.lineTo(PITCH_W / 2, PITCH_H - MARGIN_Y);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(PITCH_W / 2, PITCH_H / 2, 74, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(PITCH_W / 2, PITCH_H / 2, 4, 0, Math.PI * 2);
  ctx.fill();
  // penalty boxes + six-yard boxes, both ends
  for (const side of [-1, 1]) {
    const gx = side < 0 ? MARGIN_X : PITCH_W - MARGIN_X;
    const dir = side < 0 ? 1 : -1;
    ctx.strokeRect(side < 0 ? gx : gx - 132, GOAL_Y - 128, 132, 256);
    ctx.strokeRect(side < 0 ? gx : gx - 58, GOAL_Y - 76, 58, 152);
    // penalty spot + arc
    ctx.beginPath();
    ctx.arc(gx + dir * 96, GOAL_Y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(gx + dir * 96, GOAL_Y, 62, side < 0 ? -0.93 : Math.PI - 0.93, side < 0 ? 0.93 : Math.PI + 0.93);
    ctx.stroke();
    // corner arcs
    for (const cy of [MARGIN_Y, PITCH_H - MARGIN_Y]) {
      ctx.beginPath();
      ctx.arc(gx, cy, 14, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

function drawGoal(ctx, side) {
  // side -1: home goal (left), +1: away goal (right). Net sits outside the line.
  const gx = side < 0 ? MARGIN_X : PITCH_W - MARGIN_X;
  const nx0 = side < 0 ? gx - GOAL_DEPTH : gx;
  ctx.fillStyle = 'rgba(240,244,240,0.16)';
  ctx.fillRect(nx0, GOAL_Y - GOAL_HALF, GOAL_DEPTH, GOAL_HALF * 2);
  // net mesh
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const x = nx0 + (GOAL_DEPTH / 4) * i;
    ctx.beginPath(); ctx.moveTo(x, GOAL_Y - GOAL_HALF); ctx.lineTo(x, GOAL_Y + GOAL_HALF); ctx.stroke();
  }
  for (let i = 1; i < 8; i++) {
    const y = GOAL_Y - GOAL_HALF + ((GOAL_HALF * 2) / 8) * i;
    ctx.beginPath(); ctx.moveTo(nx0, y); ctx.lineTo(nx0 + GOAL_DEPTH, y); ctx.stroke();
  }
  // frame + posts
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(gx, GOAL_Y - GOAL_HALF); ctx.lineTo(nx0 + (side < 0 ? 0 : GOAL_DEPTH), GOAL_Y - GOAL_HALF);
  ctx.moveTo(gx, GOAL_Y + GOAL_HALF); ctx.lineTo(nx0 + (side < 0 ? 0 : GOAL_DEPTH), GOAL_Y + GOAL_HALF);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  for (const py of [GOAL_Y - GOAL_HALF, GOAL_Y + GOAL_HALF]) {
    ctx.beginPath(); ctx.arc(gx, py, 6, 0, Math.PI * 2); ctx.fill();
  }
}

function drawPlayer(ctx, p, isControlled, time) {
  const bounce = p.celebrateT > 0 ? Math.abs(Math.sin(time * 10)) * 7 : 0;
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.30)';
  ctx.beginPath();
  ctx.ellipse(p.x, p.y + 15, 13, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  // controlled ring
  if (isControlled) {
    ctx.strokeStyle = '#ffd23e';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(p.x, p.y - bounce, 20, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ffd23e';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - 30 - bounce);
    ctx.lineTo(p.x - 6, p.y - 40 - bounce);
    ctx.lineTo(p.x + 6, p.y - 40 - bounce);
    ctx.closePath();
    ctx.fill();
  }
  // body
  ctx.fillStyle = teamColor(p);
  ctx.strokeStyle = teamDark(p);
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(p.x, p.y - bounce, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // facing tick (starts clear of the shirt number)
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(p.x + p.faceX * 9, p.y - bounce + p.faceY * 9);
  ctx.lineTo(p.x + p.faceX * 17, p.y - bounce + p.faceY * 17);
  ctx.stroke();
  // number
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 12px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(p.num), p.x, p.y - bounce + 0.5);
  // stamina bar under the controlled player
  if (isControlled) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(p.x - 16, p.y + 22, 32, 5);
    ctx.fillStyle = p.stamina > 30 ? '#7be382' : '#ff5a4e';
    ctx.fillRect(p.x - 16, p.y + 22, 32 * (p.stamina / 100), 5);
  }
}

function drawBall(ctx, b, trail) {
  // trail
  for (let i = 0; i < trail.length; i++) {
    const t = trail[i];
    ctx.fillStyle = `rgba(255,255,255,${0.05 + (i / trail.length) * 0.16})`;
    ctx.beginPath();
    ctx.arc(t.x, t.y, 9 - (i / trail.length) * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(b.x + 3, b.y + 9, 8, 3.5, 0, 0, Math.PI * 2);
  ctx.fill();
  // ball
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#222';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(b.x, b.y, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#222';
  ctx.beginPath();
  ctx.arc(b.x - 2, b.y - 1, 2.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(b.x + 4, b.y + 3, 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(b.x + 3, b.y - 4, 1.8, 0, Math.PI * 2);
  ctx.fill();
}

export function draw(ctx, m, fx, time) {
  ctx.save();
  if (fx.shake > 0.3) {
    ctx.translate((Math.random() - 0.5) * fx.shake, (Math.random() - 0.5) * fx.shake);
  }
  drawPitch(ctx);
  drawGoal(ctx, -1);
  drawGoal(ctx, 1);
  // players, sorted so lower ones draw last
  const sorted = [...m.players].sort((a, b) => a.y - b.y);
  for (const p of sorted) drawPlayer(ctx, p, p.id === m.controlledId && m.phase === 'play', time);
  drawBall(ctx, m.ball, fx.trail);
  // goal confetti
  for (const pt of fx.particles) {
    ctx.fillStyle = pt.color;
    ctx.fillRect(pt.x, pt.y, pt.s, pt.s);
  }
  // kickoff / pause dim
  if (m.phase === 'kickoff' || m.phase === 'restart') {
    ctx.fillStyle = 'rgba(4,16,8,0.18)';
    ctx.fillRect(0, 0, PITCH_W, PITCH_H);
  }
  ctx.restore();
}
