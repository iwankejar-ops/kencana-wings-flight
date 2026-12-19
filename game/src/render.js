// render.js — everything the player sees.
//
// A hand-rolled 3D projector on a 2D canvas: terrain cells, runway, trees,
// houses, boats, the lighthouse, clouds and rally rings are real world
// geometry projected through a chase / cockpit camera and painter-sorted,
// with distance fog into the course palette. The aeroplane, cockpit panel
// and HUD are vector-drawn on top. No images, no libraries — every pixel is
// computed from the world state each frame.

import {
  RUNWAY, VOLCANO, LIGHTHOUSE, TREES, HOUSES, BOATS, CLOUDS,
  terrainHeight, terrainColour, hash2,
} from './world.js';
import { headingDeg, clamp } from './flight.js';

export const W = 1280, H = 720;
const FOCAL = 780;

// --- camera ------------------------------------------------------------------
function makeCamera(plane, mode, time) {
  const shake = plane.stalled ? Math.sin(time * 31) * 0.006 : 0;
  let pos, heading = plane.heading, pitch, roll;
  if (mode === 'cockpit') {
    pos = { x: plane.x, y: plane.y + 1.6, z: plane.z };
    pitch = plane.pitch + shake;
    roll = plane.roll;
  } else {
    // Chase: behind and above, looking past the plane at the course ahead.
    const back = 46, up = 15;
    const fx = Math.sin(plane.heading), fz = Math.cos(plane.heading);
    pos = {
      x: plane.x - fx * back * Math.cos(plane.pitch * 0.6),
      y: Math.max(plane.y + up - Math.sin(plane.pitch) * 18, terrainHeight(plane.x - fx * back, plane.z - fz * back) + 6),
      z: plane.z - fz * back * Math.cos(plane.pitch * 0.6),
    };
    pitch = plane.pitch * 0.55 - 0.10 + shake;
    roll = plane.roll * 0.55;
  }
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const fwd = [Math.sin(heading) * cp, sp, Math.cos(heading) * cp];
  let right = [fwd[2], 0, -fwd[0]];
  const rl = Math.hypot(right[0], right[2]) || 1;
  right = [right[0] / rl, 0, right[2] / rl];
  let up = [
    fwd[1] * right[2] - fwd[2] * right[1],
    fwd[2] * right[0] - fwd[0] * right[2],
    fwd[0] * right[1] - fwd[1] * right[0],
  ];
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const r2 = right.map((v, i) => v * cr + up[i] * sr);
  const u2 = up.map((v, i) => up[i] * cr - right[i] * sr);
  return { pos, fwd, right: r2, up: u2, heading, pitch, roll };
}

function project(cam, x, y, z) {
  const dx = x - cam.pos.x, dy = y - cam.pos.y, dz = z - cam.pos.z;
  const cz = dx * cam.fwd[0] + dy * cam.fwd[1] + dz * cam.fwd[2];
  if (cz < 3) return null;
  const cx = dx * cam.right[0] + dy * cam.right[1] + dz * cam.right[2];
  const cy = dx * cam.up[0] + dy * cam.up[1] + dz * cam.up[2];
  return { x: W / 2 + (cx / cz) * FOCAL, y: H / 2 - (cy / cz) * FOCAL, z: cz, s: FOCAL / cz };
}

function poly(ctx, pts, fill) {
  if (pts.some((p) => !p)) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function fogMix(rgb, fog, dist, ambient) {
  if (ambient < 0.75) rgb = [rgb[0] * 0.42, rgb[1] * 0.55, rgb[2] * 0.92]; // moonlit blue shift
  const f = clamp((dist - 500) / 4200, 0, 0.88);
  const r = Math.round((rgb[0] * ambient) * (1 - f) + fog[0] * f);
  const g = Math.round((rgb[1] * ambient) * (1 - f) + fog[1] * f);
  const b = Math.round((rgb[2] * ambient) * (1 - f) + fog[2] * f);
  return `rgb(${r},${g},${b})`;
}

// --- sky, sun, distant islands ------------------------------------------------
function drawSky(ctx, course, cam, time) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, course.sky[0]);
  g.addColorStop(0.55, course.sky[1]);
  g.addColorStop(0.78, course.sky[2]);
  g.addColorStop(1, course.sea);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Sun (or moon) placed by course: dawn east, sunset west, moon high south.
  const sunDir = course.night ? [0.4, 0.62, -0.68]
    : course.name.includes('Volcano') ? [-0.86, 0.20, 0.35] : [0.88, 0.30, 0.30];
  const sp = project(cam, cam.pos.x + sunDir[0] * 8000, cam.pos.y + sunDir[1] * 8000, cam.pos.z + sunDir[2] * 8000);
  if (sp && sp.x > -300 && sp.x < W + 300 && sp.y > -300 && sp.y < H) {
    const glow = ctx.createRadialGradient(sp.x, sp.y, 4, sp.x, sp.y, course.night ? 90 : 240);
    glow.addColorStop(0, course.sun);
    glow.addColorStop(0.25, course.night ? 'rgba(220,232,247,0.35)' : 'rgba(255,214,140,0.55)');
    glow.addColorStop(1, 'rgba(255,214,140,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(sp.x, sp.y, course.night ? 90 : 240, 0, 7); ctx.fill();
    ctx.fillStyle = course.sun;
    ctx.beginPath(); ctx.arc(sp.x, sp.y, course.night ? 26 : 34, 0, 7); ctx.fill();
    if (course.night) { // moon shadow bite + stars
      ctx.fillStyle = course.sky[0];
      ctx.beginPath(); ctx.arc(sp.x + 13, sp.y - 7, 22, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (let i = 0; i < 130; i++) {
        const sx = hash2(i, 71) * W, sy = hash2(71, i) * H * 0.55;
        const tw = 0.5 + 0.5 * Math.sin(time * 2 + i);
        ctx.globalAlpha = 0.35 + tw * 0.6;
        ctx.fillRect(sx, sy, 2, 2);
      }
      ctx.globalAlpha = 1;
    }
  }
  // Far sister islands on the horizon, silhouettes for depth.
  ctx.fillStyle = course.night ? 'rgba(16,34,58,0.9)' : 'rgba(70,110,140,0.45)';
  for (const [ix, iz, iw, ih] of [[-6500, 5200, 2600, 330], [6800, 3800, 2100, 250], [5200, -6800, 3000, 290], [-5800, -5600, 2300, 220]]) {
    const a = project(cam, ix - iw / 2, 0, iz), b = project(cam, ix, ih, iz), c = project(cam, ix + iw / 2, 0, iz);
    if (a && b && c) poly(ctx, [a, b, c], ctx.fillStyle);
  }
}

// --- terrain -------------------------------------------------------------------
function drawTerrain(ctx, course, cam) {
  const cells = [];
  const grids = [
    { step: 320, radius: 5400, inner: 1750 },
    { step: 96, radius: 1850, inner: 0 },
  ];
  for (const grid of grids) {
    const cx0 = Math.round(cam.pos.x / grid.step) * grid.step;
    const cz0 = Math.round(cam.pos.z / grid.step) * grid.step;
    const n = Math.ceil(grid.radius / grid.step);
    for (let i = -n; i <= n; i++) {
      for (let j = -n; j <= n; j++) {
        const x = cx0 + i * grid.step, z = cz0 + j * grid.step;
        const d = Math.hypot(x - cam.pos.x, z - cam.pos.z);
        if (d > grid.radius || d < grid.inner) continue;
        cells.push({ x, z, step: grid.step, d });
      }
    }
  }
  cells.sort((a, b) => b.d - a.d);
  for (const cell of cells) {
    const { x, z, step } = cell;
    const h00 = terrainHeight(x, z), h10 = terrainHeight(x + step, z);
    const h11 = terrainHeight(x + step, z + step), h01 = terrainHeight(x, z + step);
    const avg = (h00 + h10 + h11 + h01) / 4;
    const sea = avg < 1.2;
    const y = (h) => (sea ? 0 : Math.max(h, -2));
    const pts = [
      project(cam, x, y(h00), z), project(cam, x + step, y(h10), z),
      project(cam, x + step, y(h11), z + step), project(cam, x, y(h01), z + step),
    ];
    if (pts.some((p) => !p)) continue;
    if (pts.every((p) => p.x < -80 || p.x > W + 80 || p.y < -80 || p.y > H + 80)) continue;
    let rgb;
    if (sea) {
      const sparkle = hash2(Math.round(x / step), Math.round(z / step)) * 16;
      rgb = course.night ? [18 + sparkle, 48 + sparkle, 84] : [36 + sparkle, 118 + sparkle, 168];
    } else {
      rgb = terrainColour(x + step / 2, z + step / 2, avg);
      // Slope shading: faces tilted toward the light read brighter.
      const shade = clamp(1 + ((h00 - h11) + (h10 - h01)) / (step * 1.6), 0.68, 1.22);
      rgb = rgb.map((v) => Math.min(255, v * shade));
    }
    poly(ctx, pts, fogMix(rgb, course.fog, cell.d, course.ambient));
  }
}

// --- runway, apron, airfield buildings ------------------------------------------
function groundQuad(ctx, cam, x0, z0, x1, z1, y, fill) {
  poly(ctx, [
    project(cam, x0, y, z0), project(cam, x1, y, z0),
    project(cam, x1, y, z1), project(cam, x0, y, z1),
  ], fill);
}

function drawBox(ctx, cam, x, z, w, d, h, rot, wall, roof, course) {
  const base = terrainHeight(x, z);
  const c = Math.cos(rot), s = Math.sin(rot);
  const corner = (lx, lz, ly) => project(cam, x + lx * c - lz * s, base + ly, z + lx * s + lz * c);
  const b = [corner(-w / 2, -d / 2, 0), corner(w / 2, -d / 2, 0), corner(w / 2, d / 2, 0), corner(-w / 2, d / 2, 0)];
  const t = [corner(-w / 2, -d / 2, h), corner(w / 2, -d / 2, h), corner(w / 2, d / 2, h), corner(-w / 2, d / 2, h)];
  if ([...b, ...t].some((p) => !p)) return;
  const dist = Math.hypot(x - cam.pos.x, z - cam.pos.z);
  const wallC = fogMix(wall, course.fog, dist, course.ambient);
  const roofC = fogMix(roof, course.fog, dist, course.ambient);
  // Draw the two faces that can face the camera, then the roof prism.
  const faces = [[0, 1], [1, 2], [2, 3], [3, 0]];
  const sorted = faces
    .map(([a, bb]) => ({ a, bb, z: (b[a].z + b[bb].z) / 2 }))
    .sort((p, q) => q.z - p.z)
    .slice(0, 2);
  for (const f of sorted) poly(ctx, [b[f.a], b[f.bb], t[f.bb], t[f.a]], wallC);
  const ridge = [corner(0, -d / 2, h * 1.45), corner(0, d / 2, h * 1.45)];
  if (ridge[0] && ridge[1]) {
    poly(ctx, [t[0], t[3], ridge[1], ridge[0]], roofC);
    poly(ctx, [t[1], t[2], ridge[1], ridge[0]], roofC);
    poly(ctx, [t[0], t[1], ridge[0]], roofC);
    poly(ctx, [t[3], t[2], ridge[1]], roofC);
  }
}

function drawAirfield(ctx, course, cam, time) {
  const y = RUNWAY.elevation + 0.35;
  const hw = RUNWAY.halfWidth, hl = RUNWAY.halfLength;
  groundQuad(ctx, cam, -hw - 26, -hl - 40, hw + 26, hl + 40, y - 0.15,
    fogMix([104, 138, 84], course.fog, 600, course.ambient));           // mown strip
  groundQuad(ctx, cam, -hw, -hl, hw, hl, y,
    fogMix(course.night ? [52, 56, 66] : [74, 78, 86], course.fog, 500, course.ambient));
  // Threshold piano keys, centreline dashes, touchdown marks.
  const paint = course.night ? 'rgba(235,242,250,0.92)' : 'rgba(250,250,246,0.95)';
  for (const end of [-1, 1]) {
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      groundQuad(ctx, cam, i * 4.6 - 1.4, end * (hl - 34), i * 4.6 + 1.4, end * (hl - 6), y + 0.06, paint);
    }
    for (const side of [-1, 1]) {
      groundQuad(ctx, cam, side * 7 - 1.8, end * (hl - 120), side * 7 + 1.8, end * (hl - 92), y + 0.06, paint);
    }
  }
  for (let z = -hl + 52; z < hl - 40; z += 46) {
    groundQuad(ctx, cam, -0.9, z, 0.9, z + 24, y + 0.06, paint);
  }
  // Runway numbers, readable on approach.
  for (const [label, z, flip] of [['36', -hl + 62, 0], ['18', hl - 62, 1]]) {
    const p = project(cam, 0, y + 0.1, z);
    if (p && p.z < 1400) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(1, 0.42);
      if (flip) ctx.rotate(Math.PI);
      ctx.font = `700 ${Math.max(9, p.s * 15)}px "Trebuchet MS", sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = paint;
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }
  }
  // Edge lights + approach lights: amber jewels, brighter at night.
  const lightR = course.night ? 3.4 : 2.0;
  for (let z = -hl; z <= hl; z += 45) {
    for (const side of [-1, 1]) {
      const p = project(cam, side * (hw + 3), y + 0.8, z);
      if (!p || p.z > 2600) continue;
      ctx.fillStyle = course.night ? '#ffd98a' : 'rgba(255,220,150,0.9)';
      ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.s * 1.1, 0.8, lightR), 0, 7); ctx.fill();
    }
  }
  for (let i = 1; i <= 6; i++) {
    const p = project(cam, 0, y + 0.8, -hl - i * 34);
    if (!p) continue;
    const pulse = course.night && Math.floor(time * 2 + i) % 6 === 0;
    ctx.fillStyle = pulse ? '#ffffff' : 'rgba(190,255,205,0.95)';
    ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.s * 1.2, 0.9, 4), 0, 7); ctx.fill();
  }
  // Apron, hangar, tower, windsock.
  groundQuad(ctx, cam, hw + 8, -120, hw + 120, 60, y - 0.05,
    fogMix([128, 130, 134], course.fog, 700, course.ambient));
  drawBox(ctx, cam, 118, -60, 64, 44, 17, 0.06, [196, 198, 202], [156, 62, 48], course);
  drawBox(ctx, cam, 96, 96, 20, 20, 34, 0, [232, 230, 222], [64, 92, 120], course);
  const sockBase = project(cam, -52, RUNWAY.elevation, -180);
  const sockTop = project(cam, -52, RUNWAY.elevation + 11, -180);
  if (sockBase && sockTop) {
    ctx.strokeStyle = 'rgba(240,240,240,0.9)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(sockBase.x, sockBase.y); ctx.lineTo(sockTop.x, sockTop.y); ctx.stroke();
    const flap = Math.sin(time * 6) * 3;
    ctx.fillStyle = '#ff7a2f';
    ctx.beginPath();
    ctx.moveTo(sockTop.x, sockTop.y);
    ctx.lineTo(sockTop.x + sockTop.s * 7, sockTop.y + flap + 2);
    ctx.lineTo(sockTop.x, sockTop.y + sockTop.s * 1.6);
    ctx.closePath(); ctx.fill();
  }
}

// --- scenery: trees, houses, boats, lighthouse, volcano smoke, clouds --------
function drawScenery(ctx, course, cam, time) {
  const items = [];
  for (const t of TREES) {
    const d = Math.hypot(t.x - cam.pos.x, t.z - cam.pos.z);
    if (d < 2100) items.push({ kind: 'tree', o: t, d });
  }
  for (const hse of HOUSES) {
    const d = Math.hypot(hse.x - cam.pos.x, hse.z - cam.pos.z);
    if (d < 2600) items.push({ kind: 'house', o: hse, d });
  }
  for (const b of BOATS) {
    const d = Math.hypot(b.x - cam.pos.x, b.z - cam.pos.z);
    if (d < 5200) items.push({ kind: 'boat', o: b, d });
  }
  items.sort((a, b) => b.d - a.d);
  for (const { kind, o, d } of items) {
    if (kind === 'tree') {
      const base = project(cam, o.x, o.y, o.z);
      if (!base || base.s * 16 < 2.2) continue;
      const hgt = Math.min(118, base.s * 17 * o.s), wid = Math.min(46, base.s * 6.4 * o.s);
      const palm = o.y < 26 && o.hue > 0.55;
      if (palm) {
        ctx.strokeStyle = fogMix([122, 94, 62], course.fog, d, course.ambient);
        ctx.lineWidth = Math.max(1, base.s * 0.8);
        ctx.beginPath();
        ctx.moveTo(base.x, base.y);
        ctx.quadraticCurveTo(base.x + wid * 0.2, base.y - hgt * 0.7, base.x + wid * 0.55, base.y - hgt);
        ctx.stroke();
        ctx.strokeStyle = fogMix([46, 150, 76], course.fog, d, course.ambient);
        ctx.lineWidth = Math.max(1, base.s * 0.55);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + o.hue * 3;
          ctx.beginPath();
          ctx.moveTo(base.x + wid * 0.55, base.y - hgt);
          ctx.quadraticCurveTo(
            base.x + wid * 0.55 + Math.cos(a) * wid * 0.9, base.y - hgt - Math.abs(Math.sin(a)) * hgt * 0.22,
            base.x + wid * 0.55 + Math.cos(a) * wid * 1.5, base.y - hgt + hgt * 0.16);
          ctx.stroke();
        }
      } else {
        const greens = [[38, 112, 54], [52, 134, 62], [30, 96, 70]];
        const col = fogMix(greens[Math.floor(o.hue * 3) % 3], course.fog, d, course.ambient);
        ctx.fillStyle = col;
        for (let layer = 0; layer < 3; layer++) {
          const ly = base.y - hgt * (0.25 + layer * 0.26);
          const lw = wid * (1 - layer * 0.26);
          ctx.beginPath();
          ctx.moveTo(base.x - lw, ly);
          ctx.lineTo(base.x + lw, ly);
          ctx.lineTo(base.x, ly - hgt * 0.42);
          ctx.closePath(); ctx.fill();
        }
      }
    } else if (kind === 'house') {
      const roofs = [[168, 74, 52], [128, 84, 58], [92, 110, 128], [186, 120, 64]];
      drawBox(ctx, cam, o.x, o.z, 15, 12, 7.5, o.rot,
        [238, 230, 214], roofs[Math.floor(o.roof * 4) % 4], course);
      if (course.night) {
        const win = project(cam, o.x, o.y + 4, o.z);
        if (win && win.z < 1500) {
          ctx.fillStyle = 'rgba(255,205,110,0.95)';
          ctx.fillRect(win.x - 2, win.y - 2, 4, 4);
        }
      }
    } else {
      const base = project(cam, o.x, 0, o.z);
      if (!base) continue;
      const s = base.s;
      ctx.fillStyle = fogMix([146, 74, 52], course.fog, d, course.ambient);
      ctx.beginPath();
      ctx.moveTo(base.x - s * 11, base.y);
      ctx.lineTo(base.x + s * 11, base.y);
      ctx.lineTo(base.x + s * 6, base.y + s * 3.4);
      ctx.lineTo(base.x - s * 6, base.y + s * 3.4);
      ctx.closePath(); ctx.fill();
      if (o.sail) {
        ctx.fillStyle = course.night ? 'rgba(200,212,230,0.9)' : 'rgba(252,250,240,0.96)';
        ctx.beginPath();
        ctx.moveTo(base.x, base.y - s * 17);
        ctx.lineTo(base.x, base.y - s * 1);
        ctx.lineTo(base.x + s * 8.5, base.y - s * 1);
        ctx.closePath(); ctx.fill();
      }
    }
  }

  // Lighthouse on the south-east point, striped, beam sweeping at night.
  const lh = LIGHTHOUSE, lhY = terrainHeight(lh.x, lh.z);
  for (let i = 0; i < 5; i++) {
    const y0 = lhY + i * 8, y1 = y0 + 8, r0 = 7 - i * 0.7, r1 = 7 - (i + 1) * 0.7;
    poly(ctx, [
      project(cam, lh.x - r0, y0, lh.z), project(cam, lh.x + r0, y0, lh.z),
      project(cam, lh.x + r1, y1, lh.z), project(cam, lh.x - r1, y1, lh.z),
    ], fogMix(i % 2 ? [226, 70, 56] : [244, 242, 236], course.fog, 900, course.ambient));
  }
  const lamp = project(cam, lh.x, lhY + 44, lh.z);
  if (lamp) {
    ctx.fillStyle = course.night ? '#ffe9a8' : '#fff6d8';
    ctx.beginPath(); ctx.arc(lamp.x, lamp.y, clamp(lamp.s * 3, 2, 7), 0, 7); ctx.fill();
    if (course.night) {
      const a = time * 0.55;
      const tip = project(cam, lh.x + Math.cos(a) * 900, lhY + 30, lh.z + Math.sin(a) * 900);
      if (tip) {
        const beam = ctx.createLinearGradient(lamp.x, lamp.y, tip.x, tip.y);
        beam.addColorStop(0, 'rgba(255,233,168,0.5)');
        beam.addColorStop(1, 'rgba(255,233,168,0)');
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.moveTo(lamp.x, lamp.y);
        ctx.lineTo(tip.x, tip.y - 26);
        ctx.lineTo(tip.x, tip.y + 26);
        ctx.closePath(); ctx.fill();
      }
    }
  }

  // Volcano smoke: a slow plume of soft puffs from the crater.
  for (let i = 0; i < 16; i++) {
    const t = ((time * 0.03 + i / 16) % 1);
    const px = VOLCANO.x + t * 260 + Math.sin(i * 7 + time * 0.2) * 24;
    const py = VOLCANO.height + 60 + t * 330;
    const pz = VOLCANO.z - t * 120;
    const p = project(cam, px, py, pz);
    if (!p) continue;
    ctx.fillStyle = course.night ? `rgba(150,160,180,${0.13 * (1 - t)})` : `rgba(246,244,240,${0.20 * (1 - t)})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, clamp(p.s * (13 + t * 44), 3, 74), 0, 7);
    ctx.fill();
  }

  // Clouds: layered ellipses, drifting east, soft in every palette.
  for (const c of CLOUDS) {
    const x = ((c.x + time * c.drift + 4500) % 9000) - 4500;
    const p = project(cam, x, c.y, c.z);
    if (!p || p.z > 7500) continue;
    const wdt = p.s * c.s;
    if (wdt < 14) continue;
    ctx.fillStyle = course.night ? 'rgba(110,132,168,0.17)' : 'rgba(255,255,255,0.82)';
    for (const [ox, oy, ow] of [[0, 0, 1], [-0.45, 0.10, 0.62], [0.48, 0.08, 0.7], [0.05, -0.20, 0.55]]) {
      ctx.beginPath();
      ctx.ellipse(p.x + ox * wdt, p.y + oy * wdt * 0.32, wdt * ow * 0.62, wdt * ow * 0.20, 0, 0, 7);
      ctx.fill();
    }
  }

  // A skein of birds circling the bay, wings flapping.
  const bx = 900 + Math.cos(time * 0.05) * 700, bz = -900 + Math.sin(time * 0.05) * 700;
  ctx.strokeStyle = course.night ? 'rgba(200,215,235,0.7)' : 'rgba(40,60,80,0.75)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 9; i++) {
    const p = project(cam, bx + (i % 3) * 26 - 26, 300 + Math.sin(time + i) * 8, bz + Math.floor(i / 3) * 30);
    if (!p || p.z > 2400) continue;
    const flap = Math.sin(time * 9 + i * 1.3) * p.s * 3.2;
    ctx.beginPath();
    ctx.moveTo(p.x - p.s * 5, p.y + flap);
    ctx.quadraticCurveTo(p.x, p.y - p.s * 1.6, p.x + p.s * 5, p.y + flap);
    ctx.stroke();
  }
}

// --- rally rings ------------------------------------------------------------------
function ringNormal(course, i) {
  const r = course.rings[i];
  // Face the ring along the approach line (previous ring -> this one),
  // so it reads as a circle to a pilot flying the course.
  const prev = course.rings[i - 1] || { x: 0, y: 60, z: -360 };
  const dx = r.x - prev.x, dy = r.y - prev.y, dz = r.z - prev.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  return [dx / len, dy / len, dz / len];
}

function drawRings(ctx, course, cam, ringIndex, time) {
  const order = course.rings.map((r, i) => ({ r, i, d: Math.hypot(r.x - cam.pos.x, r.z - cam.pos.z) }))
    .sort((a, b) => b.d - a.d);
  for (const { r, i } of order) {
    if (i < ringIndex) continue; // cleared rings vanish with a burst (main.js)
    const n = ringNormal(course, i);
    // Two axes spanning the ring plane.
    let u = [n[2], 0, -n[0]];
    const ul = Math.hypot(u[0], u[2]) || 1;
    u = [u[0] / ul, 0, u[2] / ul];
    const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    const pts = [];
    for (let k = 0; k <= 36; k++) {
      const a = (k / 36) * Math.PI * 2;
      pts.push(project(cam,
        r.x + (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * r.r,
        r.y + (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * r.r,
        r.z + (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * r.r));
    }
    if (pts.some((p) => !p)) continue;
    const centre = project(cam, r.x, r.y, r.z);
    const isNext = i === ringIndex;
    const pulse = isNext ? 0.75 + Math.sin(time * 5) * 0.25 : 1;
    const colour = isNext ? `rgba(255,196,64,${pulse})` : 'rgba(84,220,235,0.75)';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = isNext ? 'rgba(255,170,40,0.30)' : 'rgba(60,190,220,0.18)';
    ctx.lineWidth = clamp(centre.s * 7, 3, 26);
    ctx.beginPath();
    pts.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
    ctx.strokeStyle = colour;
    ctx.lineWidth = clamp(centre.s * 2.6, 1.6, 10);
    ctx.beginPath();
    pts.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
    // Chevron studs around the next ring, and its number.
    if (isNext) {
      ctx.fillStyle = '#fff2cf';
      for (let k = 0; k < 8; k++) {
        const p = pts[Math.floor(k * 36 / 8)];
        ctx.beginPath(); ctx.arc(p.x, p.y, clamp(centre.s * 1.7, 1.6, 6), 0, 7); ctx.fill();
      }
      if (centre.z < 3200) {
        ctx.font = `800 ${clamp(centre.s * 17, 13, 44)}px "Trebuchet MS", sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(255,240,200,0.95)';
        ctx.fillText(String(i + 1), centre.x, centre.y - centre.s * r.r * 0.0);
      }
    }
  }
}

// --- the aeroplane (chase view) -----------------------------------------------------
function drawPlane(ctx, plane, course, cam, time) {
  // Ground shadow first: it anchors altitude better than any gauge.
  const gy = Math.max(terrainHeight(plane.x, plane.z), 0);
  const shadow = project(cam, plane.x + 14, gy + 0.6, plane.z + 8);
  const heightAbove = plane.y - gy;
  if (shadow && heightAbove < 520) {
    ctx.fillStyle = `rgba(10,30,20,${clamp(0.42 - heightAbove / 1400, 0.05, 0.42)})`;
    ctx.beginPath();
    ctx.ellipse(shadow.x, shadow.y, clamp(shadow.s * 15, 4, 90), clamp(shadow.s * 4.4, 1.5, 26), -plane.roll * 0.4, 0, 7);
    ctx.fill();
  }

  const cx = W / 2, cy = H * 0.60 - Math.sin(plane.pitch) * 46;
  const S = 1.55; // plane scale in px per "metre" of drawing space
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(plane.roll * 0.92);
  ctx.scale(S, S);

  const red = '#d63c2e', cream = '#fdf6e9', teal = '#177e89', dark = '#26313d';
  // Tailplane + fin (drawn first, behind the fuselage).
  ctx.fillStyle = red;
  ctx.beginPath(); // horizontal stabiliser
  ctx.moveTo(-52, 16); ctx.lineTo(52, 16); ctx.lineTo(38, 30); ctx.lineTo(-38, 30);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = cream;
  ctx.fillRect(-52, 21, 104, 4);
  ctx.fillStyle = red; // vertical fin with a gold sun disc
  ctx.beginPath();
  ctx.moveTo(-7, 18); ctx.lineTo(0, -34); ctx.lineTo(9, 18);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffcf5c';
  ctx.beginPath(); ctx.arc(1, -8, 6.5, 0, 7); ctx.fill();

  // Main wing: long, slightly dihedral, red tips, cream centre, teal stripe.
  const wingY = 6;
  const wing = (side) => {
    ctx.beginPath();
    ctx.moveTo(side * 10, wingY - 9);
    ctx.lineTo(side * 148, wingY - 20);
    ctx.quadraticCurveTo(side * 158, wingY - 18, side * 156, wingY - 8);
    ctx.lineTo(side * 14, wingY + 13);
    ctx.closePath();
  };
  ctx.fillStyle = cream; wing(-1); ctx.fill(); wing(1); ctx.fill();
  ctx.fillStyle = red;
  ctx.beginPath(); ctx.moveTo(-148, wingY - 20); ctx.lineTo(-116, wingY - 17); ctx.lineTo(-114, wingY + 4); ctx.lineTo(-156, wingY - 8); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(148, wingY - 20); ctx.lineTo(116, wingY - 17); ctx.lineTo(114, wingY + 4); ctx.lineTo(156, wingY - 8); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = teal; ctx.lineWidth = 3.4;
  ctx.beginPath(); ctx.moveTo(-112, wingY - 4); ctx.lineTo(-16, wingY + 6); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(112, wingY - 4); ctx.lineTo(16, wingY + 6); ctx.stroke();
  // Aileron hinge lines.
  ctx.strokeStyle = 'rgba(38,49,61,0.35)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(-108, wingY + 3); ctx.lineTo(-44, wingY + 10); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(108, wingY + 3); ctx.lineTo(44, wingY + 10); ctx.stroke();
  // Navigation lights: red left, green right, strobing white tail.
  const strobe = (time % 1.1) < 0.07;
  ctx.fillStyle = '#ff4444'; ctx.beginPath(); ctx.arc(-154, wingY - 13, 3.6, 0, 7); ctx.fill();
  ctx.fillStyle = '#37e08b'; ctx.beginPath(); ctx.arc(154, wingY - 13, 3.6, 0, 7); ctx.fill();
  if (strobe || course.night) {
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath(); ctx.arc(0, 30, strobe ? 4.4 : 2.6, 0, 7); ctx.fill();
  }

  // Fuselage: a tapered teardrop seen from behind-above.
  const body = ctx.createLinearGradient(-20, 0, 20, 0);
  body.addColorStop(0, '#e8dcc4'); body.addColorStop(0.5, cream); body.addColorStop(1, '#d9cbae');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(0, -58);
  ctx.quadraticCurveTo(19, -40, 17, -2);
  ctx.quadraticCurveTo(15, 26, 6, 40);
  ctx.lineTo(-6, 40);
  ctx.quadraticCurveTo(-15, 26, -17, -2);
  ctx.quadraticCurveTo(-19, -40, 0, -58);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = red; // cheatline
  ctx.beginPath();
  ctx.moveTo(-16.5, 2); ctx.quadraticCurveTo(0, 9, 16.5, 2);
  ctx.lineTo(15, 12); ctx.quadraticCurveTo(0, 19, -15, 12);
  ctx.closePath(); ctx.fill();
  // Canopy glass with a sky reflection.
  const glass = ctx.createLinearGradient(0, -52, 0, -14);
  glass.addColorStop(0, '#bfe6f7'); glass.addColorStop(0.55, '#4d84a8'); glass.addColorStop(1, '#2c4f6e');
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.moveTo(0, -54);
  ctx.quadraticCurveTo(12.5, -44, 11.5, -22);
  ctx.quadraticCurveTo(0, -13, -11.5, -22);
  ctx.quadraticCurveTo(-12.5, -44, 0, -54);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath(); ctx.ellipse(-4.5, -40, 3.4, 9, 0.35, 0, 7); ctx.fill();
  ctx.strokeStyle = dark; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(0, -54); ctx.lineTo(0, -15); ctx.stroke();

  // Propeller blur disc + spinner, ahead of the nose.
  if (plane.throttle > 0.03 || plane.speed > 4) {
    ctx.fillStyle = 'rgba(30,36,44,0.16)';
    ctx.beginPath(); ctx.ellipse(0, -60, 44, 7.5, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(30,36,44,0.30)'; ctx.lineWidth = 2.4;
    const pa = plane.prop;
    ctx.beginPath();
    ctx.moveTo(Math.cos(pa) * -42, -60 + Math.sin(pa) * 6.5);
    ctx.lineTo(Math.cos(pa) * 42, -60 - Math.sin(pa) * 6.5);
    ctx.stroke();
  }
  ctx.fillStyle = red;
  ctx.beginPath(); ctx.ellipse(0, -58, 6, 8, 0, 0, 7); ctx.fill();

  // Landing gear: legs, spats and wheels when down.
  if (plane.gear) {
    ctx.strokeStyle = dark; ctx.lineWidth = 3.4;
    for (const side of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(side * 13, 16); ctx.lineTo(side * 27, 40); ctx.stroke();
      ctx.fillStyle = red;
      ctx.beginPath(); ctx.ellipse(side * 28, 42, 6.5, 10, side * 0.12, 0, 7); ctx.fill();
      ctx.fillStyle = '#151a20';
      ctx.beginPath(); ctx.ellipse(side * 28, 50, 5.4, 6.4, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#cfd6dd';
      ctx.beginPath(); ctx.arc(side * 28, 50, 2.2, 0, 7); ctx.fill();
    }
    ctx.fillStyle = '#151a20';
    ctx.beginPath(); ctx.ellipse(0, 44, 3.6, 5, 0, 0, 7); ctx.fill();
  }
  // Exhaust wisps at high throttle.
  if (plane.throttle > 0.72 && !plane.onGround) {
    ctx.fillStyle = 'rgba(240,244,248,0.16)';
    for (let i = 0; i < 5; i++) {
      const t = ((time * 2.4 + i / 5) % 1);
      ctx.beginPath();
      ctx.arc((i % 2 ? 9 : -9) + Math.sin(i * 9) * 3, 34 + t * 58, 3 + t * 9, 0, 7);
      ctx.fill();
    }
  }
  ctx.restore();

  // Wingtip contrails in hard turns / at speed.
  if (!plane.onGround && (Math.abs(plane.roll) > 0.55 || plane.speed > 78)) {
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 3;
    for (const side of [-1, 1]) {
      const tipX = cx + Math.cos(plane.roll * 0.92) * side * 238;
      const tipY = cy + Math.sin(plane.roll * 0.92) * side * 238 - 20;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.quadraticCurveTo(tipX - side * 26, tipY + 66, tipX - side * 12, tipY + 138);
      ctx.stroke();
    }
  }
}

// --- cockpit view -------------------------------------------------------------------
function gauge(ctx, x, y, r, label, valueText, frac, colour) {
  ctx.fillStyle = '#10161f';
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(190,215,235,0.55)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
    ctx.strokeStyle = i % 5 === 0 ? '#e8f2fa' : 'rgba(200,220,238,0.6)';
    ctx.lineWidth = i % 5 === 0 ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * (r - 7), y + Math.sin(a) * (r - 7));
    ctx.lineTo(x + Math.cos(a) * (r - 2), y + Math.sin(a) * (r - 2));
    ctx.stroke();
  }
  const a = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
  ctx.strokeStyle = colour; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - Math.cos(a) * r * 0.18, y - Math.sin(a) * r * 0.18);
  ctx.lineTo(x + Math.cos(a) * (r - 10), y + Math.sin(a) * (r - 10));
  ctx.stroke();
  ctx.fillStyle = '#dfeaf4';
  ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill();
  ctx.font = '700 11px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(205,226,242,0.9)';
  ctx.fillText(label, x, y + r * 0.52);
  ctx.font = '800 15px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(valueText, x, y + r * 0.80);
}

function drawCockpit(ctx, plane, course, time) {
  // Nose and cowling over the panel.
  ctx.fillStyle = '#d63c2e';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 128, H * 0.72);
  ctx.quadraticCurveTo(W / 2, H * 0.615, W / 2 + 128, H * 0.72);
  ctx.lineTo(W / 2 + 190, H);
  ctx.lineTo(W / 2 - 190, H);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.20)';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 60, H * 0.695);
  ctx.quadraticCurveTo(W / 2, H * 0.63, W / 2 + 22, H * 0.685);
  ctx.lineTo(W / 2 - 8, H * 0.72);
  ctx.closePath(); ctx.fill();
  if (plane.throttle > 0.03 || plane.speed > 4) {
    ctx.fillStyle = 'rgba(26,32,40,0.15)';
    ctx.beginPath(); ctx.ellipse(W / 2, H * 0.655, 168, 17, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(26,32,40,0.34)'; ctx.lineWidth = 5;
    const pa = plane.prop;
    ctx.beginPath();
    ctx.moveTo(W / 2 - Math.cos(pa) * 160, H * 0.655 + Math.sin(pa) * 15);
    ctx.lineTo(W / 2 + Math.cos(pa) * 160, H * 0.655 - Math.sin(pa) * 15);
    ctx.stroke();
  }
  // Windshield pillars.
  ctx.fillStyle = '#232d38';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(W / 2 + side * 470, 0);
    ctx.lineTo(W / 2 + side * 560, 0);
    ctx.lineTo(W / 2 + side * 330, H * 0.80);
    ctx.lineTo(W / 2 + side * 255, H * 0.80);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillRect(0, 0, W, 26);
  // Instrument panel, lit.
  const panelY = H * 0.795;
  const grad = ctx.createLinearGradient(0, panelY, 0, H);
  grad.addColorStop(0, '#2b3644'); grad.addColorStop(1, '#141b24');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(90, H);
  ctx.lineTo(150, panelY);
  ctx.quadraticCurveTo(W / 2, panelY - 34, W - 150, panelY);
  ctx.lineTo(W - 90, H);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(150,190,220,0.35)'; ctx.lineWidth = 2;
  ctx.stroke();

  const knots = Math.round(plane.speed * 1.944);
  const feet = Math.max(0, Math.round((plane.y - RUNWAY.elevation) * 3.281));
  gauge(ctx, W / 2 - 330, panelY + 74, 56, 'AIRSPEED KT', String(knots), plane.speed / 110, '#ffd166');
  gauge(ctx, W / 2 + 330, panelY + 74, 56, 'ALTITUDE FT', feet.toLocaleString('en-US'), feet / 4200, '#7fe3c3');
  gauge(ctx, W / 2 - 178, panelY + 74, 50, 'VERT SPEED', String(Math.round(plane.vy * 197)), 0.5 + plane.vy / 36, '#9fd0ff');
  gauge(ctx, W / 2 + 178, panelY + 74, 50, 'THROTTLE %', String(Math.round(plane.throttle * 100)), plane.throttle, '#ff9d7a');

  // Attitude indicator in the middle: sky/ground ball that rolls with you.
  const ax = W / 2, ay = panelY + 74, ar = 62;
  ctx.save();
  ctx.beginPath(); ctx.arc(ax, ay, ar, 0, 7); ctx.clip();
  ctx.translate(ax, ay);
  ctx.rotate(-plane.roll);
  const pitchPx = clamp(plane.pitch, -0.7, 0.7) * 74;
  ctx.fillStyle = '#5fa8d8'; ctx.fillRect(-ar, -ar + pitchPx, ar * 2, ar);
  ctx.fillStyle = '#8a6a44'; ctx.fillRect(-ar, pitchPx, ar * 2, ar);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2;
  for (const off of [-30, -15, 15, 30]) {
    ctx.beginPath();
    ctx.moveTo(-16, pitchPx + off); ctx.lineTo(16, pitchPx + off);
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(190,215,235,0.6)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(ax, ay, ar, 0, 7); ctx.stroke();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(ax - 34, ay); ctx.lineTo(ax - 12, ay); ctx.lineTo(ax - 12, ay + 8);
  ctx.moveTo(ax + 34, ay); ctx.lineTo(ax + 12, ay); ctx.lineTo(ax + 12, ay + 8);
  ctx.stroke();
  ctx.fillStyle = '#ffd166';
  ctx.beginPath(); ctx.arc(ax, ay, 3.6, 0, 7); ctx.fill();

  // Yoke, turning with roll input; warning lamps.
  ctx.save();
  ctx.translate(W / 2, H - 26);
  ctx.rotate(plane.roll * 0.8);
  ctx.strokeStyle = '#0e1319'; ctx.lineWidth = 13; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, 30); ctx.lineTo(0, -18); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, -30, 52, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
  ctx.restore();
  if (plane.stalled && Math.floor(time * 4) % 2 === 0) {
    ctx.fillStyle = '#ff5252';
    ctx.beginPath(); ctx.arc(W / 2, panelY - 8, 9, 0, 7); ctx.fill();
    ctx.font = '800 11px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffb3ab';
    ctx.fillText('STALL', W / 2, panelY + 16);
  }
  void course;
}

// --- HUD -------------------------------------------------------------------------------
function panel(ctx, x, y, w, h, alpha = 0.52) {
  ctx.fillStyle = `rgba(8,22,36,${alpha})`;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(150,205,240,0.35)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

function drawHud(ctx, state) {
  const { plane, course, ringIndex, score, combo, elapsed, message, popups, time } = state;
  const knots = Math.round(plane.speed * 1.944);
  const feet = Math.max(0, Math.round((plane.y - RUNWAY.elevation) * 3.281));
  const hdg = Math.round(headingDeg(plane)) % 360;

  // Compass ribbon across the top.
  panel(ctx, W / 2 - 250, 16, 500, 46, 0.45);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(W / 2 - 250, 16, 500, 46, 12); ctx.clip();
  const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  for (let degRaw = Math.ceil((hdg - 72) / 5) * 5; degRaw <= hdg + 72; degRaw += 5) {
    const deg = ((degRaw % 360) + 360) % 360;
    const x = W / 2 + (degRaw - hdg) * 3.4;
    if (deg % 15 === 0) {
      ctx.strokeStyle = 'rgba(230,244,252,0.9)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, 18); ctx.lineTo(x, 32); ctx.stroke();
      ctx.font = names[deg] ? '800 17px "Trebuchet MS", sans-serif' : '700 12px "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = names[deg] ? '#ffd166' : 'rgba(220,238,250,0.85)';
      ctx.fillText(names[deg] || (deg % 30 === 0 ? String(deg / 10).padStart(2, '0') : ''), x, 54);
    } else {
      ctx.strokeStyle = 'rgba(200,226,244,0.5)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x, 18); ctx.lineTo(x, 27); ctx.stroke();
    }
  }
  ctx.restore();
  ctx.fillStyle = '#ffd166';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 8, 64); ctx.lineTo(W / 2 + 8, 64); ctx.lineTo(W / 2, 76);
  ctx.closePath(); ctx.fill();
  ctx.font = '800 15px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`HDG ${String(hdg).padStart(3, '0')}°`, W / 2, 94);

  // Speed tape (left) and altitude tape (right).
  const tape = (x, title, value, unit, step, fmt, top = 210) => {
    panel(ctx, x, top, 104, 252, 0.45);
    ctx.font = '700 11px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(190,222,244,0.9)';
    ctx.fillText(title, x + 52, top + 22);
    ctx.save();
    ctx.beginPath(); ctx.roundRect(x, top + 30, 104, 196, 8); ctx.clip();
    for (let k = -4; k <= 4; k++) {
      const v = Math.round(value / step) * step + k * step;
      if (v < 0) continue;
      const y = top + 128 - (v - value) / step * 24;
      ctx.strokeStyle = 'rgba(210,234,250,0.65)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(x + 12, y); ctx.lineTo(x + 30, y); ctx.stroke();
      ctx.font = '700 14px "Trebuchet MS", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(232,244,252,0.92)';
      ctx.fillText(fmt(v), x + 36, y + 5);
    }
    ctx.restore();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.moveTo(x + 2, top + 120); ctx.lineTo(x + 16, top + 128); ctx.lineTo(x + 2, top + 136);
    ctx.closePath(); ctx.fill();
    ctx.font = '800 21px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${fmt(value)} ${unit}`, x + 52, top + 246);
  };
  tape(22, 'AIRSPEED', knots, 'KT', 20, (v) => String(v));
  tape(W - 126, 'ALTITUDE', feet, 'FT', 200, (v) => v.toLocaleString('en-US'), 338);

  // Score block, top-left; course + clock, top-right.
  panel(ctx, 22, 16, 238, 92);
  ctx.textAlign = 'left';
  ctx.font = '700 12px "Trebuchet MS", sans-serif';
  ctx.fillStyle = 'rgba(190,222,244,0.9)';
  ctx.fillText('SCORE', 40, 42);
  ctx.font = '800 34px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(score.toLocaleString('en-US'), 40, 78);
  ctx.font = '700 14px "Trebuchet MS", sans-serif';
  ctx.fillStyle = combo > 1 ? '#ffd166' : 'rgba(205,228,246,0.8)';
  ctx.fillText(combo > 1 ? `COMBO ×${combo}` : `RINGS ${Math.min(ringIndex, course.rings.length)}/${course.rings.length}`, 150, 78);

  panel(ctx, W - 282, 16, 260, 92);
  ctx.textAlign = 'right';
  ctx.font = '800 19px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(course.name, W - 42, 46);
  const mm = Math.floor(elapsed / 60), ss = Math.floor(elapsed % 60);
  ctx.font = '700 15px "Trebuchet MS", sans-serif';
  ctx.fillStyle = 'rgba(205,228,246,0.92)';
  ctx.fillText(`TIME ${mm}:${String(ss).padStart(2, '0')}   WIND ${Math.round(course.wind * 1.944)} KT`, W - 42, 74);
  ctx.fillText(ringIndex < course.rings.length
    ? `NEXT RING ${ringIndex + 1} OF ${course.rings.length}`
    : 'LAND ON RUNWAY 36 / 18', W - 42, 98);

  // Throttle + configuration, bottom-left; vertical speed, bottom-right.
  // (Hidden in cockpit view, where the panel gauges say the same thing.)
  if (state.camera !== 'cockpit') {
  panel(ctx, 22, H - 108, 238, 88);
  ctx.textAlign = 'left';
  ctx.font = '700 12px "Trebuchet MS", sans-serif';
  ctx.fillStyle = 'rgba(190,222,244,0.9)';
  ctx.fillText('THROTTLE', 40, H - 82);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath(); ctx.roundRect(40, H - 74, 202, 14, 7); ctx.fill();
  const tg = ctx.createLinearGradient(40, 0, 242, 0);
  tg.addColorStop(0, '#37e08b'); tg.addColorStop(0.75, '#ffd166'); tg.addColorStop(1, '#ff7a4d');
  ctx.fillStyle = tg;
  ctx.beginPath(); ctx.roundRect(40, H - 74, Math.max(10, 202 * plane.throttle), 14, 7); ctx.fill();
  ctx.font = '700 14px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`GEAR ${plane.gear ? 'DOWN' : 'UP'} · FLAPS ${plane.flaps} · CHASE CAM`, 40, H - 36);

  panel(ctx, W - 260, H - 108, 238, 88);
  ctx.textAlign = 'right';
  ctx.font = '700 12px "Trebuchet MS", sans-serif';
  ctx.fillStyle = 'rgba(190,222,244,0.9)';
  ctx.fillText('VERTICAL SPEED', W - 42, H - 82);
  ctx.font = '800 26px "Trebuchet MS", sans-serif';
  ctx.fillStyle = plane.vy < -5 ? '#ff8f7a' : '#ffffff';
  ctx.fillText(`${plane.vy >= 0 ? '+' : ''}${Math.round(plane.vy * 197)} FPM`, W - 42, H - 50);
  ctx.font = '700 14px "Trebuchet MS", sans-serif';
  ctx.fillStyle = 'rgba(205,228,246,0.92)';
  const agl = Math.max(0, Math.round((plane.y - Math.max(terrainHeight(plane.x, plane.z), 0)) * 3.281));
  ctx.fillText(`ABOVE GROUND ${agl.toLocaleString('en-US')} FT`, W - 42, H - 28);
  }

  // Minimap: island, runway, rings, plane arrow.
  const mx = W - 282, my = 118, mw = 260, mh = 208;
  panel(ctx, mx, my, mw, mh, 0.5);
  const toMap = (x, z) => [mx + mw / 2 + x / 34, my + mh / 2 - z / 34];
  ctx.fillStyle = 'rgba(84,168,96,0.85)';
  ctx.beginPath();
  ctx.ellipse(mx + mw / 2, my + mh / 2, 70, 90, 0, 0, 7);
  ctx.fill();
  ctx.fillStyle = 'rgba(150,130,105,0.95)';
  const [vx, vy] = toMap(VOLCANO.x, VOLCANO.z);
  ctx.beginPath(); ctx.arc(vx, vy, 13, 0, 7); ctx.fill();
  ctx.strokeStyle = '#f2f5f7'; ctx.lineWidth = 4;
  const [r0x, r0y] = toMap(0, -RUNWAY.halfLength), [r1x, r1y] = toMap(0, RUNWAY.halfLength);
  ctx.beginPath(); ctx.moveTo(r0x, r0y); ctx.lineTo(r1x, r1y); ctx.stroke();
  course.rings.forEach((r, i) => {
    if (i < ringIndex) return;
    const [rx, ry] = toMap(r.x, r.z);
    ctx.strokeStyle = i === ringIndex ? '#ffc440' : 'rgba(84,220,235,0.8)';
    ctx.lineWidth = i === ringIndex ? 3 : 1.8;
    ctx.beginPath(); ctx.arc(rx, ry, i === ringIndex ? 7 : 5, 0, 7); ctx.stroke();
  });
  const [px, py] = toMap(plane.x, plane.z);
  ctx.save();
  ctx.translate(clamp(px, mx + 8, mx + mw - 8), clamp(py, my + 8, my + mh - 8));
  ctx.rotate(plane.heading);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3); ctx.lineTo(-6, 7);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.font = '700 10px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(205,228,246,0.9)';
  ctx.fillText('KENCANA ISLAND', mx + 12, my + 18);

  // Guidance arrow to the next ring (or the runway), under the compass.
  const target = ringIndex < course.rings.length ? course.rings[ringIndex] : { x: 0, z: 0 };
  const bearing = Math.atan2(target.x - plane.x, target.z - plane.z);
  let rel = bearing - plane.heading;
  while (rel > Math.PI) rel -= Math.PI * 2;
  while (rel < -Math.PI) rel += Math.PI * 2;
  const dist = Math.hypot(target.x - plane.x, target.z - plane.z);
  ctx.save();
  ctx.translate(W / 2, 128);
  ctx.rotate(rel);
  ctx.fillStyle = ringIndex < course.rings.length ? '#ffc440' : '#7fe3c3';
  ctx.beginPath();
  ctx.moveTo(0, -17); ctx.lineTo(10, 8); ctx.lineTo(0, 2); ctx.lineTo(-10, 8);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.font = '700 13px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(240,248,252,0.95)';
  ctx.fillText(`${(dist / 1000).toFixed(1)} KM`, W / 2, 162);

  // Centre message + floating score popups + stall warning.
  if (message && message.until > time) {
    ctx.font = '800 30px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(6,18,30,0.45)';
    const wdt = ctx.measureText(message.text).width + 44;
    ctx.beginPath(); ctx.roundRect(W / 2 - wdt / 2, 176, wdt, 48, 12); ctx.fill();
    ctx.fillStyle = message.colour || '#ffffff';
    ctx.fillText(message.text, W / 2, 210);
  }
  for (const pop of popups) {
    const age = time - pop.born;
    if (age > 1.6) continue;
    ctx.globalAlpha = 1 - age / 1.6;
    ctx.font = '800 27px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = pop.colour || '#ffd166';
    ctx.fillText(pop.text, pop.x, pop.y - age * 54);
    ctx.globalAlpha = 1;
  }
  if (plane.stalled && Math.floor(time * 3) % 2 === 0) {
    ctx.font = '900 34px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ff5252';
    ctx.fillText('⚠ STALL — NOSE DOWN, ADD POWER', W / 2, 268);
  }
}

// --- particles (ring bursts, touchdown smoke) ------------------------------------------
function drawParticles(ctx, particles, cam) {
  for (const pt of particles) {
    const p = project(cam, pt.x, pt.y, pt.z);
    if (!p) continue;
    ctx.globalAlpha = clamp(pt.life, 0, 1);
    ctx.fillStyle = pt.colour;
    ctx.beginPath();
    ctx.arc(p.x, p.y, clamp(p.s * pt.size, 1, 9), 0, 7);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

// --- full scene ----------------------------------------------------------------------------
export function drawScene(ctx, state) {
  const cam = makeCamera(state.plane, state.camera, state.time);
  drawSky(ctx, state.course, cam, state.time);
  drawTerrain(ctx, state.course, cam);
  drawAirfield(ctx, state.course, cam, state.time);
  drawScenery(ctx, state.course, cam, state.time);
  drawRings(ctx, state.course, cam, state.ringIndex, state.time);
  drawParticles(ctx, state.particles, cam);
  if (state.camera === 'cockpit') drawCockpit(ctx, state.plane, state.course, state.time);
  else drawPlane(ctx, state.plane, state.course, cam, state.time);
  // Speed lines at the edges when fast: motion you can feel in a still.
  if (state.plane.speed > 72 && !state.plane.onGround) {
    ctx.strokeStyle = `rgba(255,255,255,${clamp((state.plane.speed - 72) / 90, 0, 0.4)})`;
    ctx.lineWidth = 2.4;
    for (let i = 0; i < 14; i++) {
      const side = i % 2 ? 1 : -1;
      const y = 60 + hash2(i, Math.floor(state.time * 9)) * (H - 120);
      const x = side < 0 ? 14 + hash2(i, 3) * 90 : W - 14 - hash2(i, 3) * 90;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - side * 64, y + (y - H / 2) * 0.12);
      ctx.stroke();
    }
  }
  if (!state.hideHud) drawHud(ctx, state);
  return cam;
}
