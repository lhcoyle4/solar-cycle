// Showcase staging props: a few procedural rock outcrops and weathered
// monoliths scattered on the plain so the showcase reads scale, shadow
// direction and fog depth. Deterministic (seeded rng), merged into one
// mesh = one draw call (+1 in the shadow pass).

import { MeshBuilder, Mesh, PBRMaterial, Color3, VertexBuffer } from '@babylonjs/core';

/** Pure layout: deterministic placements for rocks/monoliths. */
export function rockLayout(rng, count = 18) {
  const items = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.5;
    const dist = 9 + Math.pow(rng(), 1.4) * 140;
    const monolith = rng() < 0.3;
    const s = monolith ? 1 + rng() * 1.2 : 0.6 + rng() * 2.4 * (dist / 60 + 0.4);
    items.push({
      x: Math.sin(angle) * dist,
      z: -Math.cos(angle) * dist,
      rotY: rng() * Math.PI * 2,
      tilt: (rng() - 0.5) * (monolith ? 0.25 : 0.5),
      sx: monolith ? s * (0.7 + rng() * 0.6) : s * (0.8 + rng() * 0.8),
      sy: monolith ? s * (4 + rng() * 5) : s * (0.45 + rng() * 0.5),
      sz: monolith ? s * (0.6 + rng() * 0.5) : s * (0.8 + rng() * 0.7),
      monolith,
      seed: rng(),
    });
  }
  return items;
}

function displaceRock(mesh, rng, strength) {
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  // Seeded "facet" planes: chop the sphere so it reads as fractured stone.
  const planes = [];
  for (let k = 0; k < 7; k++) {
    const t = rng() * Math.PI * 2;
    const p = Math.acos(2 * rng() - 1);
    planes.push({ n: [Math.sin(p) * Math.cos(t), Math.cos(p), Math.sin(p) * Math.sin(t)], d: 0.55 + rng() * 0.3 });
  }
  for (let i = 0; i < pos.length; i += 3) {
    let x = pos[i];
    let y = pos[i + 1];
    let z = pos[i + 2];
    for (const { n, d } of planes) {
      const dist = x * n[0] + y * n[1] + z * n[2];
      if (dist > d) {
        const k = dist - d;
        x -= n[0] * k;
        y -= n[1] * k;
        z -= n[2] * k;
      }
    }
    const j = 1 + (Math.sin(x * 7.1 + y * 3.3) * Math.cos(z * 5.7 - y * 2.1)) * strength;
    pos[i] = x * j;
    pos[i + 1] = y * j;
    pos[i + 2] = z * j;
  }
  mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
}

/**
 * Build the rock field into `scene`.
 * @returns {{meshes: Mesh[], materials: PBRMaterial[], layout: object[]}}
 */
export function buildRockField(scene, rng, count = 18) {
  const layout = rockLayout(rng, count);
  const parts = layout.map((r, i) => {
    const m = MeshBuilder.CreateIcoSphere(`rock${i}`, { radius: 1, subdivisions: 2, flat: true, updatable: true }, scene);
    displaceRock(m, rng, r.monolith ? 0.05 : 0.12);
    m.scaling.set(r.sx, r.sy, r.sz);
    m.rotation.set(r.tilt, r.rotY, r.tilt * 0.5);
    m.position.set(r.x, r.sy * (r.monolith ? 0.85 : 0.35), r.z);
    return m;
  });
  const merged = Mesh.MergeMeshes(parts, true, true);
  merged.name = 'rockField';
  const mat = new PBRMaterial('rockMat', scene);
  mat.albedoColor = new Color3(0.2, 0.17, 0.14);
  mat.roughness = 0.95;
  mat.environmentIntensity = 0.5;
  mat.metallic = 0.0;
  merged.material = mat;
  return { meshes: [merged], materials: [mat], layout };
}
