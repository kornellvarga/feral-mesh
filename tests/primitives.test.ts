import { describe, expect, it } from "vitest";
import { createCone, createCube, createCylinder, createDisc, createHelix, createPipe, createPlane, createPlatonic, createPrism, createPyramid, createSphere, createTorus } from "../src/core/primitives.js";
import { expectHealthy, signedVolume } from "./helpers.js";

describe("primitives", () => {
  it("builds a closed outward unit cube", () => {
    const cube = createCube();
    expect(cube.positions).toHaveLength(8);
    expect(cube.faces).toHaveLength(6);
    expect(expectHealthy(cube, { closed: true })).toEqual([]);
    expect(signedVolume(cube)).toBeCloseTo(1, 6);
  });

  it("subdivides cubes without cracks", () => {
    const cube = createCube({ subdivisionsWidth: 3, subdivisionsHeight: 2, subdivisionsDepth: 4, width: 2, height: 3, depth: 4 });
    expect(cube.faces).toHaveLength(2 * (3 * 2 + 3 * 4 + 4 * 2));
    expect(expectHealthy(cube, { closed: true })).toEqual([]);
    expect(signedVolume(cube)).toBeCloseTo(24, 6);
  });

  it.each([
    ["sphere", () => createSphere()],
    ["low sphere", () => createSphere({ subdivisionsAxis: 3, subdivisionsHeight: 2 })],
    ["cylinder", () => createCylinder()],
    ["capped cylinder", () => createCylinder({ subdivisionsCaps: 2, subdivisionsHeight: 3 })],
    ["cone", () => createCone()],
    ["cone with caps", () => createCone({ subdivisionsCaps: 2, subdivisionsHeight: 2 })],
    ["torus", () => createTorus()],
    ["pipe", () => createPipe()],
    ["pyramid", () => createPyramid()],
    ["pyramid 5 sides", () => createPyramid({ numberOfSides: 5, subdivisionsHeight: 3, subdivisionsCaps: 2 })],
    ["prism", () => createPrism()],
    ["hex prism", () => createPrism({ numberOfSides: 6, subdivisionsCaps: 1 })],
    ["helix", () => createHelix()],
    ["tetrahedron", () => createPlatonic({ type: 0 })],
    ["octahedron", () => createPlatonic({ type: 1 })],
    ["dodecahedron", () => createPlatonic({ type: 2 })],
    ["icosahedron", () => createPlatonic({ type: 3 })],
  ])("builds a closed outward %s", (_, make) => {
    const mesh = make();
    expect(expectHealthy(mesh, { closed: true })).toEqual([]);
  });

  it("builds open planes and discs facing up", () => {
    const plane = createPlane();
    expect(plane.faces).toHaveLength(100);
    expect(expectHealthy(plane)).toEqual([]);
    const disc = createDisc({ subdivisionsCaps: 3 });
    expect(expectHealthy(disc)).toEqual([]);
  });
});
