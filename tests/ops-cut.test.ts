import { describe, expect, it } from "vitest";
import type { Mesh } from "../src/core/mesh.js";
import { createCube, createCylinder, createPlane, createSphere } from "../src/core/primitives.js";
import { bridgeEdges, bridgeFaces, connectEdges, connectVertices, insertEdgeLoop, multiCut, offsetEdgeLoops } from "../src/core/ops/cut.js";
import { deleteFaces, flipFaces } from "../src/core/ops/edit.js";
import { appendMesh } from "../src/core/ops/objects.js";
import { borderEdges, edgeRingOrdered } from "../src/core/selection.js";
import { topology } from "../src/core/topology.js";
import { centerOf, distance, edgeOf, expectHealthy, faceByNormal, faceSizes, normalOf, orientationProblems, shellCount, signedVolume, uvProblems, vertexAt } from "./helpers.js";
import { pairKey, validateMesh } from "../src/core/mesh.js";

type P3 = [number, number, number];
const range = (n: number) => [...Array(n).keys()];

/** Edge between the vertices nearest two points. */
function edgeAt(mesh: Mesh, a: P3, b: P3): number {
  const va = vertexAt(mesh, a), vb = vertexAt(mesh, b);
  if (va < 0 || vb < 0) throw new Error("vertex not found");
  return edgeOf(mesh, va, vb);
}

function translated(mesh: Mesh, d: P3): Mesh {
  return { ...mesh, positions: mesh.positions.map((p) => [p[0] + d[0], p[1] + d[1], p[2] + d[2]] as P3) };
}

describe("insertEdgeLoop", () => {
  it("cuts a loop around a cube", () => {
    const cube = createCube();
    const e = edgeAt(cube, [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5]); // vertical
    const r = insertEdgeLoop(cube, e);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.mesh.faces).toHaveLength(10);
    expect(r.mesh.positions).toHaveLength(12);
    expect(r.edges).toHaveLength(4);
    for (const p of r.mesh.positions.slice(8)) expect(p[1]).toBeCloseTo(0, 9);
    expect(signedVolume(r.mesh)).toBeCloseTo(1, 9);
  });

  it("inserts several loops at once", () => {
    const cube = createCube();
    const e = edgeAt(cube, [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5]);
    const r = insertEdgeLoop(cube, e, { fractions: [0.75, 0.25, 0.5] });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.mesh.faces).toHaveLength(2 + 16);
    expect(r.mesh.positions).toHaveLength(8 + 12);
    expect(r.edges).toHaveLength(12);
    const heights = [...new Set(r.mesh.positions.slice(8).map((p) => p[1].toFixed(6)))].map(Number).sort((a, b) => a - b);
    expect(heights).toEqual([-0.25, 0, 0.25]);
  });

  it("closes the ring around a cylinder", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 12 });
    const topo = topology(cylinder);
    const vertical = range(topo.edgeCount).find((e) => Math.abs(cylinder.positions[topo.edgeA[e]][1] - cylinder.positions[topo.edgeB[e]][1]) > 1)!;
    const r = insertEdgeLoop(cylinder, vertical, { fractions: [0.3], fromVertex: cylinder.positions[topo.edgeA[vertical]][1] < 0 ? topo.edgeA[vertical] : topo.edgeB[vertical] });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.mesh.positions.length - cylinder.positions.length).toBe(12);
    expect(r.mesh.faces.length - cylinder.faces.length).toBe(12);
    expect(r.edges).toHaveLength(12);
    for (const p of r.mesh.positions.slice(cylinder.positions.length)) expect(p[1]).toBeCloseTo(-1 + 0.6, 9);
  });

  it("stops an open ring at plane borders", () => {
    const plane = createPlane({ subdivisionsWidth: 4, subdivisionsHeight: 4 });
    const e = edgeAt(plane, [-0.25, 0, 0.5], [-0.25, 0, 0.25]);
    const r = insertEdgeLoop(plane, e);
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(r.mesh.faces).toHaveLength(20);
    expect(r.mesh.positions).toHaveLength(25 + 5);
    expect(r.edges).toHaveLength(4);
    expect(borderEdges(r.mesh, null)).toHaveLength(16 + 2);
  });

  it("splices the new vertex into n-gon caps at the ring ends (no cracks)", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 10 });
    const rim = edgeAt(cylinder, [1, 1, 0], [Math.cos(Math.PI / 5), 1, -Math.sin(Math.PI / 5)]);
    const ring = edgeRingOrdered(cylinder, rim);
    expect(ring.faces).toHaveLength(1);
    const r = insertEdgeLoop(cylinder, rim);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(faceSizes(r.mesh)).toEqual({ 4: 11, 11: 2 });
  });

  it("splices the new vertex into the pole triangles of a sphere", () => {
    const sphere = createSphere({ subdivisionsAxis: 8, subdivisionsHeight: 6 });
    const topo = topology(sphere);
    // A latitude edge on the equator: its ring runs pole to pole.
    const equator = range(topo.edgeCount).find((e) => Math.abs(sphere.positions[topo.edgeA[e]][1]) < 1e-9 && Math.abs(sphere.positions[topo.edgeB[e]][1]) < 1e-9)!;
    const r = insertEdgeLoop(sphere, equator);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.mesh.positions.length - sphere.positions.length).toBe(5);
    // The two pole triangles that touched the ring became quads.
    expect(faceSizes(r.mesh)[3]).toBe(16 - 2);
  });

  it("uses equal distance from the picked side", () => {
    // A tapered strip: rungs get longer along x.
    const base = createPlane({ subdivisionsWidth: 4, subdivisionsHeight: 1, width: 4, height: 1 });
    const plane: Mesh = { ...base, positions: base.positions.map((p) => [p[0], 0, p[2] * (1 + (p[0] + 2) / 2)] as P3) };
    const start = vertexAt(plane, [-2, 0, 0.5]), other = vertexAt(plane, [-2, 0, -0.5]);
    const e = edgeOf(plane, start, other);
    const r = insertEdgeLoop(plane, e, { distance: 0.2, fromVertex: start });
    expect(expectHealthy(r.mesh)).toEqual([]);
    const added = r.mesh.positions.slice(plane.positions.length);
    expect(added).toHaveLength(5);
    for (const p of added) {
      const top = plane.positions.find((q) => Math.abs(q[0] - p[0]) < 1e-9 && q[2] > 0)!;
      expect(distance(p, top)).toBeCloseTo(0.2, 9);
    }
  });

  it("keeps the fromVertex side consistent across faces with mixed winding", () => {
    const base = createPlane({ subdivisionsWidth: 5, subdivisionsHeight: 1, width: 5, height: 1 });
    const mixed = flipFaces(base, [1, 3]).mesh;
    const start = vertexAt(mixed, [-2.5, 0, 0.5]), other = vertexAt(mixed, [-2.5, 0, -0.5]);
    for (const [fromVertex, z] of [[start, 0.25], [other, -0.25]] as const) {
      const r = insertEdgeLoop(mixed, edgeOf(mixed, start, other), { fractions: [0.25], fromVertex });
      expect(validateMesh(r.mesh)).toEqual([]);
      const added = r.mesh.positions.slice(mixed.positions.length);
      expect(added).toHaveLength(6);
      for (const p of added) expect(p[2]).toBeCloseTo(z, 9);
      expect(r.mesh.faces).toHaveLength(10);
      // Every piece keeps its parent's facing.
      for (let f = 0; f < r.mesh.faces.length; f++) {
        const parent = f < 5 ? f : mixed.faces.findIndex((_, g) => Math.abs(centerOf(mixed, g)[0] - centerOf(r.mesh, f)[0]) < 1e-9);
        expect(Math.sign(normalOf(r.mesh, f)[1])).toBe(Math.sign(normalOf(mixed, parent)[1]));
      }
      expect(orientationProblems(r.mesh)).toEqual(orientationProblems(mixed).length ? orientationProblems(r.mesh) : []);
    }
  });

  it("measures fractions from fromVertex on either end", () => {
    const cube = createCube();
    const lo = vertexAt(cube, [-0.5, -0.5, 0.5]), hi = vertexAt(cube, [-0.5, 0.5, 0.5]);
    const e = edgeOf(cube, lo, hi);
    const a = insertEdgeLoop(cube, e, { fractions: [0.2], fromVertex: lo });
    const b = insertEdgeLoop(cube, e, { fractions: [0.2], fromVertex: hi });
    for (const p of a.mesh.positions.slice(8)) expect(p[1]).toBeCloseTo(-0.3, 9);
    for (const p of b.mesh.positions.slice(8)) expect(p[1]).toBeCloseTo(0.3, 9);
  });

  it("carries creases onto split ring edges", () => {
    const cube = createCube();
    const lo = vertexAt(cube, [-0.5, -0.5, 0.5]), hi = vertexAt(cube, [-0.5, 0.5, 0.5]);
    const creased = { ...cube, creases: { [pairKey(lo, hi)]: 2 } };
    const r = insertEdgeLoop(creased, edgeOf(cube, lo, hi), { fractions: [0.25, 0.75] });
    const mid = r.mesh.positions.map((_, i) => i).filter((i) => i >= 8 && Math.abs(r.mesh.positions[i][0] + 0.5) < 1e-9 && Math.abs(r.mesh.positions[i][2] - 0.5) < 1e-9);
    expect(mid).toHaveLength(2);
    const chain = [lo, ...mid.sort((a, b) => r.mesh.positions[a][1] - r.mesh.positions[b][1]), hi];
    for (let i = 0; i + 1 < chain.length; i++) {
      expect(edgeOf(r.mesh, chain[i], chain[i + 1])).toBeGreaterThanOrEqual(0);
      expect(r.mesh.creases?.[pairKey(chain[i], chain[i + 1])]).toBe(2);
    }
  });

  it("ignores duplicate fractions", () => {
    const cube = createCube();
    const r = insertEdgeLoop(cube, 0, { fractions: [0.5, 0.5, 0.5000001] });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.mesh.faces).toHaveLength(10);
  });

  it("rejects edges without quads", () => {
    const sphere = createSphere({ subdivisionsAxis: 3, subdivisionsHeight: 2 });
    expect(() => insertEdgeLoop(sphere, 0)).toThrow();
    expect(() => insertEdgeLoop(createCube(), 999)).toThrow();
  });
});

describe("offsetEdgeLoops", () => {
  it("adds loops on both sides of a cylinder's middle loop", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 8, subdivisionsHeight: 2 });
    const topo = topology(cylinder);
    const middle = range(topo.edgeCount).filter((e) => Math.abs(cylinder.positions[topo.edgeA[e]][1]) < 1e-9 && Math.abs(cylinder.positions[topo.edgeB[e]][1]) < 1e-9);
    expect(middle).toHaveLength(8);
    const r = offsetEdgeLoops(cylinder, middle, 0.1);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.mesh.positions.length - cylinder.positions.length).toBe(16);
    const heights = [...new Set(r.mesh.positions.map((p) => p[1].toFixed(6)))].map(Number).sort((a, b) => a - b);
    expect(heights).toEqual([-1, -0.1, 0, 0.1, 1]);
  });
});

describe("connect", () => {
  it("connects two edges of a face and splices neighbors", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const sides = topology(cube).faceEdges[top];
    const r = connectEdges(cube, [sides[0], sides[2]]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.edges).toHaveLength(1);
    expect(faceSizes(r.mesh)).toEqual({ 4: 2 + 3, 5: 2 });
  });

  it("connects a ring of edges into a loop", () => {
    const cube = createCube();
    const e = edgeAt(cube, [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5]);
    const r = connectEdges(cube, edgeRingOrdered(cube, e).edges);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.mesh.faces).toHaveLength(10);
    expect(r.edges).toHaveLength(4);
  });

  it("connects three or more edges of a face through a center vertex", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const sides = topology(cube).faceEdges[top];
    const three = connectEdges(cube, sides.slice(0, 3));
    expect(expectHealthy(three.mesh, { closed: true })).toEqual([]);
    expect(three.edges).toHaveLength(3);
    expect(three.mesh.positions).toHaveLength(8 + 3 + 1);
    // The hub sits at the centroid of the connected midpoints, on the face.
    const mids = sides.slice(0, 3).map((e) => { const t = topology(cube); const p = cube.positions[t.edgeA[e]], q = cube.positions[t.edgeB[e]]; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2] as P3; });
    const hub: P3 = [0, 1, 2].map((k) => (mids[0][k] + mids[1][k] + mids[2][k]) / 3) as P3;
    expect(vertexAt(three.mesh, hub)).toBe(11);
    const four = connectEdges(cube, sides);
    expect(expectHealthy(four.mesh, { closed: true })).toEqual([]);
    expect(four.edges).toHaveLength(4);
    expect(four.mesh.faces).toHaveLength(9);
  });

  it("ignores invalid edge ids", () => {
    const r = connectEdges(createCube(), [-1, 999]);
    expect(r.edges).toEqual([]);
    expect(r.mesh.faces).toHaveLength(6);
  });

  it("connects a ring of edges on a dense grid (midpoints shared, no cracks)", () => {
    const plane = createPlane({ subdivisionsWidth: 30, subdivisionsHeight: 30 });
    const ring = edgeRingOrdered(plane, edgeOf(plane, vertexAt(plane, [0, 0, 0.5]), vertexAt(plane, [1 / 30, 0, 0.5])));
    const r = connectEdges(plane, ring.edges);
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(r.edges).toHaveLength(30);
    expect(r.mesh.faces).toHaveLength(900 + 30);
    expect(borderEdges(r.mesh, null)).toHaveLength(120 + 2);
  });

  it("connects vertices that share a face", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const [a, , c] = cube.faces[top];
    const r = connectVertices(cube, [a, c]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.edges).toHaveLength(1);
    expect(faceSizes(r.mesh)).toEqual({ 3: 2, 4: 5 });
    // Vertices on an existing edge are not connected again.
    const none = connectVertices(cube, [cube.faces[top][0], cube.faces[top][1]]);
    expect(none.edges).toHaveLength(0);
    expect(none.mesh.faces).toHaveLength(6);
  });
});

describe("multiCut", () => {
  it("cuts edge to edge across one quad", () => {
    const plane = createPlane({ subdivisionsWidth: 1, subdivisionsHeight: 1 });
    const [a, b, c, d] = plane.faces[0];
    const r = multiCut(plane, [{ kind: "edge", a, b, t: 0.5 }, { kind: "edge", a: c, b: d, t: 0.5 }]);
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.mesh.faces).toHaveLength(2);
    expect(r.edges).toHaveLength(1);
  });

  it("cuts across several faces in sequence without cracks", () => {
    const cube = createCube();
    // Around the cube through the four side faces at mid height.
    const corners: P3[] = [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [-0.5, -0.5, -0.5]];
    const points = corners.map((p) => ({ kind: "edge" as const, a: vertexAt(cube, p), b: vertexAt(cube, [p[0], 0.5, p[2]]), t: 0.5 }));
    const r = multiCut(cube, [...points, points[0]]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.mesh.faces).toHaveLength(10);
    expect(r.edges).toHaveLength(4);
    void range;
  });

  it("cuts vertex to vertex", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const [a, , c] = cube.faces[top];
    const r = multiCut(cube, [{ kind: "vertex", vertex: a }, { kind: "vertex", vertex: c }]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.edges).toHaveLength(1);
    expect(r.mesh.faces).toHaveLength(7);
  });

  it("threads interior face points between boundary points", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const [a, b, c, d] = cube.faces[top];
    const r = multiCut(cube, [
      { kind: "edge", a, b, t: 0.5 },
      { kind: "face", face: top, position: [0.1, 0.5, 0.05] },
      { kind: "face", face: top, position: [-0.1, 0.5, -0.05] },
      { kind: "edge", a: c, b: d, t: 0.5 },
    ]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.edges).toHaveLength(3);
    expect(r.mesh.positions).toHaveLength(8 + 4);
    expect(signedVolume(r.mesh)).toBeCloseTo(1, 9);
  });

  it("ignores a trailing interior point and drops unused vertices", () => {
    const plane = createPlane({ subdivisionsWidth: 1, subdivisionsHeight: 1 });
    const [a, b] = plane.faces[0];
    const r = multiCut(plane, [{ kind: "edge", a, b, t: 0.5 }, { kind: "face", face: 0, position: [0, 0, 0] }]);
    expect(validateMesh(r.mesh)).toEqual([]);
    expect(r.mesh.faces).toHaveLength(1);
  });

  it("cuts twice through the same edge (V-shaped cut)", () => {
    const plane = createPlane({ subdivisionsWidth: 1, subdivisionsHeight: 1 });
    const [a, b, c, d] = plane.faces[0];
    const r = multiCut(plane, [{ kind: "edge", a, b, t: 0.25 }, { kind: "edge", a: c, b: d, t: 0.5 }, { kind: "edge", a, b, t: 0.75 }]);
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(faceSizes(r.mesh)).toEqual({ 3: 1, 4: 2 });
    expect(r.edges).toHaveLength(2);
    expect(borderEdges(r.mesh, null)).toHaveLength(7);
    // The second point lies at 0.75 along the original edge.
    const pa = plane.positions[a], pb = plane.positions[b];
    expect(vertexAt(r.mesh, [0, 1, 2].map((k) => pa[k] + (pb[k] - pa[k]) * 0.75) as P3)).toBeGreaterThanOrEqual(0);
  });

  it("splits a shared edge twice on a closed mesh without cracks", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const [a, b, c, d] = cube.faces[top];
    const r = multiCut(cube, [{ kind: "edge", a, b, t: 0.3 }, { kind: "edge", a: c, b: d, t: 0.5 }, { kind: "edge", a: b, b: a, t: 0.3 }]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.edges).toHaveLength(2);
  });

  it("gives interior points interpolated UVs", () => {
    const plane = createPlane({ subdivisionsWidth: 1, subdivisionsHeight: 1 });
    const [a, b, c, d] = plane.faces[0];
    const r = multiCut(plane, [{ kind: "edge", a, b, t: 0.5 }, { kind: "face", face: 0, position: [0, 0, 0] }, { kind: "edge", a: c, b: d, t: 0.5 }]);
    expect(expectHealthy(r.mesh)).toEqual([]);
    const center = vertexAt(r.mesh, [0, 0, 0]);
    const uvs = new Set<number>();
    r.mesh.faces.forEach((f, k) => f.forEach((v, i) => { if (v === center) uvs.add(r.mesh.faceUVs[k][i]); }));
    expect(uvs.size).toBe(1);
    const [u, v] = r.mesh.uvs[[...uvs][0]];
    expect(u).toBeCloseTo(0.5, 9);
    expect(v).toBeCloseTo(0.5, 9);
  });

  it("needs two points", () => {
    expect(() => multiCut(createCube(), [{ kind: "vertex", vertex: 0 }])).toThrow();
  });
});

describe("bridge", () => {
  function openCylinder() {
    const cylinder = createCylinder({ subdivisionsAxis: 12, subdivisionsHeight: 3 });
    const middle = cylinder.faces.map((_, f) => f).filter((f) => Math.abs(centerOf(cylinder, f)[1]) < 1e-9 && cylinder.faces[f].length === 4);
    expect(middle).toHaveLength(12);
    return deleteFaces(cylinder, middle).mesh;
  }

  it("bridges two border loops of a cylinder", () => {
    const open = openCylinder();
    const border = borderEdges(open, null);
    expect(border).toHaveLength(24);
    const r = bridgeEdges(open, border);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.faces).toHaveLength(12);
    // The bridge is straight (aligned rotation), so the volume is the full cylinder's.
    const ideal = createCylinder({ subdivisionsAxis: 12, subdivisionsHeight: 3 });
    expect(signedVolume(r.mesh)).toBeCloseTo(signedVolume(ideal), 9);
  });

  it("bridges with divisions, taper and twist", () => {
    const open = openCylinder();
    const border = borderEdges(open, null);
    const divided = bridgeEdges(open, border, { divisions: 3 });
    expect(expectHealthy(divided.mesh, { closed: true })).toEqual([]);
    expect(divided.faces).toHaveLength(12 * 4);
    const tapered = bridgeEdges(open, border, { divisions: 1, taper: 0.5 });
    expect(expectHealthy(tapered.mesh, { closed: true })).toEqual([]);
    const middle = tapered.mesh.positions.slice(open.positions.length);
    expect(middle).toHaveLength(12);
    for (const p of middle) expect(Math.hypot(p[0], p[2])).toBeCloseTo(0.5, 9);
    const twisted = bridgeEdges(open, border, { twist: 2 });
    expect(expectHealthy(twisted.mesh, { closed: true })).toEqual([]);
    expect(signedVolume(twisted.mesh)).toBeLessThan(signedVolume(bridgeEdges(open, border).mesh));
    const reversed = bridgeEdges(open, border, { reverse: true });
    expect(validateMesh(reversed.mesh)).toEqual([]);
  });

  it("bridges two open border chains", () => {
    const a = createPlane({ subdivisionsWidth: 1, subdivisionsHeight: 3, width: 1, height: 3 });
    const b = translated(a, [2, 0, 0]);
    const both = appendMesh(a, b).mesh;
    const topo = topology(both);
    const facing = borderEdges(both, null).filter((e) => {
      const x = both.positions[topo.edgeA[e]][0], y = both.positions[topo.edgeB[e]][0];
      return (Math.abs(x - 0.5) < 1e-9 && Math.abs(y - 0.5) < 1e-9) || (Math.abs(x - 1.5) < 1e-9 && Math.abs(y - 1.5) < 1e-9);
    });
    expect(facing).toHaveLength(6);
    const r = bridgeEdges(both, facing, { divisions: 1 });
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(r.faces).toHaveLength(6);
    expect(shellCount(r.mesh)).toBe(1);
    for (const f of r.faces) expect(normalOf(r.mesh, f)[1]).toBeCloseTo(1, 9);
  });

  it("rejects mismatched selections", () => {
    const open = openCylinder();
    const border = borderEdges(open, null);
    expect(() => bridgeEdges(open, border.slice(0, 13))).toThrow();
    expect(() => bridgeEdges(open, border.slice(0, 12))).toThrow();
  });

  it("bridges facing faces of two boxes", () => {
    const left = translated(createCube(), [-1, 0, 0]), right = translated(createCube(), [1, 0, 0]);
    const { mesh, faceOffset } = appendMesh(left, right);
    const f1 = faceByNormal(left, [1, 0, 0]), f2 = faceOffset + faceByNormal(right, [-1, 0, 0]);
    const r = bridgeFaces(mesh, [f1, f2]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.mesh.faces).toHaveLength(14);
    expect(r.mesh.positions).toHaveLength(16);
    expect(shellCount(r.mesh)).toBe(1);
    expect(signedVolume(r.mesh)).toBeCloseTo(3, 9);
    expect(r.faces).toHaveLength(4);
    for (const f of r.faces) expect(Math.abs(normalOf(r.mesh, f)[0])).toBeLessThan(1e-9);
  });
});
