/* ============================================================
   PORTFOLIO – game3d.js
   The career walk, in 3D. script.js fetches this file only when
   the reader opens "Play it", so the page never pays for it up
   front. Plain WebGL 1 and no libraries: every model below is
   built from boxes, cylinders and cones when the game starts,
   and flat shaded. It registers window.CareerGame3D.init().
   ============================================================ */

;(function () {
  "use strict"

  // ---------------------- Math ----------------------
  const PI = Math.PI
  const TAU = PI * 2
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const lerp = (a, b, t) => a + (b - a) * t
  const smooth = (t) => t * t * (3 - 2 * t)
  const damp = (rate, dt) => 1 - Math.exp(-rate * dt)

  // 4x4 matrices, column-major as WebGL wants them.
  function mul(a, b) {
    const o = new Array(16)
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
      }
    }
    return o
  }
  const chain = (...ms) => ms.reduce(mul)
  const T = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]
  const S = (x, y = x, z = x) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]
  const I = T(0, 0, 0)
  function RY(a) {
    const c = Math.cos(a), s = Math.sin(a)
    return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]
  }
  function RX(a) {
    const c = Math.cos(a), s = Math.sin(a)
    return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]
  }
  function RZ(a) {
    const c = Math.cos(a), s = Math.sin(a)
    return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  }
  const apply = (m, x, y, z) => [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ]
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  function norm(a) {
    const l = Math.hypot(a[0], a[1], a[2])
    return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0]
  }
  function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2)
    const nf = 1 / (near - far)
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]
  }
  function lookAt(eye, at) {
    const z = norm(sub(eye, at))
    const x = norm(cross([0, 1, 0], z))
    const y = cross(z, x)
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]
  }

  // Seeded random, so the island grows the same way every visit.
  function seeded(seed) {
    return function () {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  // Colors are [r, g, b, glow]: glow 1 ignores the lighting (lamps, screens, beacons).
  function hex(h, glow = 0) {
    const n = parseInt(h.slice(1), 16)
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, glow]
  }
  const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k, c[3]]
  const rgb = (h) => hex(h).slice(0, 3)

  // ---------------------- Geometry ----------------------
  // Each vertex is position (3), flat normal (3) and color (4). Winding does not matter:
  // the shader turns every normal toward the camera.
  class Geo {
    constructor() {
      this.v = []
    }
    tri(a, b, c, col) {
      const n = norm(cross(sub(b, a), sub(c, a)))
      for (const p of [a, b, c]) this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2], col[3])
    }
    quad(a, b, c, d, col) {
      this.tri(a, b, c, col)
      this.tri(a, c, d, col)
    }
    // Unit cube centered on the origin.
    box(m, col) {
      const p = (x, y, z) => apply(m, x, y, z)
      const c = [p(-0.5, -0.5, -0.5), p(0.5, -0.5, -0.5), p(0.5, 0.5, -0.5), p(-0.5, 0.5, -0.5), p(-0.5, -0.5, 0.5), p(0.5, -0.5, 0.5), p(0.5, 0.5, 0.5), p(-0.5, 0.5, 0.5)]
      this.quad(c[4], c[5], c[6], c[7], col)
      this.quad(c[1], c[0], c[3], c[2], shade(col, 0.94))
      this.quad(c[5], c[1], c[2], c[6], shade(col, 0.97))
      this.quad(c[0], c[4], c[7], c[3], shade(col, 0.97))
      this.quad(c[3], c[7], c[6], c[2], shade(col, 1.04))
      this.quad(c[0], c[1], c[5], c[4], shade(col, 0.8))
    }
    // Radius 1, from y 0 (radius r0) to y 1 (radius r1). r1 0 makes a cone.
    cyl(m, seg, r0, r1, col, opt = {}) {
      const twist = opt.twist || 0
      const ring = (r, y) => Array.from({ length: seg }, (_, i) => {
        const a = (i / seg) * TAU + twist
        return apply(m, Math.cos(a) * r, y, Math.sin(a) * r)
      })
      const lo = ring(r0, 0)
      const hi = ring(r1, 1)
      for (let i = 0; i < seg; i++) {
        const j = (i + 1) % seg
        if (r1 > 0) this.quad(lo[i], lo[j], hi[j], hi[i], col)
        else this.tri(lo[i], lo[j], hi[i], col)
      }
      if (r1 > 0 && opt.top !== false) {
        const c = apply(m, 0, 1, 0)
        for (let i = 0; i < seg; i++) this.tri(c, hi[i], hi[(i + 1) % seg], opt.cap || shade(col, 1.05))
      }
      if (opt.bottom) {
        const c = apply(m, 0, 0, 0)
        for (let i = 0; i < seg; i++) this.tri(c, lo[(i + 1) % seg], lo[i], shade(col, 0.8))
      }
    }
    // Low-poly sphere, radius 1.
    ball(m, col, seg = 7, rings = 4) {
      const pt = (i, k) => {
        const th = (k / rings) * PI
        const ph = (i / seg) * TAU
        return apply(m, Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph))
      }
      for (let k = 0; k < rings; k++) {
        for (let i = 0; i < seg; i++) {
          const a = pt(i, k), b = pt(i + 1, k), c = pt(i + 1, k + 1), d = pt(i, k + 1)
          if (k === 0) this.tri(a, c, d, col)
          else if (k === rings - 1) this.tri(a, b, c, col)
          else this.quad(a, b, c, d, col)
        }
      }
    }
    // Ring around the y axis.
    torus(m, R, r, seg, side, col) {
      const pt = (i, k) => {
        const u = (i / seg) * TAU
        const v = (k / side) * TAU
        const w = R + r * Math.cos(v)
        return apply(m, w * Math.cos(u), r * Math.sin(v), w * Math.sin(u))
      }
      for (let i = 0; i < seg; i++) {
        for (let k = 0; k < side; k++) this.quad(pt(i, k), pt(i + 1, k), pt(i + 1, k + 1), pt(i, k + 1), col)
      }
    }
    // Roof: a prism with its ridge along x, from y 0 to 1.
    gable(m, col, end = col) {
      const p = (x, y, z) => apply(m, x, y, z)
      const a = p(-0.5, 0, -0.5), b = p(0.5, 0, -0.5), c = p(0.5, 0, 0.5), d = p(-0.5, 0, 0.5)
      const e = p(-0.5, 1, 0), f = p(0.5, 1, 0)
      this.quad(d, c, f, e, col)
      this.quad(b, a, e, f, shade(col, 0.9))
      this.tri(a, d, e, end)
      this.tri(c, b, f, end)
    }
    // A square bar from point a to point b.
    beam(a, b, w, col, h = w) {
      const d = sub(b, a)
      const len = Math.hypot(d[0], d[1], d[2])
      const y = [d[0] / len, d[1] / len, d[2] / len]
      const x = norm(cross(y, Math.abs(y[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0]))
      const z = cross(x, y)
      this.box([x[0] * w, x[1] * w, x[2] * w, 0, d[0], d[1], d[2], 0, z[0] * h, z[1] * h, z[2] * h, 0, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, 1], col)
    }
  }

  // ---------------------- Palette ----------------------
  const C = {
    grass: [hex("#2f6f60"), hex("#2a6456"), hex("#357a68"), hex("#2c6a5b")],
    dirt: hex("#6b4f3a"),
    rock: hex("#3b3f55"),
    rockDeep: hex("#262a3b"),
    road: hex("#3a4660"),
    roadEdge: hex("#56637e"),
    paving: hex("#4a5670"),
    dash: hex("#c9d3e6", 0.35),
    concrete: hex("#8a94a8"),
    stone: hex("#b9b2a3"),
    cream: hex("#e4dccb"),
    white: hex("#e8eef5"),
    wallBlue: hex("#9fb0c8"),
    navy: hex("#4b5a78"),
    glass: hex("#4f6fa6"),
    roofDark: hex("#34405a"),
    roofRed: hex("#c4545a"),
    teal: hex("#2fb39f"),
    steel: hex("#6c7a94"),
    wire: hex("#1b2233"),
    door: hex("#26324a"),
    trunk: hex("#5a4636"),
    leaves: [hex("#2f7d6d"), hex("#276b5e"), hex("#3a8f72"), hex("#2a7466")],
    lampLit: hex("#fbbf62", 1),
    winLit: hex("#fbd38a", 1),
    winCool: hex("#9ec5ff", 0.85),
    winOff: hex("#2a3550"),
    screen: hex("#5eead4", 0.95),
    glow: [1, 1, 1, 1],
  }
  const TINT = {
    idle: rgb("#fbbf62"),
    here: rgb("#5eead4"),
    done: rgb("#7ee2a8"),
    locked: rgb("#ff6b7a"),
  }

  // ---------------------- The map ----------------------
  // The road runs left to right, from the earliest role to the present. Buildings stand
  // behind it (away from the camera) so they never hide the walker.
  const road = (x) => 1.4 * Math.sin(x * 0.19 + 0.6)
  const ISLAND = { cx: 0.5, cz: -2, rx: 45, rz: 19 }
  const SPACING = 10

  function rimNoise(a) {
    return 1 + 0.05 * Math.sin(3 * a + 1) + 0.035 * Math.sin(7 * a + 2) + 0.02 * Math.sin(13 * a)
  }
  // 0 at the island's center, 1 at its edge.
  function islandReach(x, z) {
    return Math.hypot((x - ISLAND.cx) / ISLAND.rx, (z - ISLAND.cz) / ISLAND.rz)
  }

  function buildIsland(g, rand) {
    const N = 72
    const under = [
      [0.97, -1.1],
      [0.88, -3.4],
      [0.72, -6.2],
      [0.5, -9.2],
      [0.26, -12],
    ]
    const at = (f, a, y) => {
      const r = f * rimNoise(a)
      return [ISLAND.cx + Math.cos(a) * ISLAND.rx * r, y, ISLAND.cz + Math.sin(a) * ISLAND.rz * r]
    }
    // Grass: a jittered grid, its outer nodes pulled in onto the rim.
    const STEP = 2.6
    const cols = Math.ceil((ISLAND.rx * 2.3) / STEP)
    const rows = Math.ceil((ISLAND.rz * 2.5) / STEP)
    const x0 = ISLAND.cx - (cols * STEP) / 2
    const z0 = ISLAND.cz - (rows * STEP) / 2
    const reach = (x, z) => islandReach(x, z) / rimNoise(Math.atan2((z - ISLAND.cz) / ISLAND.rz, (x - ISLAND.cx) / ISLAND.rx))
    const nodes = []
    for (let j = 0; j <= rows; j++) {
      nodes.push([])
      for (let i = 0; i <= cols; i++) {
        let x = x0 + i * STEP + (rand() - 0.5) * STEP * 0.5
        let z = z0 + j * STEP + (rand() - 0.5) * STEP * 0.5
        const q = reach(x, z)
        const inside = q < 0.985
        if (!inside) {
          x = ISLAND.cx + ((x - ISLAND.cx) * 0.985) / q
          z = ISLAND.cz + ((z - ISLAND.cz) * 0.985) / q
        }
        nodes[j].push({ p: [x, inside ? -rand() * 0.1 : -0.1, z], inside })
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = nodes[j][i], b = nodes[j][i + 1], c = nodes[j + 1][i + 1], d = nodes[j + 1][i]
        if (!(a.inside || b.inside || c.inside || d.inside)) continue
        const col1 = shade(C.grass[Math.floor(rand() * C.grass.length)], 0.94 + rand() * 0.12)
        const col2 = shade(C.grass[Math.floor(rand() * C.grass.length)], 0.94 + rand() * 0.12)
        if (rand() < 0.5) {
          g.tri(a.p, b.p, c.p, col1)
          g.tri(a.p, c.p, d.p, col2)
        } else {
          g.tri(a.p, b.p, d.p, col1)
          g.tri(b.p, c.p, d.p, col2)
        }
      }
    }
    // Underside: a rough cone of rock, dirt at the lip.
    let prev = Array.from({ length: N }, (_, i) => at(1, (i / N) * TAU, -0.1))
    under.forEach(([f, y], k) => {
      const ring = Array.from({ length: N }, (_, i) => {
        const a = (i / N) * TAU
        return at(f * (0.94 + rand() * 0.1), a, y + (rand() - 0.5) * 0.8)
      })
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N
        const base = k === 0 ? C.dirt : k < 3 ? C.rock : C.rockDeep
        g.quad(prev[i], ring[i], ring[j], prev[j], shade(base, 0.85 + rand() * 0.25))
      }
      prev = ring
    })
    const tip = [ISLAND.cx + 1.5, -15, ISLAND.cz]
    for (let i = 0; i < N; i++) g.tri(prev[i], tip, prev[(i + 1) % N], shade(C.rockDeep, 0.8))
  }

  // Small islands drifting in the distance, for depth.
  function buildIslet(g, rand, cx, cy, cz, r) {
    const N = 14
    const lip = Array.from({ length: N }, (_, i) => {
      const a = (i / N) * TAU
      const k = r * (0.85 + rand() * 0.3)
      return [cx + Math.cos(a) * k, cy, cz + Math.sin(a) * k * 0.7]
    })
    const mid = lip.map((p) => [cx + (p[0] - cx) * 0.55, cy - r * 0.7, cz + (p[2] - cz) * 0.55])
    const tip = [cx, cy - r * 1.6, cz]
    const center = [cx, cy + 0.1, cz]
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N
      g.tri(center, lip[i], lip[j], C.grass[i % 4])
      g.quad(lip[i], mid[i], mid[j], lip[j], shade(C.rock, 0.9 + rand() * 0.2))
      g.tri(mid[i], tip, mid[j], C.rockDeep)
    }
    tree(g, rand, cx + r * 0.2, cz, 1.1, cy)
  }

  function buildRoad(g, x0, x1) {
    const step = 0.5
    const W = 1.45
    let n = 0
    for (let x = x0; x < x1 - 1e-6; x += step, n++) {
      const xa = x, xb = Math.min(x1, x + step)
      const za = road(xa), zb = road(xb)
      // Offsets perpendicular to the road's direction at each end.
      const off = (xq) => {
        const d = norm([1, 0, (road(xq + 0.01) - road(xq - 0.01)) / 0.02])
        return [-d[2], d[0]]
      }
      const oa = off(xa), ob = off(xb)
      const P = (xq, zq, o, w, y) => [xq + o[0] * w, y, zq + o[1] * w]
      g.quad(P(xa, za, oa, -W, 0.06), P(xb, zb, ob, -W, 0.06), P(xb, zb, ob, W, 0.06), P(xa, za, oa, W, 0.06), C.road)
      for (const s of [-1, 1]) {
        g.quad(P(xa, za, oa, s * W, 0.065), P(xb, zb, ob, s * W, 0.065), P(xb, zb, ob, s * (W + 0.16), 0.065), P(xa, za, oa, s * (W + 0.16), 0.065), C.roadEdge)
      }
      if (n % 4 < 2) {
        g.quad(P(xa, za, oa, -0.06, 0.075), P(xb, zb, ob, -0.06, 0.075), P(xb, zb, ob, 0.06, 0.075), P(xa, za, oa, 0.06, 0.075), C.dash)
      }
    }
  }

  // A row of windows on a facade facing +z, at depth z.
  function windows(g, M, rand, { x0, x1, y0, y1, z, rows, cols, lit = 0.6, warm = C.winLit, w = 0.42, h = 0.5 }) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = cols === 1 ? (x0 + x1) / 2 : lerp(x0, x1, c / (cols - 1))
        const y = rows === 1 ? (y0 + y1) / 2 : lerp(y0, y1, r / (rows - 1))
        const col = rand() < lit ? warm : C.winOff
        g.box(mul(M, chain(T(x, y, z), S(w, h, 0.06))), col)
      }
    }
  }

  // A transmission tower. Returns the world points its wires hang from.
  function pylon(g, M, s) {
    const p = (x, y, z) => apply(M, x * s, y * s, z * s)
    const feet = [[-1.1, -1.1], [1.1, -1.1], [1.1, 1.1], [-1.1, 1.1]]
    const necks = feet.map(([x, z]) => [x * 0.28, z * 0.28])
    feet.forEach(([x, z], i) => g.beam(p(x, 0, z), p(necks[i][0], 7, necks[i][1]), 0.13 * s, C.steel))
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      for (const [ya, yb] of [[0.4, 3.4], [3.4, 6.6]]) {
        const fa = 1 - (ya / 7) * 0.72, fb = 1 - (yb / 7) * 0.72
        g.beam(p(feet[i][0] * fa, ya, feet[i][1] * fa), p(feet[j][0] * fb, yb, feet[j][1] * fb), 0.06 * s, C.steel)
        g.beam(p(feet[j][0] * fa, ya, feet[j][1] * fa), p(feet[i][0] * fb, yb, feet[i][1] * fb), 0.06 * s, C.steel)
      }
    }
    g.beam(p(0, 7, 0), p(0, 8.6, 0), 0.12 * s, C.steel)
    g.beam(p(-2.4, 6.3, 0), p(2.4, 6.3, 0), 0.16 * s, C.steel)
    g.beam(p(-1.8, 7.6, 0), p(1.8, 7.6, 0), 0.14 * s, C.steel)
    const tips = [p(-2.3, 5.9, 0), p(2.3, 5.9, 0), p(-1.7, 7.2, 0), p(1.7, 7.2, 0)]
    tips.forEach((t) => g.box(chain(T(t[0], t[1] + 0.2 * s, t[2]), S(0.12 * s, 0.4 * s, 0.12 * s)), C.white))
    return tips
  }

  function wire(g, a, b, sag) {
    const n = 8
    let prev = a
    for (let i = 1; i <= n; i++) {
      const t = i / n
      const q = [lerp(a[0], b[0], t), lerp(a[1], b[1], t) - sag * 4 * t * (1 - t), lerp(a[2], b[2], t)]
      g.beam(prev, q, 0.035, C.wire)
      prev = q
    }
  }

  function tree(g, rand, x, z, s, y = 0) {
    const leaf = C.leaves[Math.floor(rand() * C.leaves.length)]
    const twist = rand() * TAU
    g.cyl(chain(T(x, y, z), S(0.14 * s, 0.7 * s, 0.14 * s)), 6, 1, 0.8, C.trunk)
    g.cyl(chain(T(x, y + 0.45 * s, z), S(0.95 * s, 1.5 * s, 0.95 * s)), 7, 1, 0, leaf, { twist })
    g.cyl(chain(T(x, y + 1.25 * s, z), S(0.7 * s, 1.3 * s, 0.7 * s)), 7, 1, 0, shade(leaf, 1.12), { twist: twist + 0.4 })
  }

  function lamp(g, x, z) {
    g.beam([x, 0, z], [x, 2.3, z], 0.09, C.wire)
    g.beam([x, 2.25, z], [x, 2.25, z + 0.45], 0.07, C.wire)
    g.box(chain(T(x, 2.15, z + 0.5), S(0.3, 0.14, 0.3)), C.lampLit)
  }

  // ---------------------- The stations ----------------------
  // One building per role, oldest first. Each says what kind of work it was, never whose
  // brand: public sector halls, a grid control room, a clinic, an investigation office,
  // houses for a property platform, then the grid operator's tower today. Each returns
  // where its beacon sits, in its own coordinates, and its footprint for collisions.

  function hall(g, M, rand) {
    const P = (m) => mul(M, m)
    g.box(P(chain(T(0, 0.2, 0), S(6.2, 0.4, 4.8))), C.stone)
    g.box(P(chain(T(0, 0.15, 2.6), S(3.2, 0.3, 0.6))), C.stone)
    g.box(P(chain(T(0, 1.5, -0.4), S(5, 2.2, 3.4))), C.cream)
    g.box(P(chain(T(0, 1.2, 1.33), S(0.9, 1.6, 0.06))), C.winLit)
    windows(g, M, rand, { x0: -1.8, x1: 1.8, y0: 1.6, y1: 1.6, z: 1.33, rows: 1, cols: 4, lit: 0.7, w: 0.4, h: 0.8 })
    for (let k = 0; k < 6; k++) g.cyl(P(chain(T(-2.15 + k * 0.86, 0.4, 1.85), S(0.17, 2.2, 0.17))), 8, 1, 1, C.white)
    g.box(P(chain(T(0, 2.75, 0), S(5.7, 0.3, 4.4))), C.stone)
    g.gable(P(chain(T(0, 2.9, 0), RY(PI / 2), S(4.4, 0.95, 5.7))), C.roofDark, C.cream)
    return { beacon: [0, 4.15, 1.9], box: [-3.1, 3.1, -2.3, 2.1] }
  }

  function controlRoom(g, M, rand) {
    const P = (m) => mul(M, m)
    g.box(P(chain(T(0, 0.1, 0), S(5.8, 0.2, 4.4))), C.concrete)
    g.box(P(chain(T(0, 1.4, 0), S(5, 2.6, 3.8))), C.wallBlue)
    g.box(P(chain(T(-0.5, 1.75, 1.92), S(3.4, 0.8, 0.06))), C.screen)
    g.box(P(chain(T(1.75, 0.75, 1.92), S(0.8, 1.3, 0.06))), C.door)
    g.box(P(chain(T(0, 2.8, 0), S(5.3, 0.22, 4.1))), C.roofDark)
    g.box(P(chain(T(1.3, 3.15, -0.8), S(1, 0.5, 0.8))), C.concrete)
    g.box(P(chain(T(0.1, 3.1, -1), S(0.7, 0.4, 0.7))), C.concrete)
    g.beam(apply(M, -1.5, 2.9, -0.5), apply(M, -1.5, 3.5, -0.5), 0.1, C.steel)
    g.cyl(P(chain(T(-1.5, 3.4, -0.5), RX(-0.6), S(0.75, 0.32, 0.75))), 12, 0.15, 1, C.white, { top: false })
    pylon(g, P(T(4.1, 0, -0.6)), 0.6)
    return { beacon: [1.3, 3.65, -0.8], box: [-2.9, 2.9, -2.2, 2.2], extra: [[4.1, -0.6, 1.1]] }
  }

  function clinic(g, M, rand) {
    const P = (m) => mul(M, m)
    g.box(P(chain(T(0, 1.5, 0), S(5.4, 3, 3.8))), C.white)
    g.box(P(chain(T(0, 3.1, 0), S(5.6, 0.22, 4))), C.concrete)
    g.box(P(chain(T(0, 2.35, 1.92), S(5.4, 0.22, 0.05))), C.teal)
    windows(g, M, rand, { x0: -2, x1: 2, y0: 1.65, y1: 1.65, z: 1.92, rows: 1, cols: 5, lit: 0.8, warm: C.winCool, w: 0.5, h: 0.6 })
    g.box(P(chain(T(0, 0.65, 1.92), S(1.2, 1.3, 0.06))), C.winCool)
    g.box(P(chain(T(0, 1.42, 2.45), S(2.4, 0.12, 1.1))), C.white)
    g.beam(apply(M, -1.05, 0, 2.9), apply(M, -1.05, 1.4, 2.9), 0.09, C.steel)
    g.beam(apply(M, 1.05, 0, 2.9), apply(M, 1.05, 1.4, 2.9), 0.09, C.steel)
    // A plain plus on the roof sign: care, not anyone's emblem.
    g.box(P(chain(T(0, 3.95, 0.9), S(1.5, 1.5, 0.22))), C.white)
    g.box(P(chain(T(0, 3.95, 1.03), S(0.95, 0.3, 0.06))), C.screen)
    g.box(P(chain(T(0, 3.95, 1.03), S(0.3, 0.95, 0.06))), C.screen)
    return { beacon: [-2.2, 3.5, -1.3], box: [-2.8, 2.8, -2, 2] }
  }

  function office(g, M, rand) {
    const P = (m) => mul(M, m)
    g.box(P(chain(T(0, 1.8, 0), S(4.4, 3.6, 3.6))), C.navy)
    g.box(P(chain(T(0, 3.7, 0), S(4.6, 0.2, 3.8))), C.roofDark)
    windows(g, M, rand, { x0: -1.5, x1: 1.5, y0: 1.4, y1: 3.0, z: 1.82, rows: 3, cols: 4, lit: 0.55, warm: C.winCool, w: 0.5, h: 0.45 })
    g.box(P(chain(T(0, 0.6, 1.82), S(0.9, 1.2, 0.06))), C.winLit)
    // A magnifying glass on the roof: investigation work.
    const ring = P(chain(T(0.4, 5.0, 0), RX(PI / 2)))
    g.torus(ring, 0.85, 0.13, 16, 6, C.white)
    g.cyl(mul(ring, chain(T(0, -0.03, 0), S(0.78, 0.06, 0.78))), 16, 1, 1, hex("#8db4ff", 0.45))
    g.beam(apply(M, -0.27, 4.33, 0), apply(M, -0.95, 3.65, 0), 0.24, C.door)
    return { beacon: [1.6, 4.05, -1.2], box: [-2.3, 2.3, -1.9, 1.9] }
  }

  function houses(g, M, rand) {
    const P = (m) => mul(M, m)
    const home = (x, z, w, h, d, wall, roof) => {
      g.box(P(chain(T(x, h / 2, z), S(w, h, d))), wall)
      g.gable(P(chain(T(x, h, z), S(w + 0.35, h * 0.62, d + 0.35))), roof, wall)
      g.box(P(chain(T(x - w * 0.18, h * 0.32, z + d / 2 + 0.02), S(0.6, h * 0.62, 0.05))), C.door)
      g.box(P(chain(T(x + w * 0.22, h * 0.55, z + d / 2 + 0.02), S(0.55, 0.45, 0.05))), C.winLit)
    }
    home(-1.3, -0.2, 2.4, 1.8, 2.6, hex("#e9d8b8"), C.roofRed)
    g.box(P(chain(T(-0.6, 2.55, -0.6), S(0.35, 0.8, 0.35))), C.stone)
    home(1.7, 0.1, 2, 1.5, 2.2, hex("#b9cbe0"), C.roofDark)
    for (let k = 0; k < 9; k++) {
      const x = -2.8 + k * 0.7
      if (Math.abs(x + 0.35) < 0.5) continue
      g.box(P(chain(T(x, 0.35, 1.95), S(0.09, 0.7, 0.09))), C.white)
    }
    g.box(P(chain(T(-1.75, 0.5, 1.95), S(2.1, 0.07, 0.05))), C.white)
    g.box(P(chain(T(1.6, 0.5, 1.95), S(2.4, 0.07, 0.05))), C.white)
    // A listing board, left blank.
    g.beam(apply(M, 2.6, 0, 2.6), apply(M, 2.6, 1.4, 2.6), 0.08, C.white)
    g.box(P(chain(T(2.6, 1.15, 2.66), S(0.9, 0.55, 0.05))), hex("#fbbf62", 0.6))
    return { beacon: [-0.6, 3.15, -0.6], box: [-2.8, 2.9, -1.7, 1.6] }
  }

  function tower(g, M, rand) {
    const P = (m) => mul(M, m)
    g.box(P(chain(T(0, 0.6, 0.2), S(5, 1.2, 3.8))), C.concrete)
    g.box(P(chain(T(0, 0.55, 2.12), S(1.4, 1, 0.06))), C.winLit)
    g.box(P(chain(T(0, 4.3, -0.3), S(3.4, 6.4, 3))), C.glass)
    for (let k = 0; k < 9; k++) {
      const y = 1.75 + k * 0.66
      g.box(P(chain(T(0, y, 1.22), S(3.0, 0.2, 0.06))), rand() < 0.65 ? (k % 3 ? C.winLit : C.screen) : C.winOff)
      g.box(P(chain(T(1.72, y, -0.3), S(0.06, 0.2, 2.6))), rand() < 0.5 ? C.winCool : C.winOff)
      g.box(P(chain(T(-1.72, y, -0.3), S(0.06, 0.2, 2.6))), rand() < 0.5 ? C.winLit : C.winOff)
    }
    g.box(P(chain(T(0, 7.65, -0.3), S(3.6, 0.3, 3.2))), C.roofDark)
    g.beam(apply(M, 0, 7.8, -0.3), apply(M, 0, 9.6, -0.3), 0.1, C.steel)
    pylon(g, P(T(3.9, 0, -0.9)), 0.75)
    return { beacon: [0, 9.8, -0.3], box: [-2.5, 2.5, -1.8, 2.1], extra: [[3.9, -0.9, 1.3]] }
  }

  const DESIGNS = [hall, controlRoom, clinic, office, houses, tower]

  function buildPad(g, px, pz) {
    g.cyl(chain(T(px, 0, pz), S(2.6, 0.25, 2.6)), 6, 1, 0.92, C.concrete)
    g.cyl(chain(T(px, 0.25, pz), S(1.3, 0.02, 1.3)), 12, 1, 1, C.roofDark)
    // Service gantry beside the pad.
    const gx = px + 2.3, gz = pz - 1.6
    for (const [dx, dz] of [[-0.45, -0.45], [0.45, -0.45], [0.45, 0.45], [-0.45, 0.45]]) {
      g.beam([gx + dx, 0.2, gz + dz], [gx + dx, 5.2, gz + dz], 0.09, C.roofRed)
    }
    for (let y = 1; y <= 5; y += 1) {
      g.box(chain(T(gx, y, gz), S(1, 0.08, 1)), C.roofRed)
    }
    g.beam([gx - 0.45, 3.4, gz + 0.2], [px + 0.55, 3.4, pz - 0.2], 0.12, C.steel)
    g.box(chain(T(gx, 5.35, gz), S(0.25, 0.25, 0.25)), C.lampLit)
  }

  function buildArch(g, x) {
    const z = road(x)
    g.beam([x, 0, z - 1.9], [x, 3.1, z - 1.9], 0.22, C.teal)
    g.beam([x, 0, z + 1.9], [x, 3.1, z + 1.9], 0.22, C.teal)
    g.beam([x, 3.1, z - 2.15], [x, 3.1, z + 2.15], 0.26, C.teal)
    g.box(chain(T(x, 2.75, z), S(0.1, 0.32, 2.6)), C.screen)
  }

  // ---------------------- Shaders ----------------------
  const VS = `
attribute vec3 aPos; attribute vec3 aNor; attribute vec4 aCol;
uniform mat4 uProj; uniform mat4 uView; uniform mat4 uModel;
uniform vec3 uEye; uniform vec3 uLight; uniform vec3 uSun; uniform vec3 uSky; uniform vec3 uGround;
uniform vec3 uTint; uniform vec2 uFog;
varying vec3 vCol; varying float vFog;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vec3 n = normalize((uModel * vec4(aNor, 0.0)).xyz);
  if (dot(n, uEye - wp.xyz) < 0.0) n = -n;
  vec3 light = mix(uGround, uSky, n.y * 0.5 + 0.5) + uSun * max(dot(n, uLight), 0.0);
  vCol = mix(aCol.rgb * light, aCol.rgb, aCol.a) * uTint;
  vec4 vp = uView * wp;
  vFog = smoothstep(uFog.x, uFog.y, -vp.z);
  gl_Position = uProj * vp;
}`
  // Fog fades to transparent, so the scene melts into the CSS sky behind the canvas.
  const FS = `
precision mediump float;
varying vec3 vCol; varying float vFog;
uniform float uAlpha;
void main() {
  float a = uAlpha * (1.0 - vFog);
  gl_FragColor = vec4(vCol * a, a);
}`

  // ---------------------- The game ----------------------
  function init({ experiences }) {
    const scene = document.getElementById("experience-scene")
    const status = document.getElementById("game-status")
    const detailsEl = document.getElementById("experience-details")
    const pointsEl = document.getElementById("experience-points")
    const stackEl = document.getElementById("experience-stack")
    const roleEl = detailsEl && detailsEl.querySelector(".experience-role")
    const companyEl = detailsEl && detailsEl.querySelector(".experience-company")
    const datesEl = detailsEl && detailsEl.querySelector(".experience-dates")
    const hudEl = document.getElementById("experience-hud")
    const hudProgressEl = document.getElementById("hud-progress")
    const hudCoinsEl = document.getElementById("hud-coins")
    const moveLeftBtn = document.getElementById("move-left")
    const moveRightBtn = document.getElementById("move-right")
    const moveJumpBtn = document.getElementById("move-jump")
    if (!(scene && pointsEl && stackEl && roleEl && companyEl && datesEl)) return null

    const say = (text) => {
      if (!status) return
      status.textContent = text
      status.hidden = !text
    }

    const canvas = document.createElement("canvas")
    canvas.className = "game-canvas"
    canvas.setAttribute("aria-hidden", "true")
    const glOptions = { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: "high-performance" }
    const gl = canvas.getContext("webgl", glOptions) || canvas.getContext("experimental-webgl", glOptions)
    if (!gl) {
      say("This browser cannot draw the 3D scene (WebGL is off). The timeline has every role.")
      return null
    }
    scene.prepend(canvas)

    // ---- World layout ----
    const roles = experiences.slice().reverse() // oldest first, left to right
    const n = roles.length
    const stationX = roles.map((_, i) => (i - (n - 1) / 2) * SPACING)
    const START_X = stationX[0] - 9
    const PAD = { x: stationX[n - 1] + 10.5, z: road(stationX[n - 1] + 10.5) - 0.3 }

    const rand = seeded(20130601)
    const world = new Geo()
    const colliders = { boxes: [], circles: [] }

    buildIsland(world, rand)
    buildIslet(world, rand, -62, -3, -8, 5)
    buildIslet(world, rand, 64, 2, -14, 6)
    buildIslet(world, rand, 12, 7, -52, 7)
    buildIslet(world, rand, -28, 4, -50, 4)
    buildRoad(world, START_X - 3, PAD.x - 2)
    buildArch(world, START_X - 1.5)
    buildPad(world, PAD.x, PAD.z)
    colliders.circles.push([PAD.x + 2.3, PAD.z - 1.6, 0.8])

    const stations = roles.map((job, i) => {
      const x = stationX[i]
      const z = road(x) - 6.4
      const M = T(x, 0, z)
      const design = DESIGNS[i % DESIGNS.length](world, M, rand)
      const [bx0, bx1, bz0, bz1] = design.box
      colliders.boxes.push([x + bx0, x + bx1, z + bz0, z + bz1])
      ;(design.extra || []).forEach(([ex, ez, er]) => colliders.circles.push([x + ex, z + ez, er]))
      const doorZ = road(x) - 2.2
      // Paving from the road to the door.
      world.box(chain(T(x, 0.02, (road(x) - 1.5 + z + bz1) / 2), S(2.6, 0.04, road(x) - 1.5 - (z + bz1))), C.paving)
      const years = (job.dates.match(/\d{4}/g) || []).concat(/present/i.test(job.dates) ? ["now"] : [])
      return {
        job,
        x,
        z,
        door: [x, doorZ],
        beacon: apply(M, ...design.beacon),
        top: [x, Math.min(design.beacon[1] + 0.9, 5.4), z + 1],
        years: years.length > 1 ? `${years[0]} - ${years[years.length - 1]}` : years[0] || "",
        visited: false,
        tag: null,
      }
    })

    // The grid: a line of towers behind the stations, strung together.
    const lineZ = -15
    const lineX = [-26, -13, 0, 13, 26]
    const tips = lineX.map((x) => {
      colliders.circles.push([x, lineZ, 1])
      return pylon(world, T(x, 0, lineZ), 0.9)
    })
    for (let k = 0; k < tips.length - 1; k++) {
      for (let w = 0; w < 4; w++) wire(world, tips[k][w], tips[k + 1][w], 0.9)
    }

    // Street lamps on the far side of the road, clear of the doors.
    for (let x = START_X + 2; x < PAD.x - 3; x += 6.5) {
      if (stationX.some((sx) => Math.abs(sx - x) < 2.2)) continue
      lamp(world, x, road(x) - 2.05)
    }

    // Trees behind the road, bushes, rocks and flowers in front of it.
    const clear = (x, z, r) =>
      islandReach(x, z) < 0.9 &&
      !stations.some((s) => Math.abs(s.x - x) < 4 + r && z > s.z - 3.4 - r && z < road(s.x) - 1) &&
      !lineX.some((lx) => Math.hypot(lx - x, lineZ - z) < 2.6) &&
      Math.hypot(PAD.x - x, PAD.z - z) > 4.5 &&
      Math.abs(x - (START_X - 1.5)) > 1.5
    let placed = 0
    for (let tries = 0; placed < 75 && tries < 2000; tries++) {
      const x = lerp(-44, 45, rand())
      const z = lerp(-20, road(x) - 2.8, rand())
      const s = 0.8 + rand() * 0.6
      if (!clear(x, z, 0.6)) continue
      tree(world, rand, x, z, s)
      colliders.circles.push([x, z, 0.45 * s])
      placed++
    }
    for (let k = 0; k < 140; k++) {
      const x = lerp(-44, 45, rand())
      const z = lerp(road(x) + 2.4, 17, rand())
      if (!clear(x, z, 0) || islandReach(x, z) > 0.86) continue
      const pick = rand()
      if (pick < 0.4) {
        const s = 0.25 + rand() * 0.35
        world.ball(chain(T(x, s * 0.5, z), S(s * 1.3, s, s * 1.3)), shade(C.leaves[k % 4], 1.1), 6, 3)
      } else if (pick < 0.6) {
        const s = 0.2 + rand() * 0.35
        world.box(chain(T(x, s * 0.3, z), RY(rand() * TAU), RZ(rand() * 0.4), S(s * 1.4, s, s)), shade(C.rock, 1.3))
      } else {
        const col = [hex("#fbbf62", 0.6), hex("#ff8fa3", 0.6), hex("#e8eef5", 0.6), hex("#8db4ff", 0.6)][k % 4]
        world.beam([x, 0, z], [x, 0.22, z], 0.025, C.leaves[0])
        world.box(chain(T(x, 0.25, z), S(0.09)), col)
      }
    }

    // ---- Moving parts ----
    function part(build) {
      const g = new Geo()
      build(g)
      return g
    }
    const skin = hex("#d9a77e")
    const hoodie = hex("#2fb39f")
    const pants = hex("#2a3550")
    const parts = {
      body: part((g) => {
        g.box(chain(T(0, 1.22, 0), S(0.56, 0.64, 0.32)), hoodie)
        g.box(chain(T(0, 0.95, 0), S(0.5, 0.14, 0.3)), pants)
        g.box(chain(T(0, 1.56, 0), S(0.16, 0.08, 0.16)), skin)
        g.box(chain(T(0, 1.79, 0), S(0.42, 0.42, 0.4)), skin)
        g.box(chain(T(0, 2.0, -0.02), S(0.46, 0.14, 0.45)), hex("#1b1b22"))
        g.box(chain(T(0, 1.85, -0.2), S(0.46, 0.3, 0.08)), hex("#1b1b22"))
        g.box(chain(T(-0.1, 1.8, 0.205), S(0.06, 0.08, 0.02)), hex("#101018"))
        g.box(chain(T(0.1, 1.8, 0.205), S(0.06, 0.08, 0.02)), hex("#101018"))
        g.box(chain(T(0, 1.22, -0.25), S(0.42, 0.5, 0.18)), hex("#8db4ff"))
      }),
      arm: part((g) => {
        g.box(chain(T(0, -0.25, 0), S(0.16, 0.52, 0.18)), hoodie)
        g.box(chain(T(0, -0.57, 0), S(0.13, 0.13, 0.14)), skin)
      }),
      leg: part((g) => {
        g.box(chain(T(0, -0.38, 0), S(0.2, 0.76, 0.22)), pants)
        g.box(chain(T(0, -0.8, 0.05), S(0.22, 0.12, 0.32)), hex("#e8eef5"))
      }),
      gear: part((g) => {
        const gold = hex("#fbbf62", 0.35)
        g.cyl(chain(T(0, -0.07, 0), S(0.34, 0.14, 0.34)), 12, 1, 1, gold, { bottom: true })
        for (let k = 0; k < 8; k++) g.box(chain(RY((k / 8) * TAU), T(0.4, 0, 0), S(0.16, 0.14, 0.14)), gold)
        g.cyl(chain(T(0, -0.09, 0), S(0.12, 0.18, 0.12)), 8, 1, 1, hex("#7a5a24"), { bottom: true })
      }),
      beacon: part((g) => g.ball(S(0.22), C.glow, 8, 5)),
      halo: part((g) => g.ball(S(0.55), C.glow, 8, 5)),
      ring: part((g) => g.torus(I, 0.75, 0.07, 20, 4, C.glow)),
      padRing: part((g) => g.torus(I, 2.15, 0.09, 24, 4, C.glow)),
      rocket: part((g) => {
        g.cyl(chain(T(0, 0.3, 0), S(0.55, 2.4, 0.55)), 10, 1, 1, C.white, { top: false, bottom: true })
        g.cyl(chain(T(0, 2.7, 0), S(0.55, 1.1, 0.55)), 10, 1, 0, hex("#ff6b7a"))
        g.cyl(chain(T(0, 0.05, 0), S(0.42, 0.3, 0.42)), 10, 0.75, 1, C.steel, { top: false })
        g.box(chain(T(0, 2.05, 0.5), S(0.36, 0.36, 0.1)), hex("#8db4ff", 0.9))
        for (let k = 0; k < 3; k++) g.box(chain(RY((k / 3) * TAU), T(0, 0.65, 0.68), S(0.08, 0.9, 0.42)), hex("#8db4ff"))
      }),
      flame: part((g) => g.cyl(chain(RX(PI), S(0.36, 1.6, 0.36)), 8, 1, 0, hex("#fbbf62", 1))),
      spark: part((g) => g.box(S(0.16), C.glow)),
      shadow: part((g) => g.cyl(S(1, 0.001, 1), 16, 1, 1, [0, 0, 0, 1], { top: true })),
    }

    // Collectibles: gears between the stations, some only reachable with a jump.
    const gears = []
    for (let i = -1; i < n - 1; i++) {
      const x = stationX[0] + i * SPACING + SPACING / 2
      const high = i % 2 === 0
      gears.push({ x, y: high ? 2.25 : 1.0, z: road(x) + (high ? 0.4 : -0.3), got: false, t: 0 })
    }
    gears.push({ x: stationX[1] + 2, y: 1, z: road(stationX[1]) + 6.5, got: false, t: 0 })
    gears.push({ x: stationX[Math.max(0, n - 2)] - 1, y: 1, z: road(stationX[n - 2]) + 7, got: false, t: 0 })

    // ---- GL resources (rebuilt if the context is lost and restored) ----
    let prog = null
    const A = {}
    const U = {}
    const meshes = { world: { data: new Float32Array(world.v) } }
    Object.keys(parts).forEach((k) => (meshes[k] = { data: new Float32Array(parts[k].v) }))

    function setupGL() {
      const compile = (type, src) => {
        const sh = gl.createShader(type)
        gl.shaderSource(sh, src)
        gl.compileShader(sh)
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh))
        return sh
      }
      prog = gl.createProgram()
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS))
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS))
      gl.linkProgram(prog)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog))
      gl.useProgram(prog)
      ;["aPos", "aNor", "aCol"].forEach((k) => {
        A[k] = gl.getAttribLocation(prog, k)
        gl.enableVertexAttribArray(A[k])
      })
      ;["uProj", "uView", "uModel", "uEye", "uLight", "uSun", "uSky", "uGround", "uTint", "uFog", "uAlpha"].forEach((k) => {
        U[k] = gl.getUniformLocation(prog, k)
      })
      Object.values(meshes).forEach((m) => {
        m.buf = gl.createBuffer()
        gl.bindBuffer(gl.ARRAY_BUFFER, m.buf)
        gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW)
        m.count = m.data.length / 10
      })
      gl.enable(gl.DEPTH_TEST)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.clearColor(0, 0, 0, 0)
      gl.uniform3fv(U.uLight, norm([-0.45, 0.8, 0.5]))
      gl.uniform3fv(U.uSun, [0.78, 0.66, 0.52])
      gl.uniform3fv(U.uSky, [0.42, 0.5, 0.68])
      gl.uniform3fv(U.uGround, [0.16, 0.15, 0.22])
      gl.uniform2fv(U.uFog, [30, 70])
    }
    try {
      setupGL()
    } catch (error) {
      canvas.remove()
      say("The 3D scene could not start in this browser. The timeline has every role.")
      return null
    }

    const WHITE = [1, 1, 1]
    function draw(mesh, model, tint, alpha) {
      gl.uniformMatrix4fv(U.uModel, false, model)
      gl.uniform3fv(U.uTint, tint || WHITE)
      gl.uniform1f(U.uAlpha, alpha == null ? 1 : alpha)
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf)
      gl.vertexAttribPointer(A.aPos, 3, gl.FLOAT, false, 40, 0)
      gl.vertexAttribPointer(A.aNor, 3, gl.FLOAT, false, 40, 12)
      gl.vertexAttribPointer(A.aCol, 4, gl.FLOAT, false, 40, 24)
      gl.drawArrays(gl.TRIANGLES, 0, mesh.count)
    }

    // ---- Overlay: station signs, hint, toast ----
    const tagLayer = document.createElement("div")
    tagLayer.className = "game-tags"
    const hint = document.createElement("p")
    hint.className = "game-hint"
    hint.setAttribute("aria-hidden", "true")
    const coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches
    hint.textContent = coarse ? "Tap the ground to walk there" : "Click here, then W A S D to walk"
    scene.append(tagLayer, hint)

    stations.forEach((s, i) => {
      const tag = document.createElement("button")
      tag.type = "button"
      tag.className = "game-tag"
      tag.innerHTML = "<b></b><span></span>"
      tag.querySelector("b").textContent = s.job.buildingLabel
      tag.querySelector("span").textContent = s.years
      tag.setAttribute("aria-label", `Walk to ${s.job.buildingLabel}, ${s.job.dates}`)
      tag.addEventListener("click", () => walkTo(s.door[0], s.door[1]))
      tagLayer.appendChild(tag)
      s.tag = tag
    })
    const padTag = document.createElement("button")
    padTag.type = "button"
    padTag.className = "game-tag game-tag-pad"
    padTag.innerHTML = "<b>SHIP</b><span>launch pad</span>"
    padTag.setAttribute("aria-label", "Walk to the launch pad")
    padTag.addEventListener("click", () => walkTo(PAD.x - 2.6, PAD.z + 0.6))
    tagLayer.appendChild(padTag)

    let toastEl = null
    let toastTimer = 0
    function toast(text) {
      if (toastEl) toastEl.remove()
      window.clearTimeout(toastTimer)
      toastEl = document.createElement("div")
      toastEl.className = "experience-toast"
      toastEl.textContent = text
      scene.appendChild(toastEl)
      const el = toastEl
      toastTimer = window.setTimeout(() => el.remove(), 4200)
    }

    // ---- Details panel ----
    function fillList(parent, tag, texts, className) {
      parent.replaceChildren(
        ...texts.map((text) => {
          const node = document.createElement(tag)
          if (className) node.className = className
          node.textContent = text
          return node
        }),
      )
    }
    function setDetails(job) {
      if (!job) {
        roleEl.textContent = "Walk to a station"
        companyEl.textContent = "Each building is one role, from 2013 on the left to now on the right."
        datesEl.textContent = "Walk up to a door to read it."
        fillList(pointsEl, "li", [
          "Keyboard: click the scene, then W A S D or the arrow keys to walk and Space to jump.",
          "Mouse or touch: click the ground to walk there, or a sign to go to that role.",
          "Hold the ← and → buttons to follow the road.",
        ])
        stackEl.textContent = ""
        return
      }
      roleEl.textContent = job.role
      companyEl.textContent = job.company
      datesEl.textContent = job.dates
      fillList(pointsEl, "li", job.points)
      fillList(stackEl, "span", job.stack, "experience-chip")
    }

    // ---- State ----
    const me = {
      x: START_X,
      z: road(START_X),
      y: 0,
      vy: 0,
      vx: 0,
      vz: 0,
      yaw: PI / 2,
      phase: 0,
      move: 0,
    }
    const state = {
      active: -1,
      gears: 0,
      complete: false,
      target: null,
      stuck: 0,
      hold: 0,
      launch: null,
      sparks: [],
      intro: document.documentElement.classList.contains("motion-off") ? 1 : 0,
      time: 0,
    }
    const keys = new Set()
    const cam = { eye: [START_X, 8, 16], at: [START_X, 1, 0], fov: (42 * PI) / 180, aspect: 1, proj: I, view: I, vp: I }

    function updateHud() {
      if (hudProgressEl) hudProgressEl.textContent = `ROLES ${stations.filter((s) => s.visited).length}/${n}`
      if (hudCoinsEl) hudCoinsEl.textContent = `GEARS ${state.gears}/${gears.length}`
    }

    function walkTo(x, z) {
      const k = islandReach(x, z)
      if (k > 0.86) {
        x = ISLAND.cx + ((x - ISLAND.cx) * 0.86) / k
        z = ISLAND.cz + ((z - ISLAND.cz) * 0.86) / k
      }
      state.target = [x, z]
      state.stuck = 0
      scene.focus({ preventScroll: true })
    }

    function jump() {
      if (me.y > 0.001 || me.vy > 0) return
      me.vy = 7
    }

    // Nearest point on the road, then a little way along it.
    function roadAhead(dir) {
      const x = clamp(me.x + dir * 3, START_X - 1, PAD.x - 3)
      return [x, road(x)]
    }

    function collide() {
      const r = 0.35
      colliders.boxes.forEach(([x0, x1, z0, z1]) => {
        if (me.x < x0 - r || me.x > x1 + r || me.z < z0 - r || me.z > z1 + r) return
        const push = [
          [me.x - (x0 - r), -1, 0],
          [x1 + r - me.x, 1, 0],
          [me.z - (z0 - r), 0, -1],
          [z1 + r - me.z, 0, 1],
        ].sort((a, b) => a[0] - b[0])[0]
        me.x += push[1] * push[0]
        me.z += push[2] * push[0]
      })
      const circles = state.launch && state.launch.t > 2 ? colliders.circles : colliders.circles.concat([[PAD.x, PAD.z, 0.9]])
      circles.forEach(([cx, cz, cr]) => {
        const dx = me.x - cx, dz = me.z - cz
        const d = Math.hypot(dx, dz)
        const min = cr + r
        if (d < min && d > 1e-6) {
          me.x = cx + (dx / d) * min
          me.z = cz + (dz / d) * min
        }
      })
      const k = islandReach(me.x, me.z)
      if (k > 0.88) {
        me.x = ISLAND.cx + ((me.x - ISLAND.cx) * 0.88) / k
        me.z = ISLAND.cz + ((me.z - ISLAND.cz) * 0.88) / k
      }
    }

    function visit(i) {
      const s = stations[i]
      if (s.visited) return
      s.visited = true
      s.tag.classList.add("visited")
      updateHud()
      if (stations.every((t) => t.visited) && !state.complete) {
        state.complete = true
        if (hudEl) hudEl.classList.add("complete")
        padTag.classList.add("ready")
        toast("✓ All roles logged. Head to the launch pad to ship.")
      }
    }

    // ---- After the launch: keep exploring, or start over ----
    const endPanel = document.createElement("div")
    endPanel.className = "game-end"
    endPanel.hidden = true
    endPanel.setAttribute("role", "group")
    endPanel.setAttribute("aria-label", "Shipped")
    endPanel.innerHTML =
      '<p class="game-end-kicker">✓ Shipped</p>' +
      '<p class="game-end-title">Thanks for walking the career.</p>' +
      '<p class="game-end-note"></p>' +
      '<div class="game-end-actions">' +
      '<button type="button" class="game-end-btn" data-act="explore">Keep exploring</button>' +
      '<button type="button" class="game-end-btn ghost" data-act="restart">Start over</button>' +
      "</div>"
    scene.appendChild(endPanel)

    function showEnd() {
      const missing = gears.length - state.gears
      endPanel.querySelector(".game-end-note").textContent =
        `All ${n} roles logged, ${state.gears} of ${gears.length} gears found.` +
        (missing ? ` ${missing === 1 ? "One is" : `${missing} are`} still out there.` : "")
      if (toastEl) toastEl.remove()
      endPanel.hidden = false
      endPanel.querySelector("button").focus({ preventScroll: true })
    }
    function hideEnd() {
      endPanel.hidden = true
      scene.focus({ preventScroll: true })
    }
    // The rocket is back on the pad: step off and on again to fly it once more.
    function explore() {
      state.launch = null
      state.sparks = []
      hideEnd()
    }
    function restart() {
      stations.forEach((s) => {
        s.visited = false
        s.tag.classList.remove("visited", "active")
      })
      gears.forEach((g) => {
        g.got = false
        g.t = 0
      })
      Object.assign(me, { x: START_X, z: road(START_X), y: 0, vy: 0, vx: 0, vz: 0, yaw: PI / 2, phase: 0, move: 0 })
      Object.assign(state, {
        active: -1,
        gears: 0,
        complete: false,
        target: null,
        hold: 0,
        launch: null,
        sparks: [],
        onPad: false,
        intro: document.documentElement.classList.contains("motion-off") ? 1 : 0,
      })
      keys.clear()
      if (hudEl) hudEl.classList.remove("complete")
      padTag.classList.remove("ready")
      if (toastEl) toastEl.remove()
      setDetails(null)
      updateHud()
      hideEnd()
    }
    endPanel.addEventListener("click", (event) => {
      const button = event.target.closest("button")
      if (button) (button.dataset.act === "restart" ? restart : explore)()
    })

    // ---- Expand: the game and its details fill the screen ----
    // Real full screen where the browser allows it (it also lifts the section out of the
    // desk camera's projection); otherwise a fixed overlay, e.g. on iPhone.
    const layout = scene.closest(".experience-layout") || scene
    const expandBtn = document.createElement("button")
    expandBtn.type = "button"
    expandBtn.className = "game-expand"
    scene.appendChild(expandBtn)
    const ICON_EXPAND = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>'
    const ICON_SHRINK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2v4H2M10 2v4h4M14 10h-4v4M2 10h4v4"/></svg>'
    const fullEl = () => document.fullscreenElement || document.webkitFullscreenElement || null
    let expanded = false
    function setExpanded(on, first) {
      expanded = on
      layout.classList.toggle("is-expanded", on)
      document.documentElement.classList.toggle("game-expanded", on && !fullEl())
      expandBtn.innerHTML = (on ? ICON_SHRINK : ICON_EXPAND) + `<span>${on ? "Exit" : "Expand"}</span>`
      expandBtn.setAttribute("aria-label", on ? "Exit full screen" : "Expand the game to full screen")
      expandBtn.setAttribute("aria-pressed", String(on))
      if (!first) resize()
    }
    setExpanded(false, true)
    expandBtn.addEventListener("click", () => {
      if (expanded) {
        if (fullEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document)
        else setExpanded(false)
      } else {
        const ask = layout.requestFullscreen || layout.webkitRequestFullscreen
        if (ask) Promise.resolve(ask.call(layout)).catch(() => setExpanded(true))
        else setExpanded(true)
      }
      scene.focus({ preventScroll: true })
    })
    const onFullChange = () => {
      if (fullEl() === layout) setExpanded(true)
      else if (expanded && !document.documentElement.classList.contains("game-expanded")) setExpanded(false)
    }
    document.addEventListener("fullscreenchange", onFullChange)
    document.addEventListener("webkitfullscreenchange", onFullChange)
    // While expanded, the wheel and drags belong to the game, not the page behind it.
    ;["wheel", "touchmove"].forEach((type) =>
      layout.addEventListener(type, (event) => {
        if (expanded) event.stopPropagation()
      }, { passive: true }),
    )

    function update(dt) {
      state.time += dt
      if (state.intro < 1) state.intro = Math.min(1, state.intro + dt / 2.4)

      // Where the walker wants to go this frame.
      let wx = 0, wz = 0
      const kx = (keys.has("right") ? 1 : 0) - (keys.has("left") ? 1 : 0)
      const kz = (keys.has("down") ? 1 : 0) - (keys.has("up") ? 1 : 0)
      if (kx || kz) {
        wx = kx
        wz = kz
        state.target = null
      } else if (state.hold) {
        const [tx, tz] = roadAhead(state.hold)
        const dx = tx - me.x, dz = tz - me.z
        const d = Math.hypot(dx, dz)
        if (d > 0.3) {
          wx = dx / d
          wz = dz / d
        }
        state.target = null
      } else if (state.target) {
        const dx = state.target[0] - me.x, dz = state.target[1] - me.z
        const d = Math.hypot(dx, dz)
        if (d < 0.2) state.target = null
        else {
          const k = Math.min(1, d / 0.9) / d
          wx = dx * k
          wz = dz * k
        }
      }
      const wl = Math.hypot(wx, wz)
      if (wl > 1) {
        wx /= wl
        wz /= wl
      }
      const SPEED = 5.6
      const k = damp(12, dt)
      me.vx = lerp(me.vx, wx * SPEED, k)
      me.vz = lerp(me.vz, wz * SPEED, k)
      const px = me.x, pz = me.z
      me.x += me.vx * dt
      me.z += me.vz * dt
      collide()
      const moved = Math.hypot(me.x - px, me.z - pz) / Math.max(dt, 1e-4)
      if (state.target) {
        state.stuck = moved < 0.6 ? state.stuck + dt : 0
        if (state.stuck > 0.5) state.target = null
      }
      const speed = Math.hypot(me.vx, me.vz)
      if (speed > 0.4) {
        const want = Math.atan2(me.vx, me.vz)
        let d = want - me.yaw
        d = Math.atan2(Math.sin(d), Math.cos(d))
        me.yaw += d * damp(14, dt)
      }
      me.move = lerp(me.move, Math.min(1, moved / SPEED), damp(10, dt))
      me.phase += moved * dt * 2.1

      // Jumping.
      if (me.y > 0 || me.vy > 0) {
        me.vy -= 19 * dt
        me.y += me.vy * dt
        if (me.y <= 0) {
          me.y = 0
          me.vy = 0
        }
      }

      // Stations: walk up to a door.
      let near = -1, best = 3.0
      stations.forEach((s, i) => {
        const d = Math.hypot(me.x - s.door[0], me.z - s.door[1])
        if (d < best) {
          best = d
          near = i
        }
      })
      if (near !== state.active) {
        state.active = near
        stations.forEach((s, i) => s.tag.classList.toggle("active", i === near))
        setDetails(near >= 0 ? stations[near].job : null)
        if (near >= 0) visit(near)
      }

      // Gears.
      gears.forEach((g) => {
        if (g.got) {
          g.t += dt
          return
        }
        const d = Math.hypot(me.x - g.x, me.y + 0.9 - g.y, me.z - g.z)
        if (d < 1.0) {
          g.got = true
          state.gears++
          updateHud()
          if (state.gears === gears.length) toast(`⚙ All ${gears.length} gears found.`)
        }
      })

      // The launch pad.
      // Only stepping onto it counts, so standing there after a launch does not fire another.
      const onPad = Math.hypot(me.x - PAD.x, me.z - PAD.z) < 2.9
      if (onPad && !state.onPad && !state.launch) {
        if (state.complete) {
          state.launch = { t: 0, y: 0, v: 0 }
          toast("3, 2, 1...")
        } else {
          const left = stations.filter((s) => !s.visited).length
          toast(`Visit every station first: ${left} to go.`)
        }
      }
      state.onPad = onPad
      const L = state.launch
      if (L) {
        L.t += dt
        if (L.t > 1.6) {
          L.v += 7 * dt
          L.y += L.v * dt
          if (L.y < 60) {
            for (let s = 0; s < 3; s++) {
              state.sparks.push({
                x: PAD.x + (Math.random() - 0.5) * 0.4,
                y: L.y + 0.1,
                z: PAD.z + (Math.random() - 0.5) * 0.4,
                vx: (Math.random() - 0.5) * 3,
                vy: -2 - Math.random() * 3,
                vz: (Math.random() - 0.5) * 3,
                life: 1,
              })
            }
          }
        }
        if (L.t > 3.2 && !L.said) {
          L.said = true
          showEnd()
        }
      }
      state.sparks = state.sparks.filter((p) => {
        p.life -= dt * 0.9
        p.vy -= 4 * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.z += p.vz * dt
        if (p.y < 0.3) {
          p.y = 0.3
          p.vy = Math.abs(p.vy) * 0.2
          p.vx *= 1.4
          p.vz *= 1.4
        }
        return p.life > 0
      })

      // Camera: behind and above, a little ahead of where he faces.
      const back = clamp(1.4 / cam.aspect, 1, 1.6)
      const follow = [me.x + me.vx * 0.25, 7.4 * back, me.z + 13.5 * back]
      const look = [me.x + me.vx * 0.3, 0.9 + me.y * 0.4, me.z - 2]
      if (L) {
        const f = smooth(clamp(L.t / 1.8, 0, 1)) * (1 - smooth(clamp((L.t - 7) / 2, 0, 1)))
        look[0] = lerp(look[0], PAD.x, f)
        look[1] = lerp(look[1], Math.min(L.y + 2, 16), f)
        look[2] = lerp(look[2], PAD.z, f)
        follow[1] += f * 3
        follow[2] += f * 6
        if (L.t > 1.2 && L.t < 3) {
          const q = 0.06 * (1 - Math.abs(L.t - 2) )
          follow[0] += (Math.random() - 0.5) * q
          follow[1] += (Math.random() - 0.5) * q
        }
      }
      const ci = smooth(state.intro)
      const wide = [ISLAND.cx - 6, 30, 46]
      const wideAt = [START_X * 0.4, 0, -4]
      const goalEye = [lerp(wide[0], follow[0], ci), lerp(wide[1], follow[1], ci), lerp(wide[2], follow[2], ci)]
      const goalAt = [lerp(wideAt[0], look[0], ci), lerp(wideAt[1], look[1], ci), lerp(wideAt[2], look[2], ci)]
      const kc = state.intro < 1 ? 1 : damp(5, dt)
      for (let a = 0; a < 3; a++) {
        cam.eye[a] = lerp(cam.eye[a], goalEye[a], kc)
        cam.at[a] = lerp(cam.at[a], goalAt[a], kc)
      }
    }

    // ---- Drawing ----
    const W = { css: [0, 0] }
    function resize() {
      const w = scene.clientWidth
      const h = scene.clientHeight
      if (!w || !h) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      W.css = [w, h]
      cam.aspect = w / h
    }

    function project(p) {
      const m = cam.vp
      const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]
      const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]
      const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]
      if (w <= 0.1) return null
      return [((x / w) * 0.5 + 0.5) * W.css[0], (0.5 - (y / w) * 0.5) * W.css[1]]
    }

    function placeTag(el, p) {
      const s = project(p)
      const off = !s || s[0] < -60 || s[0] > W.css[0] + 60 || s[1] < -20 || s[1] > W.css[1] + 40
      el.classList.toggle("off", off)
      if (!off) el.style.transform = `translate(${s[0].toFixed(1)}px, ${s[1].toFixed(1)}px) translate(-50%, -100%)`
    }

    function render() {
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      cam.proj = perspective(cam.fov, cam.aspect, 0.5, 160)
      cam.view = lookAt(cam.eye, cam.at)
      cam.vp = mul(cam.proj, cam.view)
      gl.uniformMatrix4fv(U.uProj, false, cam.proj)
      gl.uniformMatrix4fv(U.uView, false, cam.view)
      gl.uniform3fv(U.uEye, cam.eye)

      gl.depthMask(true)
      draw(meshes.world, I)

      const t = state.time
      const pulse = 0.75 + 0.25 * Math.sin(t * 3)
      stations.forEach((s, i) => {
        const here = i === state.active
        const tint = here ? TINT.here : s.visited ? TINT.done : TINT.idle.map((v) => v * pulse)
        draw(meshes.beacon, chain(T(...s.beacon), S(here ? 1.25 : 1)), tint)
        draw(meshes.ring, chain(T(s.door[0], 0.09, s.door[1]), S(here ? 1.15 : 1)), tint)
      })

      const ready = state.complete
      draw(meshes.padRing, T(PAD.x, 0.28, PAD.z), ready ? TINT.done.map((v) => v * pulse) : TINT.locked)

      gears.forEach((g) => {
        if (g.got && g.t > 0.5) return
        const lift = g.got ? g.t * 4 : Math.sin(t * 2 + g.x) * 0.12
        const sc = g.got ? 1 - g.t * 2 : 1
        draw(meshes.gear, chain(T(g.x, g.y + lift, g.z), RY(t * 2.2 + g.x), RX(PI / 2), S(Math.max(sc, 0.01))))
      })

      const L = state.launch
      const rocketY = L ? L.y : 0
      if (rocketY < 70) {
        const shake = L && L.t > 0.6 && L.t < 1.6 ? (Math.random() - 0.5) * 0.05 : 0
        const R = T(PAD.x + shake, 0.27 + rocketY, PAD.z)
        draw(meshes.rocket, R)
        if (L && L.t > 1.2) {
          const f = 0.8 + Math.random() * 0.4
          draw(meshes.flame, chain(R, T(0, 0.08, 0), S(1, f * Math.min(1, (L.t - 1.2) * 2), 1)))
        }
      }

      // The walker.
      const bob = Math.abs(Math.sin(me.phase)) * 0.05 * me.move
      const base = chain(T(me.x, me.y, me.z), RY(me.yaw))
      const air = me.y > 0.02
      const swing = air ? 0 : Math.sin(me.phase) * 0.8 * me.move
      const breathe = Math.sin(t * 2) * 0.03 * (1 - me.move)
      draw(meshes.body, chain(base, T(0, bob, 0)))
      draw(meshes.arm, chain(base, T(-0.37, 1.48 + bob, 0), RX(air ? -2.4 : swing + breathe), RZ(air ? -0.2 : 0)))
      draw(meshes.arm, chain(base, T(0.37, 1.48 + bob, 0), RX(air ? -2.4 : -swing + breathe), RZ(air ? 0.2 : 0)))
      draw(meshes.leg, chain(base, T(-0.14, 0.88 + bob, 0), RX(air ? -0.6 : -swing)))
      draw(meshes.leg, chain(base, T(0.14, 0.88 + bob, 0), RX(air ? 0.3 : swing)))

      state.sparks.forEach((p) => {
        const heat = clamp(p.life, 0, 1)
        draw(meshes.spark, chain(T(p.x, p.y, p.z), S(0.4 + (1 - heat) * 1.8)), [lerp(0.5, 1, heat), lerp(0.5, 0.75, heat), lerp(0.55, 0.38, heat)], heat)
      })

      // Soft things last: shadows and halos, blended without writing depth.
      gl.depthMask(false)
      const sh = 0.55 * (1 - Math.min(me.y / 3, 0.6))
      draw(meshes.shadow, chain(T(me.x, 0.1, me.z), S(sh)), [0, 0, 0], 0.32)
      gears.forEach((g) => {
        if (!g.got) draw(meshes.shadow, chain(T(g.x, 0.1, g.z), S(0.35)), [0, 0, 0], 0.22)
      })
      stations.forEach((s, i) => {
        const here = i === state.active
        const tint = here ? TINT.here : s.visited ? TINT.done : TINT.idle
        draw(meshes.halo, chain(T(...s.beacon), S(here ? 1.3 : 1 + 0.15 * Math.sin(t * 3 + i))), tint, 0.18)
      })
      gl.depthMask(true)

      stations.forEach((s) => placeTag(s.tag, s.top))
      placeTag(padTag, [PAD.x, 5.6, PAD.z])
    }

    // ---- Loop: runs only while the scene is on screen and the tab is visible ----
    let raf = 0
    let last = 0
    let onScreen = false
    let lost = false
    function frame(now) {
      raf = window.requestAnimationFrame(frame)
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
      last = now
      update(dt)
      render()
    }
    function sync() {
      const run = onScreen && !document.hidden && !lost
      if (run && !raf) {
        last = 0
        resize()
        raf = window.requestAnimationFrame(frame)
      } else if (!run && raf) {
        window.cancelAnimationFrame(raf)
        raf = 0
        keys.clear()
        holdOff()
      }
    }
    if ("IntersectionObserver" in window) {
      new IntersectionObserver((entries) => {
        onScreen = entries[entries.length - 1].isIntersecting
        sync()
      }, { threshold: 0.05 }).observe(scene)
    } else {
      onScreen = true
    }
    document.addEventListener("visibilitychange", sync)
    if ("ResizeObserver" in window) new ResizeObserver(resize).observe(scene)
    else window.addEventListener("resize", resize)

    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault()
      lost = true
      sync()
    })
    canvas.addEventListener("webglcontextrestored", () => {
      try {
        setupGL()
        lost = false
        sync()
      } catch (error) {
        say("The 3D scene stopped. The timeline has every role.")
      }
    })

    // ---- Input ----
    const KEYMAP = { w: "up", arrowup: "up", s: "down", arrowdown: "down", a: "left", arrowleft: "left", d: "right", arrowright: "right" }
    // Capture phase, so the page's own scroll keys (the desk camera) see the key as handled.
    function onKey(event, down) {
      // Escape closes the overlay form of expand (real full screen handles its own).
      if (down && event.key === "Escape" && expanded && !fullEl()) {
        event.preventDefault()
        setExpanded(false)
        return
      }
      if (document.activeElement !== scene || event.ctrlKey || event.metaKey || event.altKey) return
      const key = event.key.toLowerCase()
      if (key === " " || key === "spacebar") {
        event.preventDefault()
        if (down) jump()
        return
      }
      if (key === "escape" && down) {
        scene.blur()
        return
      }
      const dir = KEYMAP[key]
      if (!dir) return
      event.preventDefault()
      if (down) keys.add(dir)
      else keys.delete(dir)
    }
    window.addEventListener("keydown", (event) => onKey(event, true), true)
    window.addEventListener("keyup", (event) => onKey(event, false), true)
    window.addEventListener("blur", () => {
      keys.clear()
      holdOff()
    })
    scene.addEventListener("focusout", () => keys.clear())

    // A tap or click on the ground walks there.
    let downAt = null
    canvas.addEventListener("pointerdown", (event) => {
      downAt = [event.clientX, event.clientY, performance.now()]
    })
    canvas.addEventListener("pointerup", (event) => {
      if (!downAt) return
      const moved = Math.hypot(event.clientX - downAt[0], event.clientY - downAt[1])
      const quick = performance.now() - downAt[2] < 600
      downAt = null
      if (moved > 10 || !quick || !W.css[0]) return
      hint.classList.add("used")
      // offsetX/Y are in the canvas's own pixels even while the section is drawn in
      // perspective on the monitor.
      const nx = (event.offsetX / W.css[0]) * 2 - 1
      const ny = 1 - (event.offsetY / W.css[1]) * 2
      const f = norm(sub(cam.at, cam.eye))
      const r = norm(cross(f, [0, 1, 0]))
      const u = cross(r, f)
      const th = Math.tan(cam.fov / 2)
      const d = norm([
        f[0] + r[0] * nx * th * cam.aspect + u[0] * ny * th,
        f[1] + r[1] * nx * th * cam.aspect + u[1] * ny * th,
        f[2] + r[2] * nx * th * cam.aspect + u[2] * ny * th,
      ])
      if (d[1] > -0.01) return
      const k = -cam.eye[1] / d[1]
      const gx = cam.eye[0] + d[0] * k, gz = cam.eye[2] + d[2] * k
      // A click on a building's lot goes to its door.
      const lot = stations.find((s) => Math.abs(gx - s.x) < 3.4 && gz < s.door[1] && gz > s.z - 8)
      if (lot) walkTo(lot.door[0], lot.door[1])
      else walkTo(gx, gz)
    })
    scene.addEventListener("click", (event) => {
      if (event.target === canvas) scene.focus({ preventScroll: true })
    })

    // On-screen buttons: hold ← or → to follow the road; ↑ jumps.
    function holdOff() {
      state.hold = 0
      ;[moveLeftBtn, moveRightBtn].forEach((b) => b && b.classList.remove("pressed"))
    }
    function bindHold(button, dir) {
      if (!button) return
      button.addEventListener("pointerdown", (event) => {
        event.preventDefault()
        state.hold = dir
        button.classList.add("pressed")
      })
      ;["pointerup", "pointerleave", "pointercancel", "lostpointercapture"].forEach((type) =>
        button.addEventListener(type, () => {
          if (state.hold === dir) holdOff()
        }),
      )
      // Keyboard (Enter or Space on the button): walk to the next station that way.
      button.addEventListener("click", (event) => {
        if (event.detail !== 0) return
        const ahead = stations.filter((s) => (dir > 0 ? s.x > me.x + 1 : s.x < me.x - 1))
        const s = dir > 0 ? ahead[0] : ahead[ahead.length - 1]
        if (s) walkTo(s.door[0], s.door[1])
        else if (dir > 0) walkTo(PAD.x - 2.6, PAD.z + 0.6)
        button.focus()
      })
    }
    bindHold(moveLeftBtn, -1)
    bindHold(moveRightBtn, 1)
    if (moveJumpBtn) {
      moveJumpBtn.addEventListener("pointerdown", (event) => {
        event.preventDefault()
        jump()
      })
      moveJumpBtn.addEventListener("click", (event) => {
        if (event.detail === 0) jump()
      })
    }

    setDetails(null)
    updateHud()
    resize()
    say("")
    sync()

    // Read-only peek for scripted checks (see .claude/skills/verify).
    window.CareerGame3D.debug = () => ({
      me: { x: me.x, y: me.y, z: me.z },
      running: !!raf,
      intro: state.intro,
      active: state.active,
      visited: stations.filter((s) => s.visited).length,
      gears: state.gears,
      complete: state.complete,
      launch: state.launch ? state.launch.t : null,
      ended: !endPanel.hidden,
      expanded,
      fullScreen: !!fullEl(),
      stations: stations.map((s) => ({ door: s.door, x: s.x })),
      gearSpots: gears.map((g) => [g.x, g.y, g.z, g.got]),
      pad: [PAD.x, PAD.z],
    })

    return { remeasure: resize }
  }

  window.CareerGame3D = { init }
})()
