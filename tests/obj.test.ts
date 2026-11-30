import { describe, expect, it } from "vitest";
import { createCube, createCylinder } from "../src/core/primitives.js";
import { parseObj, writeObj } from "../src/io/obj.js";
import { expectHealthy, signedVolume } from "./helpers.js";

describe("OBJ", () => {
  it("round-trips polygons, UVs and materials", () => {
    const cylinder = createCylinder({ subdivisionsAxis: 12 });
    const painted = { ...cylinder, faceMaterials: cylinder.faceMaterials.map((_, f) => (f % 2 ? "a" : "b")) };
    const [object] = parseObj(writeObj(painted, { header: ["test"] }));
    expect(object.name).toBe("mesh");
    const mesh = object.mesh;
    expect(mesh.positions).toHaveLength(painted.positions.length);
    expect(mesh.faces.map((f) => f.length)).toEqual(painted.faces.map((f) => f.length));
    expect(mesh.uvs).toHaveLength(painted.uvs.length);
    expect(mesh.faceMaterials).toEqual(painted.faceMaterials);
    expect(expectHealthy(mesh, { closed: true })).toEqual([]);
    expect(signedVolume(mesh)).toBeCloseTo(signedVolume(painted), 5);
  });

  it("writes several objects with running indices and reads them back apart", () => {
    const text = writeObj([{ name: "one", mesh: createCube() }, { name: "two cube", mesh: createCube({ width: 2 }) }], { normals: false });
    expect(text).not.toContain("vn ");
    const objects = parseObj(text);
    expect(objects.map((o) => o.name)).toEqual(["one", "two_cube"]);
    expect(objects.map((o) => o.mesh.faces.length)).toEqual([6, 6]);
    expect(signedVolume(objects[1].mesh)).toBeCloseTo(2, 6);
  });

  it("reads negative indices, missing UVs and skips faces that repeat a vertex", () => {
    const text = [
      "v 0 0 0", "v 1 0 0", "v 1 1 0", "v 0 1 0",
      "vt 0 0", "vt 1 0", "vt 1 1",
      "usemtl stone",
      "f -4/1 -3/2 -2/3",
      "f 1 3 4",
      "f 1 1 2",
    ].join("\n");
    const [object] = parseObj(text);
    expect(object.mesh.faces).toEqual([[0, 1, 2], [0, 2, 3]]);
    expect(object.mesh.faceMaterials).toEqual(["stone", "stone"]);
    expect(object.mesh.faceUVs[1].every((t) => object.mesh.uvs[t][0] === 0 && object.mesh.uvs[t][1] === 0)).toBe(true);
  });
});
