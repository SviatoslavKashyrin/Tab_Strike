import * as THREE from 'three/webgpu';
import { pass, renderOutput, screenUV, vec3 } from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';

export interface View { renderer: THREE.WebGPURenderer; backend: string; render(): void; setQuality(q: 'high' | 'low'): void }

/** WebGPU when the browser has it, WebGL 2 otherwise: three.js compiles the same shader nodes for both. */
export async function createView(canvas: HTMLCanvasElement, scene: THREE.Scene, camera: THREE.PerspectiveCamera): Promise<View> {
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, powerPreference: 'high-performance', forceWebGL: new URLSearchParams(location.search).has('webgl') });
  await renderer.init();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.08;

  const pipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const colour = scenePass.getTextureNode('output'), depth = scenePass.getTextureNode('depth');
  const occlusion = ao(depth, null as never, camera);
  occlusion.resolutionScale = 0.5;
  occlusion.radius.value = 34; // hammer units
  occlusion.thickness.value = 20;
  occlusion.distanceExponent.value = 1.2;
  occlusion.scale.value = 1.1;
  const shade = occlusion.getTextureNode().r.mul(0.65).add(0.35);
  const lit = colour.rgb.mul(vec3(shade, shade.pow(0.92), shade.pow(0.85))); // occlusion tinted warm, never pure black
  const vignette = screenUV.distance(0.5).mul(1.05).pow(3).mul(0.55).oneMinus();
  const glow = bloom(colour, 0.28, 0.5, 0.95);
  pipeline.outputColorTransform = false;
  pipeline.outputNode = fxaa(renderOutput(lit.add(glow.rgb).mul(vignette)));

  let high = true;
  const resize = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, high ? 1.5 : 1));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();
  return {
    renderer,
    backend: (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL 2',
    render() { if (high) pipeline.render(); else renderer.render(scene, camera); },
    setQuality(q) { high = q === 'high'; resize(); },
  };
}
