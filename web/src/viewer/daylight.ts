import * as THREE from 'three';
import type { Reflection } from './Reflections';
import type { Manifest } from './types';

/** Bends a reflection so it lines up with the room's walls: without this, a mirror shows the room as if it were far away. */
const REFLECT = THREE.ShaderChunk.envmap_physical_pars_fragment
  // How bright a place is comes from the daylight below, so only the reflection itself is wanted from the picture.
  .replace('return PI * envMapColor.rgb * envMapIntensity;', 'return vec3( 0.0 );')
  .replace('reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );', `reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );
    {
      vec3 from = clamp(vSpot, roomMin + 0.001, roomMax - 0.001);
      vec3 way = mix(reflectVec, vec3(1e-5), vec3(lessThan(abs(reflectVec), vec3(1e-5))));
      vec3 wall = (mix(roomMin, roomMax, step(0.0, way)) - from) / way;
      reflectVec = from + way * min(wall.x, min(wall.y, wall.z)) - roomAt;
    }`);

/** The daylight worked out by scripts/bake-light.mjs, applied to any material. */
export class Daylight {
  private readonly uniforms = {
    daylight: { value: new THREE.Data3DTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, 1) },
    daylightMin: { value: new THREE.Vector3() },
    daylightSize: { value: new THREE.Vector3(1, 1, 1) },
    daylightStep: { value: 0.2 },
  };

  set(data: Uint8Array<ArrayBuffer>, { size, min, step }: NonNullable<Manifest['light']>): void {
    const texture = new THREE.Data3DTexture(data, ...size);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;
    this.uniforms.daylight.value.dispose();
    this.uniforms.daylight.value = texture;
    this.uniforms.daylightMin.value.fromArray(min);
    this.uniforms.daylightSize.value.fromArray(size);
    this.uniforms.daylightStep.value = step;
  }

  /** Dims the material's general light by how much daylight reaches each spot. */
  apply<M extends THREE.MeshStandardMaterial>(material: M): M {
    material.onBeforeCompile = (shader) => {
      const room = material.userData.reflection as Reflection | undefined;
      Object.assign(shader.uniforms, this.uniforms, room && { roomMin: { value: room.min }, roomMax: { value: room.max }, roomAt: { value: room.at } });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSpot;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpot = (modelMatrix * vec4(position, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vSpot;
          uniform highp sampler3D daylight;
          uniform vec3 daylightMin, daylightSize;
          uniform float daylightStep;
          uniform vec3 roomMin, roomMax, roomAt;`)
        .replace('#include <envmap_physical_pars_fragment>', REFLECT)
        .replace('#include <lights_fragment_maps>', `
          #ifdef USE_ENVMAP
            // What a shiny thing reflects is the room, not also the open sky, or metal turns white.
            radiance = vec3(0.0);
          #endif
          #include <lights_fragment_maps>
          {
            vec3 facing = inverseTransformDirection(normal, viewMatrix);
            // Look a little in front of the surface, so a wall never shows the light on its other side.
            vec3 at = ((vSpot + facing * daylightStep * 0.9 - daylightMin) / daylightStep + 0.5) / daylightSize;
            vec4 day = texture(daylight, clamp(at, 0.0, 1.0));
            vec3 off = max(-at, at - 1.0);
            float away = smoothstep(0.0, 0.08, max(off.x, max(off.y, off.z)));
            vec3 from = day.xyz * 2.0 - 1.0;
            float level = (0.48 + 0.58 * day.a) * (1.0 + 0.45 * dot(from, facing));
            irradiance *= mix(level, 1.0, away);
          }`);
    };
    material.customProgramCacheKey = () => 'daylight';
    return material;
  }

  dispose(): void {
    this.uniforms.daylight.value.dispose();
  }
}
