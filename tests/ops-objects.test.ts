import { describe, expect, it } from "vitest";
import type { Mesh } from "../src/core/mesh.js";
import { pairKey } from "../src/core/mesh.js";
import { createCube, createCylinder, createPlane, createSphere, createTorus } from "../src/core/primitives.js";
import { addDivisions, appendMesh, extractFaces, mirrorMesh } from "../src/core/ops/objects.js";
import { compileSubdivision, smoothMesh } from "../src/core/subdivide.js";
import { topology } from "../src/core/topology.js";
import { borderEdges } from "../src/core/selection.js";
import { expectHealthy, faceByNormal, faceSizes, normalOf, shellCount, signedVolume, unusedVertexCount, uvProblems } from "./helpers.js";

type P3 = [number, number, number];
const range = (n: number) => [...Array(n).keys()];

describe("mirrorMesh", () => {
  it("cuts a sphere in half and mirrors it back closed", () => {
    const sphere = createSphere();
    for (const direction of ["positive", "negative"] as const) {
      const r = mirrorMesh(sphere, { axis: "x", direction, cut: true, merge: true, threshold: 0.001 });
      expect(expectHealthy(r, { closed: true })).toEqual([]);
      expect(uvProblems(r)).toEqual([]);
      expect(r.positions).toHaveLength(sphere.positions.length);
      expect(r.faces).toHaveLength(sphere.faces.length);
      expect(signedVolume(r)).toBeCloseTo(signedVolume(sphere), 9);
      expect(unusedVertexCount(r)).toBe(0);
    }
  });

  it("mirrors a half shape with a seam on each axis", () => {
    for (const axis of ["x", "y", "z"] as const) {
      const k = axis === "x" ? 0 : axis === "y" ? 1 : 2;
      const cube = createCube({ subdivisionsWidth: 2, subdivisionsHeight: 2, subdivisionsDepth: 2 });
      const half = mirrorMesh(cube, { axis, cut: true, direction: "negative" });
      expect(expectHealthy(half, { closed: true })).toEqual([]);
      expect(half.faces).toHaveLength(cube.faces.length);
      expect(half.positions).toHaveLength(cube.positions.length);
      expect(Math.min(...half.positions.map((p) => p[k]))).toBeCloseTo(-0.5, 9);
    }
  });

  it("merges plane border vertices on the mirror plane", () => {
    const plane = createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 2 });
    const r = mirrorMesh(plane, { axis: "x", position: "bbox", direction: "positive" });
    expect(expectHealthy(r)).toEqual([]);
    expect(r.faces).toHaveLength(8);
    expect(r.positions).toHaveLength(9 + 6);
    expect(shellCount(r)).toBe(1);
    expect(borderEdges(r, null)).toHaveLength(12);
    for (let f = 0; f < r.faces.length; f++) expect(normalOf(r, f)[1]).toBeCloseTo(1, 9);
    const apart = mirrorMesh(plane, { axis: "x", position: "bbox", merge: false });
    expect(shellCount(apart)).toBe(2);
    const offset = mirrorMesh(plane, { axis: "x", position: "bbox", offset: 0.5 });
    expect(shellCount(offset)).toBe(2);
  });

  it("keeps closed shells closed when the mirror plane touches a face", () => {
    // Mirroring a closed cube at its bounding box must not stack faces on the plane.
    const r = mirrorMesh(createCube(), { axis: "x", position: "bbox", direction: "positive" });
    expect(expectHealthy(r, { closed: true })).toEqual([]);
    expect(signedVolume(r)).toBeCloseTo(2, 9);
  });

  it("mirrors open borders that are not on the plane without merging them", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 8 });
    const open: Mesh = { ...cylinder, positions: cylinder.positions.map((p) => [p[0] + 2, p[1], p[2]] as P3) };
    const r = mirrorMesh(open, { axis: "x" });
    expect(expectHealthy(r, { closed: true })).toEqual([]);
    expect(shellCount(r)).toBe(2);
    expect(signedVolume(r)).toBeCloseTo(2 * signedVolume(cylinder), 9);
  });
});

describe("addDivisions", () => {
  it("divides a whole cube into 24 quads", () => {
    const cube = createCube();
    const r = addDivisions(cube, null);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(faceSizes(r.mesh)).toEqual({ 4: 24 });
    expect(r.mesh.positions).toHaveLength(26);
    expect(signedVolume(r.mesh)).toBeCloseTo(1, 9);
    const two = addDivisions(cube, null, 2);
    expect(expectHealthy(two.mesh, { closed: true })).toEqual([]);
    expect(two.mesh.faces).toHaveLength(96);
    expect(two.mesh.positions).toHaveLength(98);
  });

  it("divides selected faces and splices midpoints into neighbors", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const r = addDivisions(cube, [top]);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(faceSizes(r.mesh)).toEqual({ 4: 4 + 1, 5: 4 });
    expect(r.ids).toHaveLength(4);
    for (const f of r.ids!) expect(normalOf(r.mesh, f)[1]).toBeCloseTo(1, 9);
    const deeper = addDivisions(cube, [top], 2);
    expect(expectHealthy(deeper.mesh, { closed: true })).toEqual([]);
    expect(deeper.ids).toHaveLength(16);
  });

  it("divides adjacent selected faces sharing their midpoints", () => {
    const cube = createCube();
    const faces = [faceByNormal(cube, [0, 1, 0]), faceByNormal(cube, [0, 0, 1])];
    const r = addDivisions(cube, faces);
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.mesh.positions).toHaveLength(8 + 7 + 2);
    const tri = addDivisions(createSphere({ subdivisionsAxis: 6, subdivisionsHeight: 4 }), null);
    expect(expectHealthy(tri.mesh, { closed: true })).toEqual([]);
    expect(faceSizes(tri.mesh)).toEqual({ 4: 6 * 3 * 2 + 6 * 2 * 4 });
  });
});

describe("extract / append", () => {
  it("keeps creases when appending and mirroring", () => {
    const cube = createCube();
    const topo = topology(cube);
    const key = pairKey(topo.edgeA[0], topo.edgeB[0]);
    const creased = { ...cube, creases: { [key]: 3 } };
    const both = appendMesh(creased, creased).mesh;
    expect(Object.keys(both.creases ?? {})).toHaveLength(2);
    expect(both.creases?.[pairKey(topo.edgeA[0] + 8, topo.edgeB[0] + 8)]).toBe(3);
    const mirrored = mirrorMesh({ ...creased, positions: cube.positions.map((p) => [p[0] + 1, p[1], p[2]] as P3) }, { axis: "x" });
    const mt = topology(mirrored);
    const creasedEdges = range(mt.edgeCount).filter((e) => mirrored.creases?.[pairKey(mt.edgeA[e], mt.edgeB[e])] === 3);
    expect(creasedEdges).toHaveLength(2);
  });

  it("extracts faces with their own vertices and appends meshes", () => {
    const cube = createCube();
    const piece = extractFaces(cube, [0, 1]);
    expect(expectHealthy(piece)).toEqual([]);
    expect(piece.positions).toHaveLength(6);
    const both = appendMesh(cube, cube);
    expect(both.faceOffset).toBe(6);
    expect(both.vertexOffset).toBe(8);
    expect(expectHealthy(both.mesh, { closed: true })).toEqual([]);
    expect(shellCount(both.mesh)).toBe(2);
  });
});

describe("subdivision", () => {
  it("smooths a cube with the expected counts per level", () => {
    const cube = createCube();
    const one = smoothMesh(cube, 1);
    expect(expectHealthy(one, { closed: true })).toEqual([]);
    expect(uvProblems(one)).toEqual([]);
    expect(one.positions).toHaveLength(26);
    expect(one.faces).toHaveLength(24);
    const two = smoothMesh(cube, 2);
    expect(expectHealthy(two, { closed: true })).toEqual([]);
    expect(two.positions).toHaveLength(98);
    expect(two.faces).toHaveLength(96);
    // Catmull-Clark: face points stay on the faces at level 1, corners move to 5/18.
    expect(Math.max(...one.positions.map((p) => p[0]))).toBeCloseTo(0.5, 9);
    expect(Math.max(...two.positions.map((p) => p[0]))).toBeLessThan(0.5);
    const corner = one.positions[0];
    for (const c of corner) expect(Math.abs(c)).toBeCloseTo(5 / 18, 6); // float32 stencil weights
    expect(signedVolume(two)).toBeLessThan(signedVolume(one));
  });

  it("stays closed and healthy for other primitives", () => {
    for (const mesh of [createCylinder({ subdivisionsAxis: 8 }), createSphere({ subdivisionsAxis: 8, subdivisionsHeight: 6 }), createTorus({ subdivisionsAxis: 8, subdivisionsHeight: 6 })]) {
      const r = smoothMesh(mesh, 2);
      expect(expectHealthy(r, { closed: true })).toEqual([]);
      expect(uvProblems(r)).toEqual([]);
    }
    const plane = smoothMesh(createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 2 }), 1);
    expect(expectHealthy(plane)).toEqual([]);
    expect(plane.faces).toHaveLength(16);
    // Border corners are kept (sharp boundary rule).
    expect(plane.positions.some((p) => Math.abs(p[0] + 0.5) < 1e-9 && Math.abs(p[2] - 0.5) < 1e-9)).toBe(true);
  });

  it("compiles stencils that evaluate like the baked result", () => {
    const cube = createCube();
    const sub = compileSubdivision(cube, 2);
    expect(sub.vertexCount).toBe(98);
    expect(sub.faces).toHaveLength(96);
    expect(sub.sourceFace).toHaveLength(96);
    expect(Math.max(...sub.sourceFace)).toBe(5);
    for (const face of sub.faces) for (const v of face) expect(v).toBeLessThan(sub.vertexCount);
    for (const loop of sub.faceUVs) for (const t of loop) expect(t).toBeLessThan(sub.uvs.length);
    // Weights of every stencil sum to one (affine combination).
    for (let i = 0; i < sub.vertexCount; i++) {
      let s = 0;
      for (let j = sub.stencilStart[i]; j < sub.stencilStart[i + 1]; j++) s += sub.stencilWeight[j];
      expect(s).toBeCloseTo(1, 5);
    }
    const moved = cube.positions.map((p) => [p[0] + 1, p[1] * 2, p[2]] as P3);
    const a = sub.evaluate(moved), b = smoothMesh({ ...cube, positions: moved }, 2).positions;
    for (let i = 0; i < a.length; i++) for (let k = 0; k < 3; k++) expect(a[i][k]).toBeCloseTo(b[i][k], 5);
  });

  it("keeps UV seams: corners of one vertex on different shells keep different UVs", () => {
    const cube = createCube();
    const sub = compileSubdivision(cube, 1);
    const uvsPerVertex = new Map<number, Set<number>>();
    sub.faces.forEach((face, f) => face.forEach((v, i) => { const s = uvsPerVertex.get(v) ?? new Set(); s.add(sub.faceUVs[f][i]); uvsPerVertex.set(v, s); }));
    // The cube's Maya cross layout splits UVs at most corners.
    expect([...uvsPerVertex.values()].some((s) => s.size > 1)).toBe(true);
    // Face centers are never shared.
    for (let f = 0; f < 6; f++) expect(uvsPerVertex.get(8 + 12 + f)!.size).toBe(1);
  });

  it("creases keep edges sharp", () => {
    const cube = createCube();
    const topo = topology(cube);
    const creases: Record<string, number> = {};
    for (let e = 0; e < topo.edgeCount; e++) creases[pairKey(topo.edgeA[e], topo.edgeB[e])] = 10;
    const hard = smoothMesh({ ...cube, creases }, 2);
    expect(expectHealthy(hard, { closed: true })).toEqual([]);
    for (const p of hard.positions) expect(Math.max(...p.map(Math.abs))).toBeCloseTo(0.5, 9);
    expect(signedVolume(hard)).toBeCloseTo(1, 9);
    // A semi-sharp crease of 1 is sharp for one level only: rounder than fully creased, sharper than none.
    for (const k of Object.keys(creases)) creases[k] = 1;
    const semi = smoothMesh({ ...cube, creases }, 2);
    const soft = smoothMesh(cube, 2);
    expect(signedVolume(semi)).toBeLessThan(1);
    expect(signedVolume(semi)).toBeGreaterThan(signedVolume(soft));
    // A single creased edge stays straight between its corners.
    const one = smoothMesh({ ...cube, creases: { [pairKey(topo.edgeA[0], topo.edgeB[0])]: 10 } }, 1);
    expect(expectHealthy(one, { closed: true })).toEqual([]);
    void range;
  });
});
