import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/** How far, in metres, one thing softly darkens another. */
const REACH = 0.45;
const vertexShader = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/**
 * Draws the view with soft shading in corners and under furniture, and with brightness that rolls
 * off like a photo's. First the view itself, then how closed-in every pixel is, then the two together.
 */
export class Realistic {
  private readonly view = new THREE.WebGLRenderTarget(1, 1, {
    // Room for brighter than white, in half the memory of the usual way.
    format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type, samples: 4, stencilBuffer: true,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedInt248Type, undefined, undefined, undefined, undefined, undefined, undefined, THREE.DepthStencilFormat),
  });
  private readonly shade = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly shared = {
    depth: { value: this.view.depthTexture },
    back: { value: new THREE.Matrix4() },
    texel: { value: new THREE.Vector2() },
  };
  private readonly shading: THREE.ShaderMaterial;
  private readonly finish = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false,
    defines: { EASE: 0.7 },
    uniforms: { ...this.shared, view: { value: this.view.texture }, shade: { value: this.shade.texture } },
    vertexShader,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D view, shade;
      uniform highp sampler2D depth;
      uniform mat4 back;
      uniform vec2 texel;
      float away(vec2 uv) { vec4 p = back * vec4(uv * 2.0 - 1.0, texture2D(depth, uv).r * 2.0 - 1.0, 1.0); return -p.z / p.w; }
      void main() {
        gl_FragColor = vec4(texture2D(view, vUv).rgb, 1.0);
        // The empty background keeps the page's own colour.
        if (texture2D(depth, vUv).r < 1.0) {
          float here = away(vUv), sum = 0.0, weight = 0.0;
          for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
            vec2 uv = (floor(vUv / texel + 0.5) + vec2(x, y) + 0.5) * texel;
            // Only from the same surface, or shading would leak around edges.
            float w = max(0.001, 1.0 - abs(away(uv) - here) / (0.02 * here));
            sum += texture2D(shade, uv).r * w;
            weight += w;
          }
          vec3 lit = gl_FragColor.rgb * (sum / weight) * 1.12;
          // The brightest parts ease off towards white instead of clipping; the rest keeps its true colour.
          float peak = max(lit.r, max(lit.g, lit.b));
          if (peak > EASE) {
            float to = 1.0 - (1.0 - EASE) * (1.0 - EASE) / (peak + 1.0 - 2.0 * EASE);
            lit = mix(lit * to / peak, vec3(to), 1.0 - 1.0 / (0.15 * (peak - to) + 1.0));
          }
          gl_FragColor.rgb = lit;
        }
        #include <colorspace_fragment>
      }`,
  });
  private readonly quad = new FullScreenQuad();

  /** `samples`: how many spots around each pixel are looked at. Fewer is quicker but grainier. */
  constructor(samples: number) {
    this.shading = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, toneMapped: false,
      defines: { SAMPLES: samples },
      uniforms: { ...this.shared, zoom: { value: 1 } },
      vertexShader,
      fragmentShader: `
        varying vec2 vUv;
        uniform highp sampler2D depth;
        uniform mat4 back;
        uniform vec2 texel;
        uniform float zoom;
        vec3 spot(vec2 uv) { vec4 p = back * vec4(uv * 2.0 - 1.0, texture2D(depth, uv).r * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
        // The side whose depth changes least belongs to the same surface.
        vec3 slope(vec3 p, vec2 d) { vec3 a = spot(vUv + d) - p, b = p - spot(vUv - d); return abs(a.z) < abs(b.z) ? a : b; }
        void main() {
          gl_FragColor = vec4(1.0);
          if (texture2D(depth, vUv).r >= 1.0) return;
          vec3 p = spot(vUv);
          vec3 n = normalize(cross(slope(p, vec2(texel.x, 0.0)), slope(p, vec2(0.0, texel.y))));
          // In pixels, on screen. Close up it is held back, or it would jump all over memory.
          float reach = min(${REACH} * zoom / -p.z, 0.22 / texel.y);
          if (reach < 1.0) return;
          // Sixteen different turns in every 4 by 4 pixels, which is just what the blur evens out again.
          vec2 cell = mod(floor(gl_FragCoord.xy), 4.0);
          float spin = 6.2831853 * (cell.x * 4.0 + cell.y) / 16.0;
          float sum = 0.0;
          for (int i = 0; i < SAMPLES; i++) {
            float t = (float(i) + 0.5) / float(SAMPLES);
            float a = spin + t * 6.2831853 * 3.0;
            vec3 v = spot(vUv + vec2(cos(a), sin(a)) * t * reach * texel) - p;
            float far = dot(v, v);
            float near = max(0.0, 1.0 - far / ${REACH * REACH});
            sum += max(0.0, dot(v, n) - 0.004 * -p.z) / (sqrt(far) + 0.01) * near;
          }
          gl_FragColor = vec4(vec3(pow(max(0.0, 1.0 - 1.8 * sum / float(SAMPLES)), 1.3)), 1.0);
        }`,
    });
  }

  setSize(width: number, height: number, ratio: number): void {
    const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
    this.view.setSize(w, h);
    // Soft shading has no fine detail, so half the size does.
    const [sw, sh] = [Math.ceil(w / 2), Math.ceil(h / 2)];
    this.shade.setSize(sw, sh);
    this.shared.texel.value.set(1 / sw, 1 / sh);
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    renderer.setRenderTarget(this.view);
    renderer.render(scene, camera);
    this.shared.back.value.copy(camera.projectionMatrixInverse);
    this.shading.uniforms.zoom!.value = camera.projectionMatrix.elements[5]! * this.shade.height / 2;
    this.quad.material = this.shading;
    renderer.setRenderTarget(this.shade);
    this.quad.render(renderer);
    this.quad.material = this.finish;
    renderer.setRenderTarget(null);
    this.quad.render(renderer);
  }

  dispose(): void {
    this.view.depthTexture?.dispose();
    this.view.dispose();
    this.shade.dispose();
    this.shading.dispose();
    this.finish.dispose();
    this.quad.dispose();
  }
}
