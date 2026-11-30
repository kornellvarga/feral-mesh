import { describe, expect, it } from "vitest";
import { MeshBuilder, type Mesh } from "../src/core/mesh.js";
import { pokeFaces, triangulateFaces } from "../src/core/ops/edit.js";
import { seeded } from "./helpers.js";
import { createPlane, createSphere } from "../src/core/primitives.js";
import { topology } from "../src/core/topology.js";
import { flapAt } from "../src/repair/flap.js";
import { holeLoops } from "../src/repair/holes.js";
import { trimFaces } from "../src/repair/trim.js";
import { centerOf, expectHealthy, isClosed, normalOf, shellCount } from "./helpers.js";

type P3 = [number, number, number];

const nonManifold = (mesh: Mesh) => topology(mesh).edgeFaces.filter((f) => f.length > 2).length;
/** Angle (degrees) of a face's centre from the +x axis, seen from the sphere's centre. */
const angleFromX = (mesh: Mesh, f: number) => { const c = centerOf(mesh, f); return (Math.acos(c[0] / Math.hypot(...c)) * 180) / Math.PI; };
const facesWhere = (mesh: Mesh, test: (f: number) => boolean) => mesh.faces.map((_, f) => f).filter(test);

describe("Trim: paint away and close", () => {
  for (const [name, make] of [["quads", () => createSphere({ subdivisionsAxis: 32, subdivisionsHeight: 20 })], ["triangles (like Tripo)", () => triangulateFaces(createSphere({ subdivisionsAxis: 32, subdivisionsHeight: 20 }), null).mesh]] as const) {
    it(`closes the hole the paint makes in a closed surface, leaving no border (${name})`, () => {
      const sphere = make();
      const paint = facesWhere(sphere, (f) => angleFromX(sphere, f) < 24);
      const out = trimFaces(sphere, paint);
      expect(out.report).toMatchObject({ removed: paint.length, mended: 1, rims: 0 });
      expect(expectHealthy(out.mesh, { closed: true })).toEqual([]);
      expect(isClosed(out.mesh)).toBe(true);
      expect(holeLoops(out.mesh)).toHaveLength(0);
      expect(nonManifold(out.mesh)).toBe(0);
      expect(shellCount(out.mesh)).toBe(1);
      // The patch continues the sphere: its faces look outward and its points stay near the radius.
      for (const f of out.ids) { const c = centerOf(out.mesh, f), n = normalOf(out.mesh, f); expect((c[0] * n[0] + c[1] * n[1] + c[2] * n[2]) / Math.hypot(...c)).toBeGreaterThan(0.8); }
      const radii = out.mesh.positions.map((p) => Math.hypot(...(p as P3)));
      expect(Math.min(...radii)).toBeGreaterThan(0.95);
      expect(out.report.quads / out.report.faces).toBeGreaterThan(0.8);
    });
  }

  it("drops the scraps the cut sets loose (an island inside a painted ring) and closes the opening", () => {
    const sphere = createSphere({ subdivisionsAxis: 32, subdivisionsHeight: 20 });
    const ring = facesWhere(sphere, (f) => { const a = angleFromX(sphere, f); return a > 20 && a < 32; });
    const island = facesWhere(sphere, (f) => angleFromX(sphere, f) <= 20);
    expect(island.length).toBeGreaterThan(5);
    const out = trimFaces(sphere, ring);
    expect(out.report.dropped).toBe(island.length);
    expect(out.report.mended).toBe(1);
    expect(isClosed(out.mesh)).toBe(true);
    expect(shellCount(out.mesh)).toBe(1);
    expect(nonManifold(out.mesh)).toBe(0);
    expect(expectHealthy(out.mesh, { closed: true })).toEqual([]);
  });

  it("keeps the rest of a small separate part the brush only nicks (a crest, a strap): scraps are judged by their own part", () => {
    const b = new MeshBuilder(createPlane({ width: 10, height: 10, subdivisionsWidth: 10, subdivisionsHeight: 10 }));
    // A strip of six quads standing above the plane, a part of its own.
    const strip: number[] = [];
    let a = b.vertex([0, 2, 0]), c = b.vertex([0, 3, 0]);
    for (let k = 1; k <= 6; k++) {
      const a2 = b.vertex([k, 2, 0]), c2 = b.vertex([k, 3, 0]);
      strip.push(b.face([a, a2, c2, c]));
      a = a2; c = c2;
    }
    const mesh = b.build();
    const out = trimFaces(mesh, [strip[5]]);
    expect(out.report).toMatchObject({ removed: 1, dropped: 0 });
    expect(out.mesh.faces).toHaveLength(100 + 5);
  });

  it("drops a spike the brush leaves (a face hanging into the cut by a corner)", () => {
    const sphere = triangulateFaces(createSphere({ subdivisionsAxis: 32, subdivisionsHeight: 20 }), null).mesh;
    const paint = facesWhere(sphere, (f) => angleFromX(sphere, f) < 24);
    // Keep one triangle of the painted area that touches the rest only along one edge: it would stick into the hole.
    const topo = topology(sphere);
    const inside = new Set(paint);
    const spike = paint.find((f) => topo.faceEdges[f].filter((e) => topo.edgeFaces[e].some((g) => !inside.has(g))).length === 1)!;
    expect(spike).toBeDefined();
    const out = trimFaces(sphere, paint.filter((f) => f !== spike));
    expect(out.report.dropped).toBeGreaterThanOrEqual(1);
    expect(isClosed(out.mesh)).toBe(true);
    expect(nonManifold(out.mesh)).toBe(0);
  });

  it("keeps a trimmed outer edge open, smoothed into a clean rim along the surface", () => {
    const plane = createPlane({ width: 10, height: 10, subdivisionsWidth: 10, subdivisionsHeight: 10 });
    // A staircase corner cut: every cell beyond the diagonal x - z > 3.
    const paint = facesWhere(plane, (f) => { const c = centerOf(plane, f); return c[0] - c[2] > 3; });
    const out = trimFaces(plane, paint);
    expect(out.report).toMatchObject({ mended: 0, rims: 1, faces: 0 });
    expect(expectHealthy(out.mesh)).toEqual([]);
    const loops = holeLoops(out.mesh);
    expect(loops).toHaveLength(1);
    // The new rim runs close to a straight diagonal instead of in steps, and stays in the plane.
    const rim = loops[0].vertices.map((v) => out.mesh.positions[v]).filter((p) => Math.abs(p[0]) < 4.99 && Math.abs(p[2]) < 4.99);
    expect(rim.length).toBeGreaterThan(4);
    const along = rim.map((p) => p[0] - p[2]);
    const mean = along.reduce((s, x) => s + x, 0) / along.length;
    expect(Math.max(...along.map((x) => Math.abs(x - mean)))).toBeLessThan(0.5); // steps of a cell would be ±0.5 and more
    for (const p of out.mesh.positions) expect(Math.abs(p[1])).toBeLessThan(1e-9);
  });

  it("follows the override: rim keeps an interior opening open, close mends every opening", () => {
    const sphere = createSphere({ subdivisionsAxis: 32, subdivisionsHeight: 20 });
    const paint = facesWhere(sphere, (f) => angleFromX(sphere, f) < 24);
    const open = trimFaces(sphere, paint, { mode: "rim" });
    expect(open.report).toMatchObject({ mended: 0, rims: 1 });
    expect(holeLoops(open.mesh)).toHaveLength(1);
    expect(nonManifold(open.mesh)).toBe(0);
    const plane = createPlane({ width: 10, height: 10, subdivisionsWidth: 10, subdivisionsHeight: 10 });
    const corner = facesWhere(plane, (f) => { const c = centerOf(plane, f); return c[0] > 2 && c[2] > 2; });
    const closed = trimFaces(plane, corner, { mode: "close" });
    expect(closed.report.mended).toBe(1);
    expect(expectHealthy(closed.mesh)).toEqual([]);
  });

  it("refuses to trim everything", () => {
    const plane = createPlane();
    expect(() => trimFaces(plane, plane.faces.map((_, f) => f))).toThrow();
    expect(() => trimFaces(plane, [])).toThrow();
  });
});

describe("Trim: the flap under the mouse", () => {
  /** A 4 x 4 plane with extras: a loose quad, a quad on a crowded edge (three faces), a strip of three quads on one edge. */
  function junk() {
    const b = new MeshBuilder(createPlane({ width: 4, height: 4, subdivisionsWidth: 4, subdivisionsHeight: 4 }));
    const plane = b.build();
    const at = (x: number, z: number) => plane.positions.findIndex((p) => Math.abs(p[0] - x) < 1e-9 && Math.abs(p[2] - z) < 1e-9 && Math.abs(p[1]) < 1e-9);
    const loose = b.face([b.vertex([0, 3, 0]), b.vertex([1, 3, 0]), b.vertex([1, 3, -1]), b.vertex([0, 3, -1])]);
    // On the interior edge (0, 0)-(1, 0): a third face standing up from it.
    const hanging = b.face([at(1, 0), at(0, 0), b.vertex([0, 1, 0]), b.vertex([1, 1, 0])]);
    // A strip hanging off the border edge (-2, z=-2)..(-1, z=-2), going outward in -z, quad after quad.
    let a = at(-2, -2), c = at(-1, -2);
    const strip: number[] = [];
    for (let k = 1; k <= 3; k++) {
      const a2 = b.vertex([-2, 0, -2 - k]), c2 = b.vertex([-1, 0, -2 - k]);
      strip.push(b.face([a, a2, c2, c]));
      a = a2; c = c2;
    }
    return { mesh: b.build(), loose, hanging, strip };
  }

  it("finds a loose piece, a piece on a crowded edge and a fin on single edges; the body is never offered", () => {
    const { mesh, loose, hanging, strip } = junk();
    expect(flapAt(mesh, loose)).toEqual({ faces: [loose], kind: "loose" });
    expect(flapAt(mesh, hanging)).toEqual({ faces: [hanging], kind: "hanging" });
    const fin = flapAt(mesh, strip[1]);
    expect(fin?.kind).toBe("fin");
    expect([...(fin?.faces ?? [])].sort((x, y) => x - y)).toEqual(strip);
    expect(flapAt(mesh, 5)).toBeNull();
    // Trimming the fin away leaves the plane as it was: no scraps, nothing crowded.
    const out = trimFaces(mesh, fin!.faces);
    expect(out.report.removed).toBe(3);
    expect(holeLoops(out.mesh).map((l) => l.vertices.length).sort((x, y) => x - y)).toEqual([4, 16]);
  });

  it("counts loose faces that only touch at shared spots (left unwelded) as one loose piece", () => {
    const b = new MeshBuilder(createPlane({ width: 4, height: 4, subdivisionsWidth: 4, subdivisionsHeight: 4 }));
    // A little cone of three triangles above the plane, each with its own copies of the corners.
    const tip: P3 = [0, 3, 0], ring: P3[] = [[0.5, 2, 0], [-0.25, 2, -0.43], [-0.25, 2, 0.43]];
    const cone = [0, 1, 2].map((i) => b.face([b.vertex(tip), b.vertex(ring[i]), b.vertex(ring[(i + 1) % 3])]));
    const mesh = b.build();
    expect(shellCount(mesh)).toBe(4);
    const flap = flapAt(mesh, cone[1]);
    expect(flap?.kind).toBe("loose");
    expect([...flap!.faces].sort((x, y) => x - y)).toEqual(cone);
    const out = trimFaces(mesh, flap!.faces);
    expect(out.mesh.faces).toHaveLength(16);
    expect(holeLoops(out.mesh)).toHaveLength(1);
  });

  it("finds a crumpled patch of the surface itself only when asked (L), and trims it into a smooth, closed surface", () => {
    // A smooth sphere with a crumpled cap: its vertices jolted at random, as Tripo leaves a bag folded into a helmet.
    const sphere = triangulateFaces(createSphere({ subdivisionsAxis: 40, subdivisionsHeight: 24 }), null).mesh;
    const rand = seeded(7);
    const inCap = (p: P3) => p[0] / Math.hypot(...p) > Math.cos((22 * Math.PI) / 180);
    const crumpled = { ...sphere, positions: sphere.positions.map((p) => (inCap(p as P3) ? [p[0] + (rand() - 0.5) * 0.2, p[1] + (rand() - 0.5) * 0.2, p[2] + (rand() - 0.5) * 0.2] as P3 : p)) };
    const capFaces = new Set(facesWhere(crumpled, (f) => angleFromX(crumpled, f) < 18));
    const seed = [...capFaces][Math.floor(capFaces.size / 2)];
    expect(flapAt(crumpled, seed)).toBeNull(); // not on hover: it is part of the surface
    const patch = flapAt(crumpled, seed, { crumpled: true });
    expect(patch?.kind).toBe("crumpled");
    const inside = patch!.faces.filter((f) => angleFromX(crumpled, f) < 26).length;
    expect(inside / patch!.faces.length).toBeGreaterThan(0.9);
    expect(patch!.faces.filter((f) => capFaces.has(f)).length / capFaces.size).toBeGreaterThan(0.5);
    // Smooth faces far from the cap offer nothing.
    const far = facesWhere(crumpled, (f) => angleFromX(crumpled, f) > 90)[3];
    expect(flapAt(crumpled, far, { crumpled: true })).toBeNull();
    const out = trimFaces(crumpled, patch!.faces);
    expect(isClosed(out.mesh)).toBe(true);
    expect(nonManifold(out.mesh)).toBe(0);
  });

  it("finds a packed cluster of tiny faces (crumbs) and trims it away into a clean patch", () => {
    // A plane with one cell poked twice: a fan of twelve triangles, each a twelfth of a cell.
    const plane = createPlane({ width: 8, height: 8, subdivisionsWidth: 8, subdivisionsHeight: 8 });
    const cell = plane.faces.findIndex((_, f) => { const c = centerOf(plane, f); return Math.abs(c[0] - 0.5) < 0.1 && Math.abs(c[2] - 0.5) < 0.1; });
    const once = pokeFaces(plane, [cell]);
    const twice = pokeFaces(once.mesh, once.ids!);
    const mesh = twice.mesh;
    const crumb = twice.ids![0];
    const flap = flapAt(mesh, crumb);
    expect(flap?.kind).toBe("crumbs");
    expect(flap!.faces).toHaveLength(12);
    const out = trimFaces(mesh, flap!.faces);
    expect(out.report.mended).toBe(1);
    expect(out.report.quads).toBe(1); // the cell comes back as one quad
    expect(holeLoops(out.mesh)).toHaveLength(1);
    expect(nonManifold(out.mesh)).toBe(0);
    expect(expectHealthy(out.mesh)).toEqual([]);
  });
});
