import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const HOVER = '#dc2626';
const WIDTH = 3;
const CAP_SIZE = 200;
const UP = new THREE.Vector3(0, 0, 1);

/** `closed` is the part that is solid inside, so a cut through it shows a face. */
export interface Shape { all: THREE.BufferGeometry; closed: THREE.BufferGeometry }

type Kind = 'solid' | 'selected' | 'hovered';

/** One colour channel per kind, so a single picture holds both. */
const channel = (color: string) => new THREE.MeshBasicMaterial({
  color, side: THREE.DoubleSide, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
  polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -4,
});

/**
 * Outlines objects as they are seen: first a hidden picture of only their visible pixels (cut away
 * and behind-the-wall parts drop out there), then a line around those pixels on top of the view.
 */
export class Outline {
  private readonly scene = new THREE.Scene();
  private readonly targets = new THREE.Group();
  private readonly caps = new THREE.Group();
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { samples: 4, stencilBuffer: true });
  private readonly solid = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false }),
  );
  /** The doors, which can move while the rest stands still. */
  private readonly doors = new THREE.Mesh(this.solid.geometry, this.solid.material);
  private readonly selected = channel('#ff0000');
  private readonly hovered = channel('#00ff00');
  private planes: THREE.Plane[] = [];
  private cuts: { kind: Kind; plane: THREE.Plane; counts: THREE.Mesh[]; fill: THREE.Mesh }[] = [];
  private shapes: Record<Kind, Shape | null> = { solid: null, selected: null, hovered: null };
  private readonly quad: FullScreenQuad;
  private readonly draw = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: {
      mask: { value: this.target.texture },
      texel: { value: new THREE.Vector2() },
      selectColor: { value: new THREE.Color() },
      hoverColor: { value: new THREE.Color(HOVER) },
    },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D mask;
      uniform vec2 texel;
      uniform vec3 selectColor, hoverColor;
      void main() {
        vec2 here = texture2D(mask, vUv).rg;
        vec2 near = vec2(0.0);
        for (int i = 0; i < 16; i++) {
          float a = float(i) * 0.3926991;
          vec2 d = vec2(cos(a), sin(a)) * texel;
          near = max(near, texture2D(mask, vUv + d).rg);
          near = max(near, texture2D(mask, vUv + d * 0.5).rg);
        }
        vec2 line = near * (1.0 - here);
        float green = max(line.r, here.r * 0.38);
        float red = line.g;
        float alpha = max(green, red);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(mix(selectColor, hoverColor, red), alpha);
        #include <colorspace_fragment>
      }`,
  });

  constructor() {
    this.solid.frustumCulled = false;
    this.solid.renderOrder = this.doors.renderOrder = -1;
    this.doors.frustumCulled = false;
    this.scene.add(this.solid, this.doors, this.targets, this.caps);
    this.quad = new FullScreenQuad(this.draw);
  }

  get active(): boolean { return this.targets.children.length > 0; }

  setColor(selected: string): void { (this.draw.uniforms.selectColor!.value as THREE.Color).set(selected); }

  /** The planes the house is cut by. */
  setPlanes(planes: THREE.Plane[]): void {
    this.planes = planes;
    for (const m of [this.solid.material, this.selected, this.hovered]) m.clippingPlanes = planes;
    this.buildCaps();
  }

  /** The doors as they stand now. The caller cleans up their shape. */
  setDoors(geometry: THREE.BufferGeometry): void { this.doors.geometry = geometry; }

  /** Everything you can't see through except the doors, in one piece. */
  setSolid(shape: Shape): void {
    this.replace('solid', shape);
    this.solid.geometry = shape.all;
    this.fillCaps();
  }

  setTargets(selected: Shape | null, hovered: Shape | null): void {
    this.replace('selected', selected);
    this.replace('hovered', hovered);
    this.targets.clear();
    const add = (shape: Shape, material: THREE.Material) => {
      const mesh = new THREE.Mesh(shape.all, material);
      mesh.frustumCulled = false;
      this.targets.add(mesh);
    };
    if (selected) add(selected, this.selected);
    if (hovered) add(hovered, this.hovered);
    this.fillCaps();
  }

  private replace(kind: Kind, shape: Shape | null): void {
    this.shapes[kind]?.all.dispose();
    this.shapes[kind]?.closed.dispose();
    this.shapes[kind] = shape;
  }

  private clearCaps(): void {
    for (const m of this.caps.children as THREE.Mesh[]) (m.material as THREE.Material).dispose();
    for (const c of this.cuts) c.fill.geometry.dispose();
    this.caps.clear();
    this.cuts = [];
  }

  /** The faces a cut leaves: those of the house hide what is inside, those of the targets are highlighted.
   *  Made once per set of planes: new materials on every mouse move would be slow. */
  private buildCaps(): void {
    this.clearCaps();
    let order = 1;
    const add = (kind: Kind, color: string | null) => {
      for (const plane of this.planes) {
        const count = (side: THREE.Side, op: THREE.StencilOp) => {
          const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
            side, clippingPlanes: [plane], colorWrite: false, depthWrite: false, depthTest: false, transparent: !!color,
            stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op,
          }));
          mesh.renderOrder = order;
          return mesh;
        };
        const fill = new THREE.Mesh(new THREE.PlaneGeometry(CAP_SIZE, CAP_SIZE), new THREE.MeshBasicMaterial({
          color: color ?? '#000000', colorWrite: !!color, depthWrite: !color, transparent: !!color,
          blending: color ? THREE.AdditiveBlending : THREE.NormalBlending,
          side: THREE.DoubleSide, clippingPlanes: this.planes.filter((p) => p !== plane),
          polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: color ? -8 : 0,
          stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
        }));
        fill.renderOrder = order + 0.5;
        fill.onAfterRender = (renderer) => renderer.clearStencil();
        const counts = [
          count(THREE.BackSide, THREE.IncrementWrapStencilOp),
          count(THREE.FrontSide, THREE.DecrementWrapStencilOp),
        ];
        for (const m of [...counts, fill]) m.frustumCulled = false;
        this.caps.add(...counts, fill);
        this.cuts.push({ kind, plane, counts, fill });
        order++;
      }
    };
    add('solid', null);
    add('selected', '#ff0000');
    add('hovered', '#00ff00');
    this.fillCaps();
  }

  private fillCaps(): void {
    for (const { kind, counts, fill } of this.cuts) {
      const geometry = this.shapes[kind]?.closed;
      const visible = !!geometry?.index?.count;
      for (const m of [...counts, fill]) m.visible = visible;
      if (visible) for (const m of counts) m.geometry = geometry!;
    }
  }

  setSize(width: number, height: number, ratio: number): void {
    this.target.setSize(Math.round(width * ratio), Math.round(height * ratio));
    (this.draw.uniforms.texel!.value as THREE.Vector2).set(WIDTH / width, WIDTH / height);
  }

  /** Call straight after the view itself has been drawn. */
  render(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    for (const { plane, fill } of this.cuts) {
      plane.coplanarPoint(fill.position);
      fill.quaternion.setFromUnitVectors(UP, plane.normal);
    }
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(null);
    renderer.autoClear = false;
    this.quad.render(renderer);
    renderer.autoClear = true;
  }

  dispose(): void {
    this.clearCaps();
    for (const kind of ['solid', 'selected', 'hovered'] as const) this.replace(kind, null);
    for (const m of [this.solid.material, this.selected, this.hovered, this.draw]) m.dispose();
    this.target.dispose();
    this.quad.dispose();
  }
}
