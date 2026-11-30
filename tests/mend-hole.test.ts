import { describe, expect, it } from "vitest";
import { MeshBuilder, faceArea, type Mesh } from "../src/core/mesh.js";
import { deleteFaces } from "../src/core/ops/edit.js";
import { createPlane, createSphere } from "../src/core/primitives.js";
import { topology } from "../src/core/topology.js";
import { planMend } from "../src/repair/fill.js";
import { holeLoops, loopOfEdge } from "../src/repair/holes.js";
import { mendLoops, smallHoles } from "../src/repair/mend.js";
import { centerOf, expectHealthy, isClosed, normalOf, uvProblems } from "./helpers.js";

type P3 = [number, number, number];

/** A flat grid (y = 0) of size x size unit cells, centred on the origin. */
const grid = (size: number) => createPlane({ width: size, height: size, subdivisionsWidth: size, subdivisionsHeight: size });

/** Faces of a grid whose centre lies inside a box (x and z ranges). */
function cells(mesh: Mesh, x0: number, x1: number, z0: number, z1: number): number[] {
  return mesh.faces.map((_, f) => f).filter((f) => { const c = centerOf(mesh, f); return c[0] > x0 && c[0] < x1 && c[2] > z0 && c[2] < z1; });
}

/** Open loops other than the outer border (the longest one round). */
function innerLoops(mesh: Mesh) {
  const loops = holeLoops(mesh);
  const longest = Math.max(...loops.map((l) => l.perimeter));
  return loops.filter((l) => l.perimeter !== longest);
}

/** Every face of the mesh faces up (+y): no fold anywhere. */
const allFaceUp = (mesh: Mesh) => mesh.faces.every((_, f) => normalOf(mesh, f)[1] > 0.99);

/** A flat ring (annulus) of `segments` quads around a hole, facing +y. */
function annulus(segments: number, inner = 1, outer = 2): Mesh {
  const b = new MeshBuilder();
  const ring = (r: number) => Array.from({ length: segments }, (_, i) => b.vertex([Math.cos((i / segments) * Math.PI * 2) * r, 0, -Math.sin((i / segments) * Math.PI * 2) * r]));
  const o = ring(outer), n = ring(inner);
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    b.face([o[i], o[j], n[j], n[i]]);
  }
  return b.build();
}

describe("Mend Hole: loops", () => {
  it("finds each open loop in the cap's order, and the loop of an edge", () => {
    const mesh = deleteFaces(grid(6), cells(grid(6), -1, 1, -1, 1)).mesh;
    const loops = holeLoops(mesh);
    expect(loops.map((l) => l.vertices.length).sort((a, b) => a - b)).toEqual([8, 24]);
    const hole = innerLoops(mesh)[0];
    // A face with the loop's corners in this order faces up, like the grid.
    const points = hole.vertices.map((v) => mesh.positions[v]);
    let ny = 0;
    for (let i = 0; i < points.length; i++) { const a = points[i], c = points[(i + 1) % points.length]; ny += (a[2] - c[2]) * (a[0] + c[0]); }
    expect(ny).toBeGreaterThan(0);
    expect(loopOfEdge(mesh, hole.edges[3])).toBe(hole);
    const interior = topology(mesh).edgeFaces.findIndex((f) => f.length === 2);
    expect(loopOfEdge(mesh, interior)).toBeNull();
  });

  it("splits two holes that touch at one corner into two loops", () => {
    const plane = grid(6);
    const mesh = deleteFaces(plane, [...cells(plane, -1, 0, -1, 0), ...cells(plane, 0, 1, 0, 1)]).mesh;
    expect(innerLoops(mesh).map((l) => l.vertices.length)).toEqual([4, 4]);
  });
});

describe("Mend Hole: the fill", () => {
  it("fills an even loop on a quad grid with the grid itself (all quads, lines carried on)", () => {
    const plane = grid(8);
    for (const [x0, x1, z0, z1, quads, points] of [[-1, 1, -1, 1, 4, 1], [-2, 2, -1, 1, 8, 3], [-2, 1, -2, 1, 9, 4]] as const) {
      const mesh = deleteFaces(plane, cells(plane, x0, x1, z0, z1)).mesh;
      const loop = innerLoops(mesh)[0].vertices;
      const patch = planMend(mesh, loop);
      expect(patch.kind).toBe("grid");
      expect(patch.triangles).toBe(0);
      expect(patch.quads).toBe(quads);
      expect(patch.points).toHaveLength(points);
      // The new points land where the deleted grid had its vertices: on whole units, in the plane.
      for (const p of patch.points) {
        expect(Math.abs(p[1])).toBeLessThan(1e-9);
        expect(Math.abs(p[0] - Math.round(p[0]))).toBeLessThan(1e-6);
        expect(Math.abs(p[2] - Math.round(p[2]))).toBeLessThan(1e-6);
      }
      const out = mendLoops(mesh, [loop]);
      expect(expectHealthy(out.mesh)).toEqual([]);
      expect(uvProblems(out.mesh)).toEqual([]);
      expect(holeLoops(out.mesh)).toHaveLength(1); // only the plane's outer border is left
      expect(allFaceUp(out.mesh)).toBe(true);
    }
  });

  it("fills an odd loop with quads and exactly one triangle, placed inside the strip", () => {
    for (const segments of [5, 7, 9, 11, 13]) {
      const mesh = annulus(segments);
      const loop = innerLoops(mesh)[0].vertices;
      expect(loop).toHaveLength(segments);
      const out = mendLoops(mesh, [loop]);
      expect(out.report.triangles).toBe(1);
      expect(out.report.quads).toBe(out.report.faces - 1);
      expect(expectHealthy(out.mesh)).toEqual([]);
      expect(holeLoops(out.mesh)).toHaveLength(1);
      expect(allFaceUp(out.mesh)).toBe(true);
      const patchArea = out.ids.reduce((s, f) => s + faceArea(out.mesh, f), 0);
      const holeArea = (segments / 2) * Math.sin((2 * Math.PI) / segments);
      expect(patchArea).toBeCloseTo(holeArea, 6);
    }
  });

  it("closes tiny loops with one face: a triangle or a quad", () => {
    const tri = annulus(3);
    expect(planMend(tri, innerLoops(tri)[0].vertices)).toMatchObject({ kind: "triangle", triangles: 1, quads: 0 });
    const quad = annulus(4);
    expect(planMend(quad, innerLoops(quad)[0].vertices)).toMatchObject({ kind: "quad", triangles: 0, quads: 1 });
  });

  it("continues the curvature of a curved surface instead of spanning the hole flat", () => {
    const sphere = createSphere({ radius: 1, subdivisionsAxis: 32, subdivisionsHeight: 20 });
    // A round hole on the side, about 50 degrees across.
    const hole = sphere.faces.map((_, f) => f).filter((f) => { const c = centerOf(sphere, f); return c[0] / Math.hypot(...c) > Math.cos((25 * Math.PI) / 180); });
    const mesh = deleteFaces(sphere, hole).mesh;
    const loops = holeLoops(mesh);
    expect(loops).toHaveLength(1);
    const out = mendLoops(mesh, [loops[0].vertices]);
    expect(expectHealthy(out.mesh, { closed: true })).toEqual([]);
    expect(isClosed(out.mesh)).toBe(true);
    const radii = out.mesh.positions.slice(mesh.positions.length).map((p) => Math.hypot(...(p as P3)));
    expect(radii.length).toBeGreaterThan(4);
    // A flat cap would sink to cos(25 degrees) = 0.906 in the middle; the faired patch stays on the sphere.
    expect(Math.min(...radii)).toBeGreaterThan(0.985);
    expect(Math.max(...radii)).toBeLessThan(1.01);
    expect(out.report.quads / out.report.faces).toBeGreaterThan(0.9);
    // No fold: every new face looks outward like the sphere around it.
    for (const f of out.ids) { const c = centerOf(out.mesh, f), n = normalOf(out.mesh, f); expect((c[0] * n[0] + c[1] * n[1] + c[2] * n[2]) / Math.hypot(...c)).toBeGreaterThan(0.9); }
  });

  it("fills a hole with a concave notch without folding over the notch", () => {
    const plane = grid(9); // cell centres on whole units
    const at = (f: number, x: number, z: number) => { const c = centerOf(plane, f); return Math.abs(c[0] - x) < 0.1 && Math.abs(c[2] - z) < 0.1; };
    // A 3 x 3 hole with its corner cell kept (the loop turns inward there); a 4 x 3 hole with a cell of its long side
    // kept; and a U: the same with two cells kept, a notch two cells deep.
    const cases = [
      { remove: cells(plane, -1.5, 1.5, -1.5, 1.5).filter((f) => !at(f, 1, -1)), cells: 8 },
      { remove: cells(plane, -1.5, 2.5, -1.5, 1.5).filter((f) => !at(f, 0, -1)), cells: 11 },
      { remove: cells(plane, -1.5, 2.5, -1.5, 1.5).filter((f) => !at(f, 0, -1) && !at(f, 0, 0)), cells: 10 },
    ];
    for (const { remove, cells: count } of cases) {
      expect(remove).toHaveLength(count);
      const mesh = deleteFaces(plane, remove).mesh;
      const loop = innerLoops(mesh)[0].vertices;
      const out = mendLoops(mesh, [loop]);
      expect(expectHealthy(out.mesh)).toEqual([]);
      expect(allFaceUp(out.mesh)).toBe(true);
      expect(holeLoops(out.mesh)).toHaveLength(1);
      const patchArea = out.ids.reduce((s, f) => s + faceArea(out.mesh, f), 0);
      expect(patchArea).toBeCloseTo(count, 6); // exactly the hole: nothing overlaps the notch
      expect(out.report.triangles).toBe(loop.length % 2);
      expect(out.report.quads / out.report.faces).toBeGreaterThan(0.85);
    }
  });

  it("closes a crack whose lips are offset (one overhangs the other) with a strip of quads standing across it", () => {
    // A Z-fold, as on crowns_chair's seat: a sheet at y = 0 up to z = 0, and a sheet one higher (y = 1) that starts back
    // at z = -0.3 and runs on over it, both facing up; sloped end cells join them. The crack between, four cells long, is
    // the hole. The strip that closes it leans back across the surface, its faces turned away from the rim's by more than
    // 90 degrees, and it is still the right fill (not a fold to fall back from).
    const b = new MeshBuilder();
    const xs = [0, 1, 2, 3, 4, 5, 6];
    const low0 = xs.map((x) => b.vertex([x, 0, -2])), low1 = xs.map((x) => b.vertex([x, 0, 0]));
    const high0 = xs.map((x) => b.vertex([x, 1, -0.3])), high1 = xs.map((x) => b.vertex([x, 1, 1.7]));
    for (let i = 0; i < 6; i++) {
      b.face([low0[i], low1[i], low1[i + 1], low0[i + 1]]);
      b.face([high0[i], high1[i], high1[i + 1], high0[i + 1]]);
    }
    b.face([low1[0], high0[0], high0[1], low1[1]]);
    b.face([low1[5], high0[5], high0[6], low1[6]]);
    const mesh = b.build();
    expect(expectHealthy(mesh)).toEqual([]);
    expect(normalOf(mesh, 0)[1]).toBeGreaterThan(0.99);
    expect(normalOf(mesh, 1)[1]).toBeGreaterThan(0.99);
    const loop = holeLoops(mesh).find((l) => l.vertices.length === 10)!.vertices;
    const patch = planMend(mesh, loop);
    expect(patch.kind).toBe("grid");
    expect(patch.quads).toBe(4);
    expect(patch.triangles).toBe(0);
    expect(patch.smoothness).toBeLessThan(0); // it does stand across
    const out = mendLoops(mesh, [loop]);
    expect(expectHealthy(out.mesh)).toEqual([]);
  });

  it("mends every small hole under a size and leaves the outer border and scraps alone", () => {
    const plane = grid(12);
    const removed = [...cells(plane, -5, -4, -5, -4), ...cells(plane, -1, 1, -1, 1), ...cells(plane, 2, 5, 2, 5)];
    const mesh = deleteFaces(plane, removed).mesh;
    // A stray triangle floating above: a scrap, not a hole.
    const b = new MeshBuilder(mesh);
    const s = [b.vertex([0, 2, 0]), b.vertex([1, 2, 0]), b.vertex([0, 2, -1])];
    b.face(s);
    const withScrap = b.build();
    const small = smallHoles(withScrap, 16);
    expect(small.map((l) => l.vertices.length).sort((a, c) => a - c)).toEqual([4, 8, 12]);
    const out = mendLoops(withScrap, small.map((l) => l.vertices));
    expect(expectHealthy(out.mesh)).toEqual([]);
    expect(out.report.mended).toBe(3);
    expect(holeLoops(out.mesh).map((l) => l.vertices.length).sort((a, c) => a - c)).toEqual([3, 48]);
    expect(smallHoles(withScrap, 8).map((l) => l.vertices.length).sort((a, c) => a - c)).toEqual([4, 8]);
  });

  it("carries the material and UVs of the faces around the hole into the patch", () => {
    const plane = grid(6);
    const painted = { ...plane, faceMaterials: plane.faces.map((_, f) => (centerOf(plane, f)[0] < 0 ? "left" : "right")) };
    const mesh = deleteFaces(painted, cells(painted, -1, 1, -1, 1)).mesh;
    const out = mendLoops(mesh, [innerLoops(mesh)[0].vertices]);
    for (const f of out.ids) expect(out.mesh.faceMaterials[f]).toBe(centerOf(out.mesh, f)[0] < 0 ? "left" : "right");
    expect(uvProblems(out.mesh)).toEqual([]);
    // The centre UV is the plane's centre UV.
    const centre = out.mesh.positions.length - 1;
    const f = out.mesh.faces.findIndex((face) => face.includes(centre));
    const uv = out.mesh.uvs[out.mesh.faceUVs[f][out.mesh.faces[f].indexOf(centre)]];
    expect(uv[0]).toBeCloseTo(0.5, 6);
    expect(uv[1]).toBeCloseTo(0.5, 6);
  });
});
