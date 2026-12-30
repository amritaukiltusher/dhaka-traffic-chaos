import * as THREE from 'three';

/**
 * Procedural instancing for repeated roadside props.
 *
 * Every road segment used to own its own lamp poles, bulbs, light pools, gantry bodies and
 * signal lamps as separate meshes (hundreds of draw calls). Here each distinct
 * geometry+material pair becomes ONE InstancedMesh; a "part" is just a local matrix that
 * is re-composed with its segment's position every frame. Hidden props are skipped (the draw
 * count shrinks), so toggling a lamp or gantry on a recycled segment costs nothing.
 */

interface Part {
  index: number;
  local: THREE.Matrix4;
  flag: { visible: boolean };
  anchor: THREE.Object3D;
}

interface Batch {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  parts: Part[];
  mesh?: THREE.InstancedMesh;
  loose?: THREE.Mesh[];
}

export class SegmentInstancer {
  private batches = new Map<string, Batch>();
  private tmp = new THREE.Matrix4();
  private shift = new THREE.Matrix4();

  /** `naive` builds one ordinary mesh per prop instead (only used to measure the saving with ?noinst) */
  constructor(private naive = false) {}

  /** register a prop: `anchor` (the road segment) moves it, `flag.visible` shows or hides it */
  add(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    anchor: THREE.Object3D,
    flag: { visible: boolean },
    x: number,
    y: number,
    z: number,
    opts: { rx?: number; ry?: number; sx?: number; sy?: number; sz?: number } = {}
  ) {
    const key = `${geo.uuid}|${mat.uuid}`;
    let b = this.batches.get(key);
    if (!b) this.batches.set(key, (b = { geo, mat, parts: [] }));
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(opts.rx ?? 0, opts.ry ?? 0, 0));
    const local = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1));
    b.parts.push({ index: b.parts.length, local, flag, anchor });
  }

  /** build the InstancedMeshes once every prop is registered */
  build(scene: THREE.Scene) {
    for (const b of this.batches.values()) {
      if (this.naive) {
        b.loose = b.parts.map((p) => {
          const mesh = new THREE.Mesh(b.geo, b.mat);
          mesh.matrixAutoUpdate = false;
          scene.add(mesh);
          return mesh;
        });
        continue;
      }
      const m = new THREE.InstancedMesh(b.geo, b.mat, b.parts.length);
      m.frustumCulled = false; // instances move every frame; the shared bounds are not meaningful
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      b.mesh = m;
      scene.add(m);
    }
    this.update();
  }

  get drawCalls() {
    return this.batches.size;
  }

  get instances() {
    let n = 0;
    for (const b of this.batches.values()) n += b.parts.length;
    return n;
  }

  update() {
    for (const b of this.batches.values()) {
      if (b.loose) {
        b.parts.forEach((p, i) => {
          const mesh = b.loose![i];
          mesh.visible = p.flag.visible;
          this.shift.makeTranslation(0, 0, p.anchor.position.z);
          mesh.matrix.multiplyMatrices(this.shift, p.local);
          mesh.matrixWorldNeedsUpdate = true;
        });
        continue;
      }
      const m = b.mesh;
      if (!m) continue;
      // pack the visible props at the front and draw only those (hidden props cost nothing)
      let k = 0;
      for (const p of b.parts) {
        if (!p.flag.visible) continue;
        this.shift.makeTranslation(0, 0, p.anchor.position.z);
        this.tmp.multiplyMatrices(this.shift, p.local);
        m.setMatrixAt(k++, this.tmp);
      }
      m.count = k;
      m.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(scene: THREE.Scene) {
    for (const b of this.batches.values()) {
      b.loose?.forEach((m) => scene.remove(m));
      if (b.mesh) {
        scene.remove(b.mesh);
        b.mesh.dispose();
      }
    }
    this.batches.clear();
  }
}
