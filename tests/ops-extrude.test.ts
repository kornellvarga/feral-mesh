import { describe, expect, it } from "vitest";
import { createCube, createCylinder, createPlane, createSphere } from "../src/core/primitives.js";
import { extrudeEdges, extrudeFaces, extrudeVertices } from "../src/core/ops/extrude.js";
import { wedgeAxis } from "../src/core/ops/cut.js";
import { deleteFaces } from "../src/core/ops/edit.js";
import { borderEdges } from "../src/core/selection.js";
import { topology } from "../src/core/topology.js";
import { centerOf, centroidOf, distance, expectHealthy, faceByNormal, normalOf, planeDeviation, signedVolume, uvProblems } from "./helpers.js";

type P3 = [number, number, number];
const add = (a: P3, b: P3): P3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: P3, s: number): P3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

describe("extrudeFaces", () => {
  it("extrudes a single cube face with thickness", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const r = extrudeFaces(cube, [top], { thickness: 0.5 });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.mesh.faces).toHaveLength(10);
    expect(r.mesh.positions).toHaveLength(12);
    expect(signedVolume(r.mesh)).toBeCloseTo(1.5, 6);
    expect(r.faces).toEqual([top]);
    expect(centerOf(r.mesh, top)[1]).toBeCloseTo(1, 6);
    expect(normalOf(r.mesh, top)[1]).toBeCloseTo(1, 6);
    expect(r.frames).toHaveLength(1);
    expect(r.frames[0].normal[1]).toBeCloseTo(1, 6);
  });

  it("keeps adjacent faces together or apart", () => {
    const cube = createCube({ subdivisionsWidth: 2 });
    const tops = cube.faces.map((_, f) => f).filter((f) => normalOf(cube, f)[1] > 0.99);
    expect(tops).toHaveLength(2);
    const together = extrudeFaces(cube, tops, { thickness: 0.3, keepFacesTogether: true });
    expect(expectHealthy(together.mesh, { closed: true })).toEqual([]);
    expect(together.mesh.faces.length - cube.faces.length).toBe(6);
    expect(together.mesh.positions.length - cube.positions.length).toBe(6);
    expect(signedVolume(together.mesh)).toBeCloseTo(1.3, 6);
    const apart = extrudeFaces(cube, tops, { thickness: 0.3, keepFacesTogether: false });
    expect(expectHealthy(apart.mesh, { closed: true })).toEqual([]);
    expect(apart.mesh.faces.length - cube.faces.length).toBe(8);
    expect(apart.mesh.positions.length - cube.positions.length).toBe(8);
    expect(apart.frames).toHaveLength(2);
    expect(signedVolume(apart.mesh)).toBeCloseTo(1.3, 6);
  });

  it("splits the walls into divisions", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const r = extrudeFaces(cube, [top], { thickness: 1, divisions: 4 });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.mesh.faces).toHaveLength(6 + 16);
    expect(r.mesh.positions).toHaveLength(8 + 16);
    const heights = [...new Set(r.mesh.positions.map((p) => p[1].toFixed(4)))].map(Number).sort((a, b) => a - b);
    expect(heights).toEqual([-0.5, 0.5, 0.75, 1, 1.25, 1.5]);
  });

  it("tapers and twists the ring progressively over the divisions", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const r = extrudeFaces(cube, [top], { thickness: 1, divisions: 4, taper: 0.5, twist: 90 });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    // Cap: half size, turned a quarter, still centered and level.
    const cap = r.mesh.faces[top].map((v) => r.mesh.positions[v]);
    for (const p of cap) {
      expect(p[1]).toBeCloseTo(1.5, 6);
      expect(Math.abs(p[0])).toBeCloseTo(0.25, 6);
      expect(Math.abs(p[2])).toBeCloseTo(0.25, 6);
    }
    expect(centerOf(r.mesh, top)).toEqual([expect.closeTo(0, 6), expect.closeTo(1.5, 6), expect.closeTo(0, 6)]);
    const turned = (p: P3) => Math.atan2(p[2], p[0]);
    const before = cube.faces[top].map((v) => turned(cube.positions[v] as P3));
    const after = r.mesh.faces[top].map((v) => turned(r.mesh.positions[v] as P3));
    const delta = ((after[0] - before[0]) * 180 / Math.PI + 360) % 360;
    expect(Math.min(delta, 360 - delta)).toBeCloseTo(90, 4);
    // Halfway ring: 3/4 size and 45 degrees.
    const mid = r.mesh.positions.filter((p) => Math.abs(p[1] - 1) < 1e-6);
    expect(mid).toHaveLength(4);
    for (const p of mid) expect(Math.hypot(p[0], p[2])).toBeCloseTo(0.75 * Math.SQRT1_2, 6);
    for (const p of mid) expect(Math.min(Math.abs(p[0]), Math.abs(p[2]))).toBeCloseTo(0, 6);
  });

  it("insets with offset inside the face and in its plane", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const r = extrudeFaces(cube, [top], { offset: 0.1 });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(signedVolume(r.mesh)).toBeCloseTo(1, 6);
    const cap = r.mesh.faces[top].map((v) => r.mesh.positions[v]);
    for (const p of cap) {
      expect(p[1]).toBeCloseTo(0.5, 9);
      expect(Math.abs(p[0])).toBeCloseTo(0.4, 6);
      expect(Math.abs(p[2])).toBeCloseTo(0.4, 6);
    }
  });

  it("insets an n-gon cap and a multi-face region inside their outline", () => {
    const cylinder = createCylinder();
    const cap = faceByNormal(cylinder, [0, 1, 0]);
    const r = extrudeFaces(cylinder, [cap], { offset: 0.2 });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    const pts = r.mesh.faces[cap].map((v) => r.mesh.positions[v]);
    expect(planeDeviation(pts, [0, 1, 0], [0, 1, 0])).toBeLessThan(1e-9);
    // Apothem of the 20-gon shrinks by the offset; the corners stay on a circle.
    const expected = (Math.cos(Math.PI / 20) - 0.2) / Math.cos(Math.PI / 20);
    for (const p of pts) expect(Math.hypot(p[0], p[2])).toBeCloseTo(expected, 6);

    const grid = createCube({ subdivisionsWidth: 3, subdivisionsDepth: 3 });
    const tops = grid.faces.map((_, f) => f).filter((f) => normalOf(grid, f)[1] > 0.99);
    const inset = extrudeFaces(grid, tops, { offset: 0.05 });
    expect(expectHealthy(inset.mesh, { closed: true })).toEqual([]);
    for (const f of tops) for (const v of inset.mesh.faces[f]) {
      const p = inset.mesh.positions[v];
      expect(p[1]).toBeCloseTo(0.5, 9);
      expect(Math.abs(p[0])).toBeLessThanOrEqual(0.45 + 1e-9);
      expect(Math.abs(p[2])).toBeLessThanOrEqual(0.45 + 1e-9);
    }
  });

  it("applies local translate, scale and pivot in the face frame", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const moved = extrudeFaces(cube, [top], { translate: [0, 0, 0.5] });
    expect(expectHealthy(moved.mesh, { closed: true })).toEqual([]);
    expect(signedVolume(moved.mesh)).toBeCloseTo(1.5, 6);

    const scaled = extrudeFaces(cube, [top], { translate: [0, 0, 1], scale: [0.5, 0.5, 1] });
    expect(expectHealthy(scaled.mesh, { closed: true })).toEqual([]);
    for (const v of scaled.mesh.faces[top]) {
      const p = scaled.mesh.positions[v];
      expect(p[1]).toBeCloseTo(1.5, 6);
      expect(Math.abs(p[0])).toBeCloseTo(0.25, 6);
      expect(Math.abs(p[2])).toBeCloseTo(0.25, 6);
    }
    // Scaling about an offset pivot moves the cap center toward the pivot.
    const pivoted = extrudeFaces(cube, [top], { translate: [0, 0, 1], scale: [0.5, 0.5, 1], pivot: [0.25, 0, 0] });
    expect(expectHealthy(pivoted.mesh, { closed: true })).toEqual([]);
    const { center, tangent } = pivoted.frames[0];
    const expected = add(add(center, [0, 1, 0]), mul(tangent as P3, 0.125));
    expect(distance(centerOf(pivoted.mesh, top), expected)).toBeLessThan(1e-9);
  });

  it("rotates in the extruded face frame (frame follows thickness)", () => {
    const cylinder = createCylinder();
    const cap = faceByNormal(cylinder, [0, 1, 0]);
    const spun = extrudeFaces(cylinder, [cap], { thickness: 0.5, rotate: [0, 0, 45] });
    expect(expectHealthy(spun.mesh, { closed: true })).toEqual([]);
    const { center, normal } = spun.frames[0];
    expect(distance(centerOf(spun.mesh, cap), add(center, mul(normal as P3, 0.5)))).toBeLessThan(1e-9);
    // Tilting about the local X axis keeps the center too: the frame origin sits on the extruded face.
    const tilted = extrudeFaces(cylinder, [cap], { thickness: 0.5, rotate: [30, 0, 0] });
    expect(expectHealthy(tilted.mesh, { closed: true })).toEqual([]);
    expect(distance(centerOf(tilted.mesh, cap), add(center, mul(normal as P3, 0.5)))).toBeLessThan(1e-9);
    expect(dot(normalOf(tilted.mesh, cap), normal as P3)).toBeCloseTo(Math.cos(Math.PI / 6), 6);

    const bent = extrudeFaces(cylinder, [cap], { pivot: [1, 0, 0], rotate: [0, 90, 0], thickness: 0.5, divisions: 8 });
    expect(expectHealthy(bent.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(bent.mesh)).toEqual([]);
  });

  it("bends an elbow along a smooth arc around an offset pivot", () => {
    const cylinder = createCylinder();
    const cap = faceByNormal(cylinder, [0, 1, 0]);
    const n0 = cylinder.positions.length;
    const r = extrudeFaces(cylinder, [cap], { divisions: 8, pivot: [2, 0, 0], rotate: [0, 90, 0] });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    const { center, normal, tangent } = r.frames[0];
    const pivot = add(center as P3, mul(tangent as P3, 2));
    const ring = cylinder.faces[cap].length;
    for (let k = 1; k <= 8; k++) {
      const pts = r.mesh.positions.slice(n0 + (k - 1) * ring, n0 + k * ring) as P3[];
      const c = centroidOf(pts);
      expect(distance(c, pivot)).toBeCloseTo(2, 6);
      // Each ring is a rigid copy: same radius around its own center.
      for (const p of pts) expect(distance(p, c)).toBeCloseTo(1, 6);
    }
    // The end cap faces along the original tangent, 2 units up and 2 to the side.
    expect(dot(normalOf(r.mesh, cap), tangent as P3)).toBeCloseTo(1, 6);
    expect(distance(centerOf(r.mesh, cap), add(pivot, mul(normal as P3, 2)))).toBeLessThan(1e-6);
    // Swept quarter torus: volume of the cylinder plus the bend (polygonal, so a bit less than the ideal).
    const ideal = Math.PI * 2 + (Math.PI / 2) * 2 * Math.PI;
    expect(signedVolume(r.mesh)).toBeGreaterThan(ideal * 0.95);
    expect(signedVolume(r.mesh)).toBeLessThan(ideal);
  });

  it("interpolates large rotations through every division (twist and 270 degree bends)", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 8 });
    const cap = faceByNormal(cylinder, [0, 1, 0]);
    const n0 = cylinder.positions.length;
    // 720 degrees of twist over 8 divisions: every ring turns by 90 degrees.
    const twisted = extrudeFaces(cylinder, [cap], { thickness: 2, rotate: [0, 0, 720], divisions: 8 });
    expect(expectHealthy(twisted.mesh, { closed: true })).toEqual([]);
    const first = cylinder.faces[cap].map((v) => cylinder.positions[v]);
    for (let k = 1; k <= 8; k++) {
      const ring = twisted.mesh.positions.slice(n0 + (k - 1) * 8, n0 + k * 8);
      const angle = Math.atan2(-ring[0][2], ring[0][0]) - Math.atan2(-first[0][2], first[0][0]);
      const turns = ((angle / (Math.PI / 2)) % 4 + 4) % 4;
      expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-6);
      expect(Math.round(turns) % 4).toBe(k % 4);
      expect(ring[0][1]).toBeCloseTo(1 + k * 0.25, 9);
    }
    // A 270 degree bend keeps going the long way round.
    const bent = extrudeFaces(cylinder, [cap], { pivot: [3, 0, 0], rotate: [0, 270, 0], divisions: 9 });
    expect(expectHealthy(bent.mesh, { closed: true })).toEqual([]);
    const { center, normal, tangent } = bent.frames[0];
    const pivot = add(center as P3, mul(tangent as P3, 3));
    const lastRing = centroidOf(bent.mesh.positions.slice(n0 + 8 * 8, n0 + 9 * 8) as P3[]);
    // After 270 degrees the cap sits below the pivot height on the far side: pivot - 3 * normal.
    expect(distance(lastRing, add(pivot, mul(normal as P3, -3)))).toBeLessThan(1e-6);
  });

  it("extrudes every face of a closed mesh", () => {
    const cube = createCube();
    const all = cube.faces.map((_, f) => f);
    const together = extrudeFaces(cube, all, { thickness: 0.25 });
    expect(expectHealthy(together.mesh, { closed: true })).toEqual([]);
    // No border: the shell is offset outward, corners stay square.
    expect(signedVolume(together.mesh)).toBeCloseTo(1.5 ** 3, 6);
    const apart = extrudeFaces(cube, all, { thickness: 0.25, keepFacesTogether: false });
    expect(expectHealthy(apart.mesh, { closed: true })).toEqual([]);
    expect(apart.mesh.faces).toHaveLength(6 + 24);
    const sphere = createSphere({ subdivisionsAxis: 8, subdivisionsHeight: 6 });
    const puffed = extrudeFaces(sphere, sphere.faces.map((_, f) => f), { thickness: 0.1, keepFacesTogether: false, divisions: 2 });
    expect(expectHealthy(puffed.mesh, { closed: true })).toEqual([]);
  });

  it("wedges around a hinge edge, dropping degenerate walls", () => {
    const cube = createCube();
    const top = faceByNormal(cube, [0, 1, 0]);
    const edge = borderEdges(cube, [top])[0];
    const { origin, axis } = wedgeAxis(cube, [top], edge);
    const r = extrudeFaces(cube, [top], { divisions: 4, hinge: { origin, axis, angle: 90 } });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.mesh.positions).toHaveLength(8 + 8);
    expect(r.mesh.faces).toHaveLength(6 + 12);
    expect(r.mesh.faces.filter((f) => f.length === 3)).toHaveLength(8);
    // Quarter cylinder (radius 1, depth 1) as a 4-segment polygon.
    expect(signedVolume(r.mesh)).toBeCloseTo(1 + 2 * Math.sin(Math.PI / 8), 6);
    // The cap ends perpendicular to where it started.
    expect(Math.abs(normalOf(r.mesh, top)[1])).toBeLessThan(1e-9);
  });

  it("wedges a multi-face region", () => {
    const cube = createCube({ subdivisionsWidth: 2, subdivisionsDepth: 2 });
    const tops = cube.faces.map((_, f) => f).filter((f) => normalOf(cube, f)[1] > 0.99);
    const edges = borderEdges(cube, tops);
    const { origin, axis } = wedgeAxis(cube, tops, edges[0]);
    const r = extrudeFaces(cube, tops, { divisions: 3, hinge: { origin, axis, angle: 60 } });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
  });

  it("rejects an empty selection", () => {
    expect(() => extrudeFaces(createCube(), [])).toThrow();
    expect(() => extrudeFaces(createCube(), [99])).toThrow();
  });
});

describe("extrudeEdges", () => {
  it("extends plane border edges outward in the plane", () => {
    const plane = createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 2 });
    const border = borderEdges(plane, null);
    expect(border).toHaveLength(8);
    const r = extrudeEdges(plane, border, { thickness: 0.25 });
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.mesh.faces).toHaveLength(4 + 8);
    expect(r.mesh.positions).toHaveLength(9 + 8);
    expect(r.edges).toHaveLength(8);
    for (const p of r.mesh.positions.slice(9)) {
      expect(p[1]).toBeCloseTo(0, 9);
      expect(Math.max(Math.abs(p[0]), Math.abs(p[2]))).toBeGreaterThan(0.5 + 1e-6);
    }
    // New faces face the same way as the plane.
    for (let f = 4; f < r.mesh.faces.length; f++) expect(normalOf(r.mesh, f)[1]).toBeCloseTo(1, 6);
    expect(r.frames).toHaveLength(1);
  });

  it("extrudes separate edges separately when not kept together", () => {
    const plane = createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 1 });
    const border = borderEdges(plane, null);
    const r = extrudeEdges(plane, border, { thickness: 0.1, keepFacesTogether: false, divisions: 2 });
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(r.mesh.faces).toHaveLength(2 + border.length * 2);
    expect(r.frames).toHaveLength(border.length);
  });

  it("frame origin follows the thickness for edge extrusion", () => {
    const plane = createPlane({ subdivisionsWidth: 1, subdivisionsHeight: 1 });
    const topo = topology(plane);
    const e = borderEdges(plane, null)[0];
    const r = extrudeEdges(plane, [e], { thickness: 0.5, rotate: [0, 0, 90] });
    expect(expectHealthy(r.mesh)).toEqual([]);
    const { center, normal } = r.frames[0];
    const tip = r.edges![0];
    const rt = topology(r.mesh);
    const mid = centroidOf([r.mesh.positions[rt.edgeA[tip]], r.mesh.positions[rt.edgeB[tip]]] as P3[]);
    expect(distance(mid, add(center, mul(normal as P3, 0.5)))).toBeLessThan(1e-9);
    // Rotated 90 degrees about the extrusion direction: the new edge is perpendicular to the original.
    const d0 = [0, 1, 2].map((k) => plane.positions[topo.edgeB[e]][k] - plane.positions[topo.edgeA[e]][k]) as P3;
    const d1 = [0, 1, 2].map((k) => r.mesh.positions[rt.edgeB[tip]][k] - r.mesh.positions[rt.edgeA[tip]][k]) as P3;
    expect(Math.abs(dot(d0, d1))).toBeLessThan(1e-9);
    void cross;
  });

  it("extends the open rim of a cylinder along its wall", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 12 });
    const top = faceByNormal(cylinder, [0, 1, 0]);
    const open = deleteFaces(cylinder, [top]).mesh;
    const rim = borderEdges(open, null);
    const r = extrudeEdges(open, rim, { thickness: 0.5 });
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(r.mesh.faces.length - open.faces.length).toBe(12);
    expect(r.edges).toHaveLength(12);
    // Border edges grow in the plane of their face: the wall gets taller, the radius stays.
    const rt = topology(r.mesh);
    for (const e of r.edges!) for (const v of [rt.edgeA[e], rt.edgeB[e]]) {
      expect(r.mesh.positions[v][1]).toBeCloseTo(1.5, 9);
      expect(Math.hypot(r.mesh.positions[v][0], r.mesh.positions[v][2])).toBeCloseTo(1, 9);
    }
    // Local translate along the frame normal (up) behaves like thickness.
    const moved = extrudeEdges(open, rim, { translate: [0, 0, 0.5] });
    expect(expectHealthy(moved.mesh)).toEqual([]);
    expect(borderEdges(r.mesh, null)).toHaveLength(12);
  });

  it("does not crash on an interior edge", () => {
    const plane = createPlane({ subdivisionsWidth: 2, subdivisionsHeight: 2 });
    const topo = topology(plane);
    const interior = [...Array(topo.edgeCount).keys()].find((e) => topo.edgeFaces[e].length === 2)!;
    const r = extrudeEdges(plane, [interior], { thickness: 0.2 });
    expect(r.mesh.faces).toHaveLength(5);
    expect(expectHealthy(r.mesh).filter((p) => !p.startsWith("Directed edge"))).toEqual([]);
  });
});

describe("extrudeVertices", () => {
  it("raises a spike from a cube corner", () => {
    const cube = createCube();
    const r = extrudeVertices(cube, [0], { width: 0.1, length: 0.2 });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.mesh.positions).toHaveLength(8 - 1 + 3 + 1);
    expect(r.mesh.faces).toHaveLength(9);
    expect(r.vertices).toHaveLength(1);
    expect(signedVolume(r.mesh)).toBeGreaterThan(1);
  });

  it("handles adjacent vertices", () => {
    const cube = createCube();
    const topo = topology(cube);
    const r = extrudeVertices(cube, [topo.edgeA[0], topo.edgeB[0]], { width: 0.1, length: 0.1 });
    expect(expectHealthy(r.mesh, { closed: true })).toEqual([]);
    expect(r.vertices).toHaveLength(2);
    expect(r.mesh.faces).toHaveLength(6 + 6);
  });

  it("works on an open plane and a grid of neighbors", () => {
    const plane = createPlane({ subdivisionsWidth: 3, subdivisionsHeight: 3 });
    const all = plane.positions.map((_, i) => i);
    const r = extrudeVertices(plane, all, { width: 0.05, length: 0.1 });
    expect(expectHealthy(r.mesh)).toEqual([]);
    expect(uvProblems(r.mesh)).toEqual([]);
    expect(r.vertices).toHaveLength(16);
  });
});
