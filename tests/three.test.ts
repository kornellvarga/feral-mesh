import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createCube } from "../src/core/primitives.js";
import { inspectMesh } from "../src/repair/inspect.js";
import { fromBufferGeometry, fromObject3D, toBufferGeometry } from "../src/three/index.js";
import { expectHealthy, signedVolume } from "./helpers.js";

describe("three.js bridge", () => {
  it("welds a non-indexed sphere (seam and pole duplicates) into one closed surface", () => {
    const soup = new THREE.SphereGeometry(1, 24, 16).toNonIndexed();
    const mesh = fromBufferGeometry(soup);
    const report = inspectMesh(mesh);
    expect(report.vertices).toBe(24 * 15 + 2);
    expect(report.closed).toBe(true);
    expect(report.shells).toBe(1);
    expect(expectHealthy(mesh, { closed: true })).toEqual([]);
    // A faceted sphere holds a little less than the round one.
    const ratio = signedVolume(mesh) / ((4 / 3) * Math.PI);
    expect(ratio).toBeGreaterThan(0.97);
    expect(ratio).toBeLessThan(1);
  });

  it("round-trips a cube: triangles out, welded triangles back in", () => {
    const cube = createCube();
    const geometry = toBufferGeometry(cube);
    expect(geometry.getAttribute("position").count).toBe(36);
    expect(geometry.getAttribute("normal").count).toBe(36);
    expect(geometry.getAttribute("uv").count).toBe(36);
    expect(geometry.groups).toHaveLength(1);
    expect(geometry.userData.materials).toEqual(["lambert1"]);
    const back = fromBufferGeometry(geometry);
    expect(back.positions).toHaveLength(8);
    expect(back.faces).toHaveLength(12);
    expect(signedVolume(back)).toBeCloseTo(1, 6);
  });

  it("splits normals at hard edges and groups faces by material", () => {
    const cube = createCube();
    const twoMaterials = { ...cube, faceMaterials: cube.faceMaterials.map((_, f) => (f < 3 ? "red" : "blue")) };
    const geometry = toBufferGeometry(twoMaterials);
    expect(geometry.userData.materials).toEqual(expect.arrayContaining(["red", "blue"]));
    expect(geometry.groups.map((g) => g.count).reduce((a, b) => a + b, 0)).toBe(36);
    // A cube's 90-degree edges are hard (smoothAngle 30): every corner normal is a face normal.
    const normal = geometry.getAttribute("normal");
    for (let i = 0; i < normal.count; i++) {
      const axes = [normal.getX(i), normal.getY(i), normal.getZ(i)].map((x) => Math.abs(x));
      expect(Math.max(...axes)).toBeCloseTo(1, 6);
    }
  });

  it("restores outward winding under a mirroring matrix", () => {
    const geometry = toBufferGeometry(createCube());
    const mirrored = fromBufferGeometry(geometry, { matrix: new THREE.Matrix4().makeScale(-1, 1, 1) });
    expect(signedVolume(mirrored)).toBeCloseTo(1, 6);
  });

  it("collects every mesh under an Object3D with world transforms, units and material names", () => {
    const root = new THREE.Group();
    const left = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ name: "paint" }));
    const right = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    left.position.x = -2;
    right.position.x = 2;
    root.add(left, right);
    const mesh = fromObject3D(root, { unit: 100 });
    const report = inspectMesh(mesh);
    expect(report.shells).toBe(2);
    expect(report.bounds.size[0]).toBeCloseTo(500, 6);
    // A box geometry has six groups; with a single material three.js draws all of them with it.
    expect(new Set(mesh.faceMaterials)).toEqual(new Set(["paint", "material_1"]));
    expect(mesh.faceMaterials.filter((m) => m === "paint")).toHaveLength(12);
    expect(signedVolume(mesh)).toBeCloseTo(2 * 100 ** 3, 0);
  });
});
