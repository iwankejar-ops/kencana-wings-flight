// world.js — the island of Kencana: terrain height, biome colours, the
// runway, scattered scenery and the three rally courses.
//
// Coordinates are metres: x east, y up, z north. The runway lies along the
// z axis at the island's waist, heading 360/180, its surface at y = 14.
// Everything here is deterministic (seeded hashes, no Math.random), so a
// screenshot and a replay always show the same island.

export const RUNWAY = {
  halfWidth: 19,        // metres either side of the centreline
  halfLength: 360,      // metres either side of the midpoint
  elevation: 14,
  headingDeg: 360,
};

export const VOLCANO = { x: -1150, z: 1750, height: 460, radius: 950 };
export const LIGHTHOUSE = { x: 1480, z: -1250 };

// A small integer hash -> [0,1). Used for trees, houses, waves, clouds.
export function hash2(a, b) {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = (h ^ (h >> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

function smoothstep(a, b, t) {
  const k = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

// Rolling-hill noise from layered sines: cheap, smooth, no tables.
function hills(x, z) {
  return (
    Math.sin(x * 0.0016 + z * 0.0009) * 26 +
    Math.sin(x * 0.0041 - z * 0.0027) * 13 +
    Math.sin((x + z) * 0.009) * 5 +
    Math.cos(x * 0.0007 - z * 0.0013) * 34
  );
}

// Terrain height at (x, z). Sea level is y = 0; anything below is seabed.
export function terrainHeight(x, z) {
  // Island body: an ellipse falling away to the sea on every side.
  const d = Math.hypot(x / 2350, z / 3050);
  let y = 95 * (1 - smoothstep(0.35, 1.12, d)) - 26 * smoothstep(0.9, 1.35, d);
  y += hills(x, z) * (1 - smoothstep(0.75, 1.1, d));

  // Mount Kencana, the volcano in the north-west, with a crater dip.
  const vd = Math.hypot(x - VOLCANO.x, z - VOLCANO.z);
  const cone = Math.max(0, 1 - vd / VOLCANO.radius);
  y += VOLCANO.height * Math.pow(cone, 1.55);
  if (vd < 150) y -= 46 * (1 - vd / 150); // crater bowl

  // A shoulder of high ground in the south-east, so the island is not a disc.
  const sd = Math.hypot(x - 1250, z + 1650);
  y += 120 * Math.pow(Math.max(0, 1 - sd / 1150), 1.8);

  // Rice terraces on the gentle eastern slopes: quantise the height in bands.
  if (x > 260 && x < 1350 && z > -700 && z < 1150 && y > 18 && y < 95) {
    const band = 7;
    const q = Math.round(y / band) * band;
    y = y * 0.35 + q * 0.65;
  }

  // Flatten the airfield plateau around the runway and its apron.
  const ax = Math.abs(x), az = Math.abs(z);
  const flat = (1 - smoothstep(120, 420, ax)) * (1 - smoothstep(430, 780, az));
  y = y * (1 - flat) + RUNWAY.elevation * flat;
  return y;
}

// Colour of a terrain cell, by height and a touch of hash variation.
// Returns [r, g, b]; the renderer applies fog and slope shading.
export function terrainColour(x, z, y) {
  const v = hash2(Math.round(x / 90), Math.round(z / 90)) * 14 - 7;
  if (y < 1.5) return [38, 116, 158];                    // shallow sea bed tint
  if (y < 5) return [232 + v, 214 + v, 160 + v];         // sand
  // Rice terraces read as alternating flooded / green bands.
  if (x > 260 && x < 1350 && z > -700 && z < 1150 && y > 16 && y < 98) {
    const band = Math.floor(y / 7) % 2;
    return band ? [96 + v, 178 + v, 92] : [140 + v, 205 + v, 150];
  }
  if (y < 55) {
    // Patchwork fields on the lowland: alternating crop tones by cell.
    const field = hash2(Math.round(x / 270), Math.round(z / 270));
    if (field > 0.78) return [196 + v, 178 + v, 104];    // dry harvest gold
    if (field > 0.62) return [110 + v, 186 + v, 96];     // young crop
    return [74 + v, 158 + v, 78];                        // lowland green
  }
  if (y < 130) return [52 + v, 128 + v, 66];             // forest green
  if (y < 240) return [96 + v, 116 + v, 72];             // scrub
  if (y < 360) return [128 + v, 112 + v, 96];            // rock
  return [196 + v, 188 + v, 178];                        // ash near the summit
}

export function isOnRunway(x, z, margin = 0) {
  return Math.abs(x) <= RUNWAY.halfWidth + margin &&
         Math.abs(z) <= RUNWAY.halfLength + margin;
}

// --- Scenery, generated once -------------------------------------------------
// Trees and houses are placed on a jittered grid where the land suits them;
// boats sit on the sea; clouds drift at altitude. The renderer projects
// these each frame and draws the near ones.

export const TREES = [];
export const HOUSES = [];
export const BOATS = [];
export const CLOUDS = [];

(function scatter() {
  for (let gx = -24; gx <= 24; gx++) {
    for (let gz = -32; gz <= 32; gz++) {
      const x = gx * 105 + (hash2(gx, gz) - 0.5) * 80;
      const z = gz * 105 + (hash2(gz, gx * 3) - 0.5) * 80;
      const y = terrainHeight(x, z);
      const r = hash2(gx * 7, gz * 11);
      if (y > 7 && y < 190 && !isOnRunway(x, z, 90)) {
        if (r < 0.62) TREES.push({ x, z, y, s: 0.8 + r, hue: hash2(gx, gz * 5) });
        else if (r > 0.93 && y < 70 && Math.abs(x) < 1500) {
          HOUSES.push({ x, z, y, rot: hash2(gx * 3, gz) * Math.PI, roof: hash2(gz, gx) });
        }
      }
    }
  }
  // The village of Pelabuhan Kecil, clustered by the south-east shore.
  for (let i = 0; i < 26; i++) {
    const x = 980 + (hash2(i, 41) - 0.5) * 520;
    const z = -1520 + (hash2(41, i) - 0.5) * 460;
    const y = terrainHeight(x, z);
    if (y > 4 && y < 60) HOUSES.push({ x, z, y, rot: hash2(i, 7) * Math.PI, roof: hash2(7, i) });
  }
  for (let i = 0; i < 14; i++) {
    const a = hash2(i, 99) * Math.PI * 2;
    const d = 2900 + hash2(99, i) * 1500;
    BOATS.push({ x: Math.cos(a) * d, z: Math.sin(a) * d * 1.25, rot: a + 1.2, sail: i % 3 !== 0 });
  }
  for (let i = 0; i < 42; i++) {
    CLOUDS.push({
      x: (hash2(i, 13) - 0.5) * 9000,
      z: (hash2(13, i) - 0.5) * 11000,
      y: 520 + hash2(i, 29) * 380,
      s: 160 + hash2(29, i) * 260,
      drift: 2 + hash2(i, 53) * 4,
    });
  }
})();

// --- Courses -----------------------------------------------------------------
// Each course: a sky palette, wind, and a ring line that ends with a final
// approach back to the runway. Rings are {x, y, z, r}; the plane must pass
// through them in order. Headings between rings are implicit in placement.

function ring(x, y, z, r = 46) { return { x, y, z, r }; }

export const COURSES = [
  {
    name: 'Dawn Archipelago',
    sub: 'First light over the rice terraces',
    wind: 2.5, gust: 1.2,
    sky: ['#7ec3ee', '#cfeaf7', '#ffe9c4'], sun: '#fff3cf', fog: [199, 228, 242],
    sea: '#2e7fb4', ambient: 1.0, night: false,
    rings: [
      ring(0, 210, 950), ring(420, 260, 1500), ring(950, 230, 1150),
      ring(1250, 300, 350), ring(900, 210, -450), ring(350, 260, -1050),
      ring(-350, 300, -1400), ring(-950, 250, -800), ring(-700, 330, 150),
      ring(-250, 260, 800), ring(0, 190, 1250),
    ],
  },
  {
    name: 'Volcano Slalom',
    sub: 'Golden hour around Mount Kencana',
    wind: 5, gust: 3,
    sky: ['#5f7fc9', '#e8a56b', '#ffd9a0'], sun: '#ffb347', fog: [238, 190, 150],
    sea: '#3a6ea8', ambient: 0.92, night: false,
    rings: [
      ring(-300, 320, 900), ring(-850, 430, 1250), ring(-1400, 520, 1750, 52),
      ring(-1150, 560, 2350, 52), ring(-500, 430, 2500), ring(250, 340, 2050),
      ring(800, 300, 1400), ring(1150, 360, 500), ring(700, 280, -350),
      ring(0, 330, -950), ring(-650, 300, -500), ring(-250, 240, 650),
      ring(0, 190, 1250),
    ],
  },
  {
    name: 'Night Mail Run',
    sub: 'Lanterns, moonlight and the lit runway',
    wind: 3.5, gust: 2,
    sky: ['#0b1e3f', '#1c3a63', '#33507c'], sun: '#e8eef7', fog: [38, 62, 96],
    sea: '#14365c', ambient: 0.62, night: true,
    rings: [
      ring(250, 260, 1000), ring(900, 300, 1500), ring(1500, 260, 700),
      ring(1450, 320, -350), ring(1050, 240, -1250), ring(300, 300, -1650),
      ring(-500, 260, -1250), ring(-1050, 340, -350), ring(-800, 300, 650),
      ring(-200, 240, 1100), ring(0, 190, 1250),
    ],
  },
];
