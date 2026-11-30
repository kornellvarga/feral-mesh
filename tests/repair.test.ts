import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { cleanupMesh, deleteFaces } from "../src/core/ops/edit.js";
import { createCube } from "../src/core/primitives.js";
import { inspectMesh } from "../src/repair/inspect.js";
import { findJunk } from "../src/repair/junk.js";
import { repairMesh } from "../src/repair/pipeline.js";
import { fromBufferGeometry } from "../src/three/index.js";
import { expectHealthy, signedVolume } from "./helpers.js";

/** Triangle positions of a geometry, three corners per triangle. */
const triangles = (geometry: THREE.BufferGeometry) => {
  const soup = geometry.index ? geometry.toNonIndexed() : geometry;
  return Array.from(soup.getAttribute("position").array as Float32Array);
};

const sphere = () => new THREE.SphereGeometry(1, 32, 24);
const smallBall = () => new THREE.SphereGeometry(0.3, 12, 8).translate(2.5, 0, 0);

/**
 * What a generator hands over: a triangle soup with a small hole, flipped and doubled triangles, a stray triangle
 * floating off the body, and a separate real part (a second ball) that must survive.
 */
function generatedMesh() {
  const body = triangles(sphere());
  const tri = 9;
  const equator = 12 * 32 * 2 * tri; // a triangle near the middle band
  body.splice(equator, 2 * tri); // a hole: one quad's two triangles gone
  for (let t = 10; t < 40; t += 3) {
    // flip some triangles: swap their second and third corners
    const o = t * tri;
    for (let k = 0; k < 3; k++) [body[o + 3 + k], body[o + 6 + k]] = [body[o + 6 + k], body[o + 3 + k]];
  }
  body.push(...body.slice(100 * tri, 101 * tri)); // a duplicated triangle
  body.push(4, 4, 4, 4.1, 4, 4, 4, 4.1, 4); // a stray triangle
  body.push(...triangles(smallBall()));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(body, 3));
  return fromBufferGeometry(geometry);
}

describe("inspectMesh", () => {
  it("reports a closed cube", () => {
    const report = inspectMesh(createCube());
    expect(report).toMatchObject({ vertices: 8, faces: 6, quads: 6, triangles: 0, shells: 1, holes: 0, closed: true, nonManifoldEdges: 0 });
  });

  it("reports the hole a deleted face leaves", () => {
    const report = inspectMesh(deleteFaces(createCube(), [0]).mesh);
    expect(report).toMatchObject({ faces: 5, holes: 1, holeSizes: [4], borderEdges: 4, closed: false });
  });
});

describe("findJunk", () => {
  // Doubled faces make crowded edges, so findJunk would offer them as hanging pieces; clean first, as repairMesh does.
  const cleaned = () => cleanupMesh(generatedMesh()).mesh;

  it("offers a doubled triangle as a hanging piece", () => {
    expect(findJunk(generatedMesh()).some((j) => j.kind === "hanging")).toBe(true);
  });

  it("finds the stray triangle and leaves the real second part alone", () => {
    const junk = findJunk(cleaned());
    expect(junk).toHaveLength(1);
    expect(junk[0]).toMatchObject({ kind: "loose" });
    expect(junk[0].faces).toHaveLength(1);
  });

  it("drops minor pieces too when looseShare is raised", () => {
    const junk = findJunk(cleaned(), { looseShare: 0.5 });
    expect(junk.map((j) => j.kind)).toEqual(["loose", "loose"]);
  });
});

describe("repairMesh", () => {
  it("turns the generated soup into closed, consistently wound pieces", () => {
    const input = generatedMesh();
    const before = JSON.stringify(input);
    const { mesh, report } = repairMesh(input);
    expect(JSON.stringify(input)).toBe(before); // the input is untouched
    expect(report.before.closed).toBe(false);
    expect(report.junk).toMatchObject({ pieces: 1, faces: 1, byKind: { loose: 1 } });
    expect(report.holes.mended).toBe(1);
    expect(report.cleanedFaces).toBeGreaterThanOrEqual(1);
    expect(report.flippedFaces).toBeGreaterThan(0);
    expect(report.after).toMatchObject({ closed: true, holes: 0, shells: 2, degenerateFaces: 0, duplicateFaces: 0, unusedVertices: 0 });
    expect(expectHealthy(mesh, { closed: true })).toEqual([]);
    // The volume of the two faceted balls, give or take the patch that replaced the missing quad.
    const intact = signedVolume(fromBufferGeometry(sphere())) + signedVolume(fromBufferGeometry(smallBall()));
    expect(signedVolume(mesh)).toBeCloseTo(intact, 2);
  });

  it("does only the steps asked for", () => {
    const { report } = repairMesh(generatedMesh(), { junk: false, maxHoleEdges: false, normals: false });
    expect(report.junk.pieces).toBe(0);
    expect(report.holes.mended).toBe(0);
    expect(report.flippedFaces).toBe(0);
    expect(report.after.shells).toBe(3);
    // The real hole, and the open rim of the stray triangle that stayed.
    expect(report.after.holes).toBe(2);
  });

  it("pairs triangles into quads when asked", () => {
    const { mesh, report } = repairMesh(generatedMesh(), { quadrangulate: 30 });
    expect(report.quadrangulated.after).toBeLessThan(report.quadrangulated.before);
    expect(mesh.faces.some((f) => f.length === 4)).toBe(true);
    expect(expectHealthy(mesh, { closed: true })).toEqual([]);
  });

  it("leaves a clean closed mesh as it was (vertices may be renumbered)", () => {
    const cube = createCube();
    const { mesh, report } = repairMesh(cube);
    const corners = (m: typeof cube) => m.faces.map((face) => face.map((v) => m.positions[v]));
    expect(corners(mesh)).toEqual(corners(cube));
    expect(report).toMatchObject({ welded: 0, cleanedFaces: 0, flippedFaces: 0, junk: { pieces: 0 }, holes: { mended: 0 } });
  });
});
