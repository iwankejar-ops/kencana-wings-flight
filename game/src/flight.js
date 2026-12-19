// flight.js — the aeroplane: state, controls and a small honest flight model.
//
// The model is arcade but physical in the ways that matter for feel:
// throttle sets a target speed, climbing bleeds speed and diving gains it,
// lift fades below the stall speed so the nose drops and the plane sinks,
// bank angle drives the turn rate, gear and flaps add drag, and a crosswind
// pushes the ground track sideways. Landing is graded on touchdown sink,
// centreline offset, alignment and speed.

import { RUNWAY, terrainHeight, isOnRunway } from './world.js';

export const STALL_SPEED = 27;      // m/s, clean
export const MAX_SPEED = 96;        // m/s at full throttle, level

export function newPlane() {
  return {
    x: 0, y: RUNWAY.elevation + 2.2, z: -RUNWAY.halfLength + 40,
    heading: 0,           // radians, 0 = north (+z), clockwise seen from above
    pitch: 0,             // radians, positive = nose up
    roll: 0,              // radians, positive = banked right
    speed: 0,             // m/s along the flight path
    throttle: 0,          // 0..1
    vy: 0,                // vertical speed, m/s (derived, kept for HUD/grading)
    gear: true, flaps: 0, // flaps 0, 1 or 2
    onGround: true,
    stalled: false,
    prop: 0,              // propeller angle, for the blur disc
  };
}

// controls: { pitchIn, rollIn } in -1..1, throttleDelta per second,
// brake boolean. wind: { x, z } m/s. dt seconds. Returns events that
// happened this step: 'liftoff', 'touchdown' (with grade), 'crash'.
export function stepFlight(p, controls, wind, dt, time) {
  const events = [];
  const gust = Math.sin(time * 0.7) * Math.sin(time * 0.23 + 1.7);

  // --- Throttle and speed ---------------------------------------------------
  p.throttle = clamp(p.throttle + controls.throttleDelta * dt, 0, 1);
  const drag = 1 - (p.gear ? 0.07 : 0) - p.flaps * 0.09;
  let target = p.throttle * MAX_SPEED * drag;
  if (controls.brake && p.onGround) target = 0;
  // Gravity along the flight path: climb slows, dive quickens.
  target -= Math.sin(p.pitch) * 34;
  const accel = p.onGround ? 0.55 : 0.32;
  p.speed += (target - p.speed) * Math.min(1, accel * dt * 2.2);
  if (controls.brake && !p.onGround) p.speed = Math.max(STALL_SPEED - 4, p.speed - 14 * dt);
  p.speed = clamp(p.speed, 0, 128);
  p.prop += dt * (6 + p.throttle * 90);

  // --- Attitude --------------------------------------------------------------
  const authority = clamp(p.speed / 46, 0.25, 1.15); // controls bite with airflow
  if (!p.onGround || p.speed > 24) {
    p.pitch += controls.pitchIn * 0.85 * authority * dt;
  }
  p.pitch = clamp(p.pitch, -0.72, 0.62);
  if (p.onGround && p.speed < 30) p.pitch *= Math.max(0, 1 - dt * 3);

  const targetRoll = controls.rollIn * 1.05;
  p.roll += (targetRoll - p.roll) * Math.min(1, dt * 3.4);
  if (p.onGround) p.roll *= Math.max(0, 1 - dt * 5);

  // Stall: below flying speed the wing lets go — nose drops, sink builds.
  const stallAt = STALL_SPEED - p.flaps * 3.5;
  p.stalled = !p.onGround && p.speed < stallAt;
  if (p.stalled) p.pitch = Math.max(-0.5, p.pitch - dt * 0.55);

  // Bank turns the plane; on the ground, roll input steers the nosewheel.
  if (!p.onGround) {
    p.heading += Math.tan(p.roll) * 9.81 / Math.max(24, p.speed) * dt;
  } else if (p.speed > 2) {
    p.heading += controls.rollIn * 0.35 * dt * clamp(p.speed / 18, 0, 1);
  }
  p.heading = wrapAngle(p.heading);

  // --- Motion ------------------------------------------------------------------
  const groundY = terrainHeight(p.x, p.z);
  const wasGround = p.onGround;
  const prevY = p.y;

  if (p.onGround) {
    p.y = groundY + 2.2;
    p.vy = 0;
    const liftSpeed = stallAt + 6 - p.flaps * 2;
    if (p.speed > liftSpeed && p.pitch > 0.06) {
      p.onGround = false;
      events.push({ type: 'liftoff' });
    }
  }
  if (!p.onGround) {
    const climb = Math.sin(p.pitch) * p.speed;
    const sink = p.stalled ? (stallAt - p.speed) * 0.55 + 2.5 : 0.6;
    p.vy = climb - sink + gust * 0.7;
    p.y += p.vy * dt;
  }

  const fwd = Math.cos(p.pitch) * p.speed;
  p.x += (Math.sin(p.heading) * fwd + wind.x + gust * wind.x * 0.35) * dt;
  p.z += (Math.cos(p.heading) * fwd + wind.z + gust * wind.z * 0.35) * dt;

  // --- Ground contact ------------------------------------------------------------
  const floorY = terrainHeight(p.x, p.z) + 2.2;
  if (!p.onGround && p.y <= floorY) {
    p.y = floorY;
    const onRunway = isOnRunway(p.x, p.z, 4);
    const aligned = Math.abs(Math.sin(p.heading)) < 0.24; // roughly along 360/180
    const gentle = p.vy > -4.2 && Math.abs(p.roll) < 0.34 && p.pitch > -0.16;
    if (onRunway && aligned && gentle && p.gear && p.speed < 62) {
      p.onGround = true;
      p.pitch = Math.min(p.pitch, 0.05);
      events.push({ type: 'touchdown', grade: gradeLanding(p) });
    } else if (onRunway && !p.gear) {
      events.push({ type: 'crash', reason: 'Belly landing — the gear was up. Press G next time.' });
    } else if (terrainHeight(p.x, p.z) < 1.5) {
      events.push({ type: 'crash', reason: 'Ditched in the sea. The boats will fish you out.' });
    } else if (gentle && p.gear && p.speed < 40 && Math.abs(p.roll) < 0.2) {
      p.onGround = true; // a rough-field landing: survivable, no points
      events.push({ type: 'touchdown', grade: { label: 'ROUGH FIELD', points: 0, sink: p.vy } });
    } else {
      events.push({ type: 'crash', reason: crashReason(p, onRunway) });
    }
  }
  if (p.onGround && wasGround) p.y = terrainHeight(p.x, p.z) + 2.2;
  if (p.y > 1500) { p.y = 1500; p.pitch = Math.min(p.pitch, 0); }
  void prevY;
  return events;
}

function crashReason(p, onRunway) {
  if (p.vy <= -4.2) return 'Came down too hard — flare gently before touchdown.';
  if (Math.abs(p.roll) >= 0.34) return 'A wingtip caught the ground. Level the wings to land.';
  if (onRunway && p.speed >= 62) return 'Too fast over the threshold — slow down on final.';
  if (p.pitch <= -0.16) return 'Nose-first arrival. Raise the nose in the flare.';
  return 'The island wins this round. Fly the approach again.';
}

// Landing grade: sink rate is king, then centreline, alignment and speed.
export function gradeLanding(p) {
  const sink = Math.abs(Math.min(0, p.vy));
  const centre = Math.abs(p.x);
  const align = Math.abs(Math.sin(p.heading));
  let points = 1000;
  points -= sink * 130;
  points -= centre * 16;
  points -= align * 900;
  points -= Math.max(0, p.speed - 38) * 9;
  points += p.flaps * 22; // a properly configured approach earns its keep
  points = Math.max(60, Math.round(points));
  const label = points >= 880 ? 'GREASED IT' : points >= 700 ? 'SMOOTH'
    : points >= 480 ? 'FIRM' : 'HEAVY ARRIVAL';
  return { label, points, sink: p.vy, centre, speed: p.speed };
}

export function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
export function headingDeg(p) {
  return ((p.heading * 180 / Math.PI) % 360 + 360) % 360;
}
