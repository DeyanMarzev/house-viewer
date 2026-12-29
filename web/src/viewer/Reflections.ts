import * as THREE from 'three';

/** What a room looks like from its middle, for shiny things in it to reflect. */
export interface Reflection {
  map: THREE.WebGLRenderTarget;
  /** The room's walls, so a reflection lines up with where things really are. */
  min: THREE.Vector3; max: THREE.Vector3; at: THREE.Vector3;
}

/** How high the middle of the picture is taken, in metres above the room's lowest point. */
const EYES = 1.5;

/** Takes the picture. The caller makes sure the whole room can be seen. */
export function takeReflection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, room: THREE.Box3, size: number): Reflection {
  const cube = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType });
  const camera = new THREE.CubeCamera(0.05, 60, cube);
  const at = room.getCenter(new THREE.Vector3());
  at.y = Math.min(room.min.y + EYES, (at.y + room.max.y) / 2);
  camera.position.copy(at);
  camera.updateMatrixWorld();
  camera.update(renderer, scene);
  const maker = new THREE.PMREMGenerator(renderer);
  const map = maker.fromCubemap(cube.texture);
  maker.dispose();
  cube.dispose();
  return { map, min: room.min.clone(), max: room.max.clone(), at };
}
