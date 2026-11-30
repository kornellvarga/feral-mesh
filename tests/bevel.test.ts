import { describe, expect, it } from "vitest";
import { faceArea, type Mesh } from "../src/core/mesh.js";
import { bevelEdges, type BevelOptions } from "../src/core/ops/bevel.js";
import { createCone, createCube, createCylinder, createPipe, createPlane, createSphere, createTorus } from "../src/core/primitives.js";
import { topology } from "../src/core/topology.js";
import type { V3 } from "../src/core/vec.js";
import { expectHealthy, signedVolume } from "./helpers.js";

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;
/** Edges whose endpoints both satisfy the predicate. */
function edgesWhere(mesh: Mesh, test: (p: V3, q: V3) => boolean): number[] {
  const topo = topology(mesh), out: number[] = [];
  for (let e = 0; e < topo.edgeCount; e++) if (test(mesh.positions[topo.edgeA[e]], mesh.positions[topo.edgeB[e]])) out.push(e);
  return out;
}
const allEdges = (mesh: Mesh) => Array.from({ length: topology(mesh).edgeCount }, (_, e) => e);
/** Top-front edge of the unit cube (y = z = 0.5). */
const cubeEdge = (mesh: Mesh) => edgesWhere(mesh, (p, q) => near(p[1], 0.5) && near(q[1], 0.5) && near(p[2], 0.5) && near(q[2], 0.5));
const bevel = (mesh: Mesh, edges: number[], options: Partial<BevelOptions> = {}) => {
  const r = bevelEdges(mesh, edges, options);
  if (!r) throw new Error("bevel returned null");
  return r;
};
function healthyClosed(mesh: Mesh) {
  expect(expectHealthy(mesh, { closed: true })).toEqual([]);
  for (let f = 0; f < mesh.faces.length; f++) expect(faceArea(mesh, f)).toBeGreaterThan(1e-9);
}

describe("bevelEdges on a cube", () => {
  it("bevels a single edge with one segment into 7 faces and 10 vertices", () => {
    const cube = createCube();
    const r = bevel(cube, cubeEdge(cube), { depth: 0 });
    expect(r.mesh.faces).toHaveLength(7);
    expect(r.mesh.positions).toHaveLength(10);
    expect(r.faces).toHaveLength(1);
    expect(r.clamped).toBe(false);
    healthyClosed(r.mesh);
    // Fraction 0.5 of half the shortest adjacent edge: 0.25 wide on both faces.
    expect(signedVolume(r.mesh)).toBeCloseTo(1 - 0.25 * 0.25 / 2, 6);
  });

  it("bevels all 12 edges into 26 faces with triangle corners", () => {
    const cube = createCube();
    const r = bevel(cube, allEdges(cube));
    expect(r.mesh.faces).toHaveLength(26);
    expect(r.mesh.positions).toHaveLength(24);
    expect(r.mesh.faces.filter((f) => f.length === 3)).toHaveLength(8);
    healthyClosed(r.mesh);
  });

  it.each([2, 3, 4, 5])("keeps every edge bevel healthy with %i segments", (segments) => {
    const cube = createCube();
    const r = bevel(cube, allEdges(cube), { segments });
    healthyClosed(r.mesh);
    // Strips + Maya-like corner grids (quads, odd counts add a centre triangle).
    const m = Math.floor(segments / 2), cornerFaces = 3 * m * m + (segments % 2 ? 3 * m + 1 : 0);
    expect(r.mesh.faces).toHaveLength(6 + 12 * segments + 8 * cornerFaces);
    expect(r.faces).toHaveLength(12 * segments + 8 * cornerFaces);
    expect(r.clamped).toBe(false);
  });

  it("rounds corners onto a sphere, so the volume approaches the exact fillet", () => {
    const cube = createCube();
    const w = 0.25;
    // Exact rounded cube: core boxes + quarter cylinders + sphere octants.
    const exact = 1 - (12 * (1 - 2 * w) * (w * w - Math.PI * w * w / 4)) - 8 * (w ** 3 - Math.PI * w ** 3 / 6);
    const coarse = signedVolume(bevel(cube, allEdges(cube), { segments: 4 }).mesh);
    const fine = signedVolume(bevel(cube, allEdges(cube), { segments: 12 }).mesh);
    expect(Math.abs(fine - exact)).toBeLessThan(Math.abs(coarse - exact));
    expect(Math.abs(fine - exact)).toBeLessThan(2e-3);
  });

  it.each([1, 2, 3])("keeps a single edge healthy with %i segments", (segments) => {
    const cube = createCube();
    const r = bevel(cube, cubeEdge(cube), { segments });
    healthyClosed(r.mesh);
    // End faces take the profile (no extra cap faces).
    expect(r.mesh.faces).toHaveLength(6 + segments);
  });

  it("orders volumes by depth: concave < flat < round < original", () => {
    const cube = createCube();
    const vol = (depth: number) => signedVolume(bevel(cube, cubeEdge(cube), { segments: 4, depth }).mesh);
    const concave = vol(-1), flat = vol(0), round = vol(1);
    expect(concave).toBeLessThan(flat);
    expect(flat).toBeLessThan(round);
    expect(round).toBeLessThan(1);
    // Round single edge: quarter cylinder of radius 0.25.
    expect(round).toBeCloseTo(1 - (0.0625 - Math.PI * 0.0625 / 4), 2);
  });

  it("keeps the silhouette with chamfer off (support loops)", () => {
    const cube = createCube();
    const even = bevel(cube, cubeEdge(cube), { segments: 2, chamfer: false });
    healthyClosed(even.mesh);
    expect(signedVolume(even.mesh)).toBeCloseTo(1, 9);
    const odd = bevel(cube, cubeEdge(cube), { segments: 3, chamfer: false });
    healthyClosed(odd.mesh);
    const chamfered = signedVolume(bevel(cube, cubeEdge(cube), { segments: 3 }).mesh);
    expect(Math.abs(signedVolume(odd.mesh) - 1)).toBeLessThan(0.01);
    expect(Math.abs(signedVolume(odd.mesh) - 1)).toBeLessThan(Math.abs(chamfered - 1) / 2);
    // Every segment vertex stays on the original cube surface.
    for (const p of odd.mesh.positions) expect(Math.max(...p.map(Math.abs))).toBeCloseTo(0.5, 9);
    const all = bevel(cube, allEdges(cube), { segments: 2, chamfer: false });
    healthyClosed(all.mesh);
    expect(signedVolume(all.mesh)).toBeCloseTo(1, 9);
  });

  it("clamps fraction 1 so bevels never overlap", () => {
    const cube = createCube();
    for (const segments of [1, 3]) {
      const r = bevel(cube, allEdges(cube), { fraction: 1, segments });
      healthyClosed(r.mesh);
      expect(r.clamped).toBe(true);
    }
    const single = bevel(cube, cubeEdge(cube), { fraction: 1, segments: 2 });
    healthyClosed(single.mesh);
    // Huge absolute offsets clamp too.
    const big = bevel(cube, allEdges(cube), { offsetAsFraction: false, offset: 10, segments: 2 });
    healthyClosed(big.mesh);
    expect(big.clamped).toBe(true);
  });

  it("clamps the width on a thin face between two beveled edges", () => {
    const box = createCube({ width: 4, height: 0.2, depth: 4 });
    const top = edgesWhere(box, (p, q) => near(p[1], 0.1) && near(q[1], 0.1) && near(p[2], 2) && near(q[2], 2));
    const bottom = edgesWhere(box, (p, q) => near(p[1], -0.1) && near(q[1], -0.1) && near(p[2], 2) && near(q[2], 2));
    const r = bevel(box, [...top, ...bottom], { offsetAsFraction: false, offset: 0.5 });
    expect(r.clamped).toBe(true);
    healthyClosed(r.mesh);
  });

  it("handles two beveled edges meeting at a corner (mitre, no cap)", () => {
    const cube = createCube();
    const edges = edgesWhere(cube, (p, q) => near(p[1], 0.5) && near(q[1], 0.5) && near(p[2], 0.5) && near(q[2], 0.5))
      .concat(edgesWhere(cube, (p, q) => near(p[0], 0.5) && near(q[0], 0.5) && near(p[1], 0.5) && near(q[1], 0.5)));
    for (const segments of [1, 3]) {
      const r = bevel(cube, edges, { segments });
      healthyClosed(r.mesh);
      expect(r.faces).toHaveLength(2 * segments);
    }
  });

  it("keeps UVs finite and the original faces' texture continuous", () => {
    const cube = createCube();
    const r = bevel(cube, allEdges(cube), { segments: 3 });
    for (const t of r.mesh.uvs) expect(t.every(Number.isFinite)).toBe(true);
    // The shrunken front face keeps its UVs inside the original front island.
    const front = r.mesh.faces.findIndex((f) => f.every((v) => near(r.mesh.positions[v][2], 0.5)));
    for (const t of r.mesh.faceUVs[front].map((i) => r.mesh.uvs[i])) {
      expect(t[0]).toBeGreaterThan(0.375); expect(t[0]).toBeLessThan(0.625);
      expect(t[1]).toBeGreaterThan(0); expect(t[1]).toBeLessThan(0.25);
    }
  });
});

describe("bevelEdges on other shapes", () => {
  it("bevels a full edge loop around a cylinder (straight pass-through, no caps)", () => {
    const cylinder = createCylinder({ subdivisionsHeight: 2 });
    const loop = edgesWhere(cylinder, (p, q) => near(p[1], 0) && near(q[1], 0));
    expect(loop).toHaveLength(20);
    for (const segments of [1, 2]) {
      const r = bevel(cylinder, loop, { segments });
      healthyClosed(r.mesh);
      expect(r.mesh.faces).toHaveLength(cylinder.faces.length + 20 * segments);
    }
  });

  it("bevels the rim loop of a cylinder (cap n-gon is inset)", () => {
    const cylinder = createCylinder();
    const rim = edgesWhere(cylinder, (p, q) => near(p[1], 1) && near(q[1], 1));
    for (const segments of [1, 3]) {
      const r = bevel(cylinder, rim, { segments });
      healthyClosed(r.mesh);
      expect(r.mesh.faces).toHaveLength(cylinder.faces.length + 20 * segments);
      expect(signedVolume(r.mesh)).toBeLessThan(signedVolume(cylinder));
    }
  });

  it("bevels a border edge of a plane without crashing", () => {
    const plane = createPlane({ subdivisionsWidth: 4, subdivisionsHeight: 4 });
    const border = edgesWhere(plane, (p, q) => near(p[2], 0.5) && near(q[2], 0.5) && p[0] > -0.3 && q[0] > -0.3 && p[0] < 0.3 && q[0] < 0.3);
    expect(border.length).toBeGreaterThan(0);
    for (const segments of [1, 3]) {
      const r = bevel(plane, border.slice(0, 1), { segments });
      expect(expectHealthy(r.mesh)).toEqual([]);
      expect(r.mesh.faces).toHaveLength(17);
    }
  });

  it("bevels an interior plane edge that ends on the border and a whole plane", () => {
    const plane = createPlane({ subdivisionsWidth: 4, subdivisionsHeight: 4 });
    const inner = edgesWhere(plane, (p, q) => near(p[0], 0) && near(q[0], 0) && Math.max(p[2], q[2]) > 0.49);
    for (const segments of [1, 2, 3]) {
      const r = bevel(plane, inner, { segments });
      expect(expectHealthy(r.mesh)).toEqual([]);
      // The inner (valence 4) end fades out along the surface; the border end follows the profile.
      expect(r.mesh.faces).toHaveLength(16 + segments);
      for (const p of r.mesh.positions) expect(p[1]).toBeCloseTo(0, 9);
    }
    for (const segments of [1, 2, 3]) {
      const r = bevel(plane, allEdges(plane), { segments });
      expect(expectHealthy(r.mesh)).toEqual([]);
      for (let f = 0; f < r.mesh.faces.length; f++) expect(faceArea(r.mesh, f)).toBeGreaterThan(1e-9);
    }
  });

  it("bevels faces and whole spheres", () => {
    const sphere = createSphere({ subdivisionsAxis: 12, subdivisionsHeight: 8 });
    for (const segments of [1, 2, 3]) healthyClosed(bevel(sphere, allEdges(sphere), { segments }).mesh);
  });

  it("stays fast on ~20k faces", () => {
    const sphere = createSphere({ subdivisionsAxis: 200, subdivisionsHeight: 100 });
    expect(sphere.faces.length).toBe(20000);
    const start = performance.now();
    const r = bevel(sphere, allEdges(sphere), { segments: 1 });
    expect(performance.now() - start).toBeLessThan(8000);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
  }, 15_000); // its own budget is the 8 s above: vitest's default 5 s cut it off on a busy machine first
});

// ------------------------------------------------------------------ command
describe("bevelEdges fuzz", () => {
  // Deterministic random edge subsets and options: every result must stay valid (closed shapes stay
  // closed), non-degenerate and, on convex shapes with convex profiles, outward facing.
  let seed = 12345;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const shapes: Array<[string, () => Mesh, { closed: boolean; convex: boolean }]> = [
    ["cube 2x2x2", () => createCube({ subdivisionsWidth: 2, subdivisionsHeight: 2, subdivisionsDepth: 2 }), { closed: true, convex: true }],
    ["cylinder", () => createCylinder({ subdivisionsAxis: 8, subdivisionsHeight: 2 }), { closed: true, convex: true }],
    ["capped cylinder", () => createCylinder({ subdivisionsAxis: 6, subdivisionsHeight: 1, subdivisionsCaps: 1 }), { closed: true, convex: true }],
    ["sphere", () => createSphere({ subdivisionsAxis: 8, subdivisionsHeight: 6 }), { closed: true, convex: true }],
    ["cone", () => createCone({ subdivisionsAxis: 7, subdivisionsHeight: 2, subdivisionsCaps: 1 }), { closed: true, convex: true }],
    ["torus", () => createTorus({ subdivisionsAxis: 8, subdivisionsHeight: 6 }), { closed: true, convex: false }],
    ["pipe", () => createPipe({ subdivisionsAxis: 8, subdivisionsHeight: 2 }), { closed: true, convex: false }],
    ["plane", () => createPlane({ subdivisionsWidth: 4, subdivisionsHeight: 3 }), { closed: false, convex: false }],
  ];
  it.each(shapes)("random edge subsets of a %s stay healthy", (_, make, { closed, convex }) => {
    const mesh = make();
    for (let trial = 0; trial < 40; trial++) {
      const density = 0.1 + random() * 0.8;
      const edges = allEdges(mesh).filter(() => random() < density);
      const options: Partial<BevelOptions> = {
        segments: 1 + Math.floor(random() * 5), fraction: 0.05 + random() * 0.95, depth: random() < 0.3 ? 0 : random() < 0.2 ? -1 : 1,
        chamfer: random() > 0.2, offsetAsFraction: random() > 0.2, offset: random() * 0.8,
      };
      if (!edges.length) continue;
      const r = bevel(mesh, edges, options);
      const tag = `${trial} ${JSON.stringify(options)}`;
      expect(expectHealthy(r.mesh, { closed }), tag).toEqual([]);
      for (let f = 0; f < r.mesh.faces.length; f++) {
        expect(faceArea(r.mesh, f), tag).toBeGreaterThan(1e-10);
        if (!convex || options.depth! < 0) continue;
        const pts = r.mesh.faces[f].map((v) => r.mesh.positions[v]);
        const c = pts.reduce<V3>((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length, s[2] + p[2] / pts.length], [0, 0, 0]);
        const n = pts.reduce<V3>((s, a, i) => { const b = pts[(i + 1) % pts.length]; return [s[0] + (a[1] - b[1]) * (a[2] + b[2]), s[1] + (a[2] - b[2]) * (a[0] + b[0]), s[2] + (a[0] - b[0]) * (a[1] + b[1])]; }, [0, 0, 0]);
        expect(n[0] * c[0] + n[1] * c[1] + n[2] * c[2], `face ${f} faces inward (${tag})`).toBeGreaterThan(-1e-9);
      }
    }
  });
});
