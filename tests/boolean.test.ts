import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { booleanMeshes } from "../src/csg/index.js";
import { createCube, createCylinder } from "../src/core/primitives.js";
import { expectHealthy, signedVolume } from "./helpers.js";

describe("booleans", () => {
  const cube = createCube({ width: 2, height: 2, depth: 2 });
  const tube = createCylinder({ radius: 0.5, height: 3, subdivisionsAxis: 16 });

  it("subtracts a cylinder from a cube (closed result with a through hole)", () => {
    const result = booleanMeshes([{ mesh: cube, matrix: new THREE.Matrix4() }, { mesh: tube, matrix: new THREE.Matrix4() }], "difference");
    expect(expectHealthy(result, { closed: true })).toEqual([]);
    const hole = Math.PI * 0.25 * 2 * Math.sin(Math.PI * 2 / 16) / (Math.PI * 2 / 16);
    expect(signedVolume(result)).toBeCloseTo(8 - hole, 1);
    // Coplanar triangles were merged back into polygons.
    expect(result.faces.some((f) => f.length > 3)).toBe(true);
  });

  it("unions and intersects", () => {
    const moved = new THREE.Matrix4().makeTranslation(1, 0, 0);
    const union = booleanMeshes([{ mesh: cube, matrix: new THREE.Matrix4() }, { mesh: cube, matrix: moved }], "union");
    expect(expectHealthy(union, { closed: true })).toEqual([]);
    expect(signedVolume(union)).toBeCloseTo(12, 3);
    const inter = booleanMeshes([{ mesh: cube, matrix: new THREE.Matrix4() }, { mesh: cube, matrix: moved }], "intersection");
    expect(signedVolume(inter)).toBeCloseTo(4, 3);
    expect(inter.faces.length).toBe(6);
  });
});
