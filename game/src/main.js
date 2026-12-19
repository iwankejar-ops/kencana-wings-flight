// main.js — Kencana Wings: game state, input, scoring and screens.
//
// Fly the ring line over Kencana island, then land back on the runway.
// Three courses (dawn, golden-hour volcano slalom, night mail run), a
// chase and a cockpit camera, keyboard + mouse controls, synthesized
// sound, and a landing grade to chase. Screenshot modes (?shot=1..4)
// freeze four representative moments for the entry dossier.

import { COURSES, RUNWAY, terrainHeight } from './world.js';
import { newPlane, stepFlight, clamp } from './flight.js';
import { drawScene, W, H } from './render.js';
import { FlightAudio } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const audio = new FlightAudio();
const params = new URLSearchParams(location.search);
const shot = params.get('shot');

const state = {
  mode: 'title',           // title | flying | paused | ended
  courseIndex: 0,
  course: COURSES[0],
  plane: newPlane(),
  camera: 'chase',
  ringIndex: 0,
  score: 0,
  combo: 0,
  lastRingAt: -99,
  elapsed: 0,
  time: 0,
  particles: [],
  popups: [],
  message: null,
  result: null,            // { title, lines, grade }
  best: loadBest(),
};

function loadBest() {
  try { return JSON.parse(localStorage.getItem('kencana-wings-best') || '{}'); }
  catch { return {}; }
}
function saveBest() {
  try { localStorage.setItem('kencana-wings-best', JSON.stringify(state.best)); } catch { /* private mode */ }
}

function say(text, colour = '#ffffff', seconds = 2.6) {
  state.message = { text, colour, until: state.time + seconds };
}
function popup(text, colour = '#ffd166', x = W / 2, y = H * 0.42) {
  state.popups.push({ text, colour, x, y, born: state.time });
}
function burst(x, y, z, colour, count = 42, speed = 26) {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const up = Math.sin(i * 12.9898) * 0.8;
    state.particles.push({
      x, y, z,
      vx: Math.cos(a) * speed * (0.4 + (i % 5) / 7),
      vy: up * speed * 0.55,
      vz: Math.sin(a) * speed * (0.4 + (i % 3) / 6),
      life: 1, size: 1.6 + (i % 4) * 0.7, colour,
    });
  }
}

function resetCourse(index) {
  state.courseIndex = index;
  state.course = COURSES[index];
  state.plane = newPlane();
  state.ringIndex = 0;
  state.score = 0;
  state.combo = 0;
  state.lastRingAt = -99;
  state.elapsed = 0;
  state.particles = [];
  state.popups = [];
  state.result = null;
  state.camera = 'chase';
}

function startFlight() {
  resetCourse(state.courseIndex);
  state.mode = 'flying';
  audio.ensure();
  audio.click();
  say('FULL THROTTLE — SHIFT OR MOUSE WHEEL', '#ffe9b8', 3.4);
}

// --- ring detection -------------------------------------------------------------
function checkRing() {
  const course = state.course;
  if (state.ringIndex >= course.rings.length) return;
  const ring = course.rings[state.ringIndex];
  const p = state.plane;
  const dist = Math.hypot(p.x - ring.x, p.y - ring.y, p.z - ring.z);
  if (dist > ring.r * 1.02 || p.onGround) return;
  // Accuracy: how close to the centre the crossing was.
  const accuracy = clamp(1 - dist / ring.r, 0, 1);
  const quick = state.elapsed - state.lastRingAt < 26;
  state.combo = quick ? Math.min(9, state.combo + 1) : 1;
  state.lastRingAt = state.elapsed;
  const perfect = accuracy > 0.72;
  const points = Math.round((300 + accuracy * 320 + (perfect ? 250 : 0)) * (1 + (state.combo - 1) * 0.18));
  state.score += points;
  burst(ring.x, ring.y, ring.z, perfect ? '#ffd166' : '#6fe3f2', perfect ? 64 : 42);
  popup(perfect ? `PERFECT +${points}` : `RING ${state.ringIndex + 1}  +${points}`,
    perfect ? '#ffd166' : '#aef3ff');
  if (perfect) audio.perfect(); else audio.ring(state.combo);
  state.ringIndex += 1;
  if (state.ringIndex >= course.rings.length) {
    say('ALL RINGS CLEAR — LAND ON THE RUNWAY', '#7fe3c3', 4.2);
  } else if (state.combo >= 3) {
    say(`COMBO ×${state.combo} — KEEP IT FLOWING`, '#ffd166', 1.8);
  }
}

function finishFlight(grade) {
  const par = state.course.rings.length * 24 + 70;
  const timeBonus = Math.max(0, Math.round((par - state.elapsed) * 6));
  state.score += grade.points + timeBonus;
  const key = state.course.name;
  const isBest = !state.best[key] || state.score > state.best[key];
  if (isBest) { state.best[key] = state.score; saveBest(); }
  state.mode = 'ended';
  state.result = {
    title: 'FLIGHT COMPLETE',
    grade: grade.label,
    lines: [
      `${state.course.name} — ${state.course.rings.length} rings threaded`,
      `Touchdown: ${grade.label.toLowerCase()} at ${Math.abs(grade.sink).toFixed(1)} m/s sink, ` +
        `${grade.centre.toFixed(0)} m off centreline`,
      `Landing ${grade.points} pts · time bonus ${timeBonus} pts · ` +
        `${Math.floor(state.elapsed / 60)}:${String(Math.floor(state.elapsed % 60)).padStart(2, '0')} airborne`,
      `Final score ${state.score.toLocaleString('en-US')}${isBest ? ' — new personal best!' : ` · best ${state.best[key].toLocaleString('en-US')}`}`,
    ],
  };
  audio.fanfare();
}

function crashFlight(reason) {
  state.mode = 'ended';
  burst(state.plane.x, state.plane.y + 3, state.plane.z, '#ff9d6b', 70, 30);
  state.result = {
    title: 'FLIGHT ENDED EARLY',
    grade: 'RETRY',
    lines: [
      reason,
      `Rings cleared: ${state.ringIndex} of ${state.course.rings.length} · score ${state.score.toLocaleString('en-US')}`,
      'The island forgives. The next approach is yours.',
    ],
  };
  audio.crash();
}

// --- input ------------------------------------------------------------------------
const keys = new Set();
let mouseSteer = null; // {x, y} in canvas coords while the button is held

addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (e.repeat) return;
  keys.add(k);
  audio.ensure();
  state.hideHud = state.mode === 'title' || state.mode === 'ended';
  if (state.mode === 'title') {
    if (k === '1' || k === '2' || k === '3') { state.courseIndex = Number(k) - 1; state.course = COURSES[state.courseIndex]; audio.click(); }
    if (k === 'enter' || k === ' ') startFlight();
    return;
  }
  if (state.mode === 'ended') {
    if (k === 'enter' || k === 'r') startFlight();
    if (k === 't' || k === 'escape') { state.mode = 'title'; resetCourse(state.courseIndex); }
    return;
  }
  if (k === 'p' || k === 'escape') state.mode = state.mode === 'paused' ? 'flying' : 'paused';
  if (state.mode !== 'flying') return;
  if (k === 'c') { state.camera = state.camera === 'chase' ? 'cockpit' : 'chase'; say(state.camera === 'cockpit' ? 'COCKPIT VIEW' : 'CHASE VIEW', '#cfe9fa', 1.4); }
  if (k === 'g') { state.plane.gear = !state.plane.gear; say(state.plane.gear ? 'GEAR DOWN' : 'GEAR UP', '#cfe9fa', 1.4); audio.click(); }
  if (k === 'f') { state.plane.flaps = (state.plane.flaps + 1) % 3; say(`FLAPS ${state.plane.flaps}`, '#cfe9fa', 1.4); audio.click(); }
  if (k === 'm') say(audio.toggleMute() ? 'SOUND OFF' : 'SOUND ON', '#cfe9fa', 1.4);
  if (k === 'r') startFlight();
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

function canvasPoint(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) / rect.width * W,
    y: (e.clientY - rect.top) / rect.height * H,
  };
}
canvas.addEventListener('pointerdown', (e) => {
  audio.ensure();
  const pt = canvasPoint(e);
  state.hideHud = state.mode === 'title' || state.mode === 'ended';
  if (state.mode === 'title') {
    // Course cards across the lower third.
    for (let i = 0; i < 3; i++) {
      const x = W / 2 - 468 + i * 322;
      if (pt.x > x && pt.x < x + 292 && pt.y > 452 && pt.y < 592) {
        if (state.courseIndex === i) startFlight();
        else { state.courseIndex = i; state.course = COURSES[i]; audio.click(); }
        return;
      }
    }
    startFlight();
    return;
  }
  if (state.mode === 'ended') { startFlight(); return; }
  mouseSteer = pt;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => { if (mouseSteer) mouseSteer = canvasPoint(e); });
canvas.addEventListener('pointerup', () => { mouseSteer = null; });
canvas.addEventListener('pointercancel', () => { mouseSteer = null; });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (state.mode === 'flying') {
    state.plane.throttle = clamp(state.plane.throttle - Math.sign(e.deltaY) * 0.09, 0, 1);
  }
}, { passive: false });

function readControls() {
  let pitchIn = 0, rollIn = 0, throttleDelta = 0;
  if (keys.has('arrowup') || keys.has('w')) pitchIn += 1;
  if (keys.has('arrowdown') || keys.has('s')) pitchIn -= 1;
  if (keys.has('arrowright') || keys.has('d')) rollIn += 1;
  if (keys.has('arrowleft') || keys.has('a')) rollIn -= 1;
  if (keys.has('shift')) throttleDelta += 0.55;
  if (keys.has('control')) throttleDelta -= 0.55;
  if (mouseSteer) {
    rollIn += clamp((mouseSteer.x - W / 2) / 260, -1, 1);
    pitchIn += clamp((H * 0.52 - mouseSteer.y) / 220, -1, 1);
  }
  return {
    pitchIn: clamp(pitchIn, -1, 1),
    rollIn: clamp(rollIn, -1, 1),
    throttleDelta,
    brake: keys.has('b') || keys.has(' '),
  };
}

// --- simulation step ------------------------------------------------------------------
function step(dt) {
  const p = state.plane;
  const course = state.course;
  const windAngle = 0.8; // prevailing wind from the south-west
  const wind = { x: Math.sin(windAngle) * course.wind, z: Math.cos(windAngle) * course.wind * 0.4 };
  const events = stepFlight(p, readControls(), wind, dt, state.time);
  state.elapsed += dt;
  for (const ev of events) {
    if (ev.type === 'liftoff') {
      say('AIRBORNE — FOLLOW THE GOLD RING', '#ffe9b8', 2.6);
      popup('TAKEOFF', '#aef3ff');
    } else if (ev.type === 'touchdown') {
      audio.thump(ev.grade.points < 480);
      burst(p.x, p.y - 1, p.z, 'rgba(240,244,248,0.9)', 26, 13);
      if (state.ringIndex >= course.rings.length && ev.grade.points > 0) {
        finishFlight(ev.grade);
      } else if (ev.grade.points > 0) {
        say(`${ev.grade.label} TOUCHDOWN — ${course.rings.length - state.ringIndex} RINGS STILL OUT THERE`, '#ffe9b8', 3.4);
        popup(`+${ev.grade.points} LANDING`, '#7fe3c3');
        state.score += Math.round(ev.grade.points / 2);
      } else {
        say('ROUGH FIELD — TAXI CLEAR AND TAKE OFF AGAIN', '#ffb59d', 3.4);
      }
    } else if (ev.type === 'crash') {
      crashFlight(ev.reason);
    }
  }
  if (p.stalled && Math.floor(state.time * 2.2) !== Math.floor((state.time - dt) * 2.2)) audio.stallHorn();
  checkRing();
  // Particles drift and fade.
  for (const pt of state.particles) {
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt;
    pt.vy -= 6 * dt;
    pt.life -= dt * 0.75;
  }
  state.particles = state.particles.filter((pt) => pt.life > 0);
  state.popups = state.popups.filter((pop) => state.time - pop.born < 1.7);
  audio.update(p);
}

// --- screens ------------------------------------------------------------------------------
function roundedPanel(x, y, w, h, alpha = 0.62) {
  ctx.fillStyle = `rgba(7,20,34,${alpha})`;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 18); ctx.fill();
  ctx.strokeStyle = 'rgba(150,205,240,0.4)'; ctx.lineWidth = 1.6; ctx.stroke();
}

function drawTitle() {
  // Scenic parked plane behind the panel.
  drawScene(ctx, state);
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(5,18,32,0.42)');
  grad.addColorStop(0.55, 'rgba(5,18,32,0.08)');
  grad.addColorStop(1, 'rgba(5,18,32,0.55)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  ctx.textAlign = 'center';
  ctx.font = '900 84px "Trebuchet MS", sans-serif';
  ctx.fillStyle = 'rgba(6,20,34,0.55)';
  ctx.fillText('KENCANA WINGS', W / 2 + 3, 123);
  ctx.fillStyle = '#ffffff';
  ctx.fillText('KENCANA WINGS', W / 2, 120);
  ctx.font = '800 25px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#ffd166';
  ctx.fillText('A R C H I P E L A G O   A I R   R A L L Y', W / 2, 162);
  ctx.font = '600 19px "Trebuchet MS", sans-serif';
  ctx.fillStyle = 'rgba(235,246,252,0.95)';
  ctx.fillText('Thread the golden rings over a volcanic island, then grease the landing.', W / 2, 196);

  COURSES.forEach((course, i) => {
    const x = W / 2 - 468 + i * 322, y = 452;
    const selected = i === state.courseIndex;
    roundedPanel(x, y, 292, 140, selected ? 0.78 : 0.55);
    if (selected) {
      ctx.strokeStyle = '#ffc440'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(x, y, 292, 140, 18); ctx.stroke();
    }
    ctx.textAlign = 'left';
    ctx.font = '800 13px "Trebuchet MS", sans-serif';
    ctx.fillStyle = '#ffd166';
    ctx.fillText(`COURSE ${i + 1}  ·  ${course.rings.length} RINGS`, x + 22, y + 34);
    ctx.font = '800 25px "Trebuchet MS", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(course.name, x + 22, y + 68);
    ctx.font = '600 15.5px "Trebuchet MS", sans-serif';
    ctx.fillStyle = 'rgba(215,236,248,0.92)';
    ctx.fillText(course.sub, x + 22, y + 94);
    ctx.font = '700 14px "Trebuchet MS", sans-serif';
    ctx.fillStyle = 'rgba(170,220,245,0.9)';
    const best = state.best[course.name];
    ctx.fillText(best ? `Best ${best.toLocaleString('en-US')} · click again to fly` : (selected ? 'Press ENTER or click again to fly' : 'Click to select'), x + 22, y + 120);
  });

  roundedPanel(W / 2 - 468, 612, 936, 82, 0.55);
  ctx.textAlign = 'center';
  ctx.font = '700 16.5px "Trebuchet MS", sans-serif';
  ctx.fillStyle = 'rgba(238,248,252,0.96)';
  ctx.fillText('↑↓ pitch · ←→ bank & turn · SHIFT / CTRL throttle · mouse drag steers · wheel throttle', W / 2, 644);
  ctx.fillText('C cockpit/chase · G gear · F flaps · B brake · P pause · R restart · M mute', W / 2, 672);
}

function drawEnded() {
  drawScene(ctx, state);
  ctx.fillStyle = 'rgba(5,16,28,0.45)';
  ctx.fillRect(0, 0, W, H);
  roundedPanel(W / 2 - 430, 150, 860, 400, 0.78);
  ctx.textAlign = 'center';
  ctx.font = '800 17px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#ffd166';
  ctx.fillText(state.result.title, W / 2, 212);
  ctx.font = '900 64px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(state.result.grade, W / 2, 282);
  ctx.font = '600 20px "Trebuchet MS", sans-serif';
  ctx.fillStyle = 'rgba(230,244,252,0.96)';
  state.result.lines.forEach((line, i) => ctx.fillText(line, W / 2, 342 + i * 36));
  ctx.font = '800 19px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#7fe3c3';
  ctx.fillText('ENTER — fly it again      T — course select', W / 2, 512);
}

function drawPaused() {
  drawScene(ctx, state);
  ctx.fillStyle = 'rgba(5,16,28,0.5)';
  ctx.fillRect(0, 0, W, H);
  roundedPanel(W / 2 - 300, 250, 600, 220, 0.8);
  ctx.textAlign = 'center';
  ctx.font = '900 46px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('PAUSED', W / 2, 330);
  ctx.font = '600 19px "Trebuchet MS", sans-serif';
  ctx.fillStyle = 'rgba(230,244,252,0.95)';
  ctx.fillText('P or ESC to keep flying · R to restart the course', W / 2, 382);
  ctx.fillText('Slow down, gear down, flare gently over the numbers.', W / 2, 416);
}

// --- screenshot scenes ------------------------------------------------------------------------
function setupShot(n) {
  state.mode = 'flying';
  state.hideHud = false;
  if (n === 1) {
    resetCourse(0);
    Object.assign(state.plane, {
      x: 3, y: 84, z: 190, heading: 0.03, pitch: 0.13, roll: -0.10,
      speed: 52, throttle: 0.92, vy: 7.5, gear: true, onGround: false,
    });
    state.score = 0; state.elapsed = 21; state.time = 12.4;
    say('AIRBORNE — FOLLOW THE GOLD RING', '#ffe9b8', 99);
  } else if (n === 2) {
    resetCourse(1);
    Object.assign(state.plane, {
      x: -720, y: 478, z: 1380, heading: -1.04, pitch: 0.04, roll: -0.68,
      speed: 71, throttle: 0.88, vy: 3.2, gear: false, onGround: false,
    });
    state.ringIndex = 2; state.score = 2840; state.combo = 4; state.elapsed = 96; state.time = 30.2;
    popup('PERFECT +812', '#ffd166', W / 2, H * 0.36);
    state.popups[0].born = state.time - 0.25;
  } else if (n === 3) {
    resetCourse(2);
    Object.assign(state.plane, {
      x: -18, y: 134, z: 900, heading: Math.PI - 0.02, pitch: -0.06, roll: 0.06,
      speed: 44, throttle: 0.46, vy: -3.1, gear: true, flaps: 2, onGround: false,
    });
    state.ringIndex = state.course.rings.length;
    state.score = 6910; state.elapsed = 238; state.time = 44.6;
    state.camera = 'cockpit';
    say('ALL RINGS CLEAR — LAND ON THE RUNWAY', '#7fe3c3', 99);
  } else {
    resetCourse(0);
    Object.assign(state.plane, {
      x: 3, y: RUNWAY.elevation + 2.2, z: 60, heading: 0.02, pitch: 0, roll: 0,
      speed: 9, throttle: 0.08, vy: 0, gear: true, flaps: 2, onGround: true,
    });
    state.ringIndex = state.course.rings.length;
    state.elapsed = 262; state.time = 58.1;
    state.score = 8120;
    state.mode = 'ended';
    state.hideHud = true;
    state.result = {
      title: 'FLIGHT COMPLETE',
      grade: 'GREASED IT',
      lines: [
        'Dawn Archipelago — 11 rings threaded',
        'Touchdown: greased it at 0.8 m/s sink, 3 m off centreline',
        'Landing 941 pts · time bonus 312 pts · 4:22 airborne',
        'Final score 8,120 — new personal best!',
      ],
    };
  }
  state.message && (state.message.until = state.time + 99);
}

// --- main loop -----------------------------------------------------------------------------------
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (shot) {
    // Frozen dossier moment: redraw the same instant every frame.
    if (state.mode === 'ended') drawEnded(); else drawScene(ctx, state);
    return;
  }
  state.time += dt;
  state.hideHud = state.mode === 'title' || state.mode === 'ended';
  if (state.mode === 'title') {
    // Parked on the apron, angled toward the volcano for the backdrop.
    const p = state.plane;
    p.x = 64; p.z = -268; p.y = terrainHeight(p.x, p.z) + 2.2;
    p.heading = -0.42; p.pitch = 0; p.roll = 0; p.speed = 0; p.throttle = 0.12;
    p.onGround = true; p.gear = true; p.prop += dt * 14;
    drawTitle();
  } else if (state.mode === 'flying') {
    step(dt);
    drawScene(ctx, state);
  } else if (state.mode === 'paused') {
    drawPaused();
  } else if (state.mode === 'ended') {
    for (const pt of state.particles) {
      pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt;
      pt.vy -= 6 * dt; pt.life -= dt * 0.75;
    }
    state.particles = state.particles.filter((pt) => pt.life > 0);
    drawEnded();
  }
}

if (shot) setupShot(Number(shot) || 1);
else resetCourse(0);
requestAnimationFrame(frame);
