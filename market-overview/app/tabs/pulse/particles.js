// The 3D SOL particle mark of the heartbeat card (the source's ParticleSolana.tsx, without React).
// three.js loads from cdnjs at a pinned version, checked against its hash, only when the card is shown;
// without WebGL or the CDN, or if the file does not match the hash, the card shows the CSS fallback mark. A new compute reading triggers one event-driven heartbeat burst.
import { getHeartbeatProfile, sampleHeartbeat } from "./heartbeat-motion.js";

const THREE_URL = "https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js";
const THREE_INTEGRITY = "sha512-QbgvOagVq2O5Ompxc2TOWKYQnJ1e+Y0JbTUQD9l2tUUtbdCWDqa7WA4REFVlSuFwWQmJLGtE+nW0EJMlmOx2RQ=="; // cdnjs's own
let threeModule;
/** import() takes no integrity value, so the file is fetched with one (the browser refuses a mismatch) and imported from memory. */
const loadThree = () => (threeModule ??= (async () => {
  const file = await fetch(THREE_URL, { integrity: THREE_INTEGRITY, mode: "cors", credentials: "omit" });
  if (!file.ok) throw new Error(`three.js answered ${file.status}`);
  const url = URL.createObjectURL(new Blob([await file.text()], { type: "text/javascript" }));
  try { return await import(url); } finally { URL.revokeObjectURL(url); }
})().catch((error) => { threeModule = undefined; throw error; }));
const SOLANA_SLABS = [
  { centerY: 68, direction: 1 },
  { centerY: 0, direction: -1 },
  { centerY: -68, direction: 1 },
];
const MARK_BASE_SCALE = 0.8;

function seeded(index, offset = 0) {
  const value = Math.sin(index * 12.9898 + offset * 78.233) * 43758.5453;
  return value - Math.floor(value);
}
const clamp = (value, minimum = 0, maximum = 1) => Math.max(minimum, Math.min(maximum, value));

/** Mounts the mark in `host` (a .particle-stage with a canvas). Returns { update(computeConsumed, utilization), destroy() }. */
export function mountParticles(host) {
  const canvas = host.querySelector("canvas");
  const setState = (state) => { host.className = `particle-stage particle-stage-${state}`; };
  let lastCompute = null;
  let sampleSignal = 0;
  let pulseData = 0;
  let cancelled = false;
  let cleanup = () => {};

  const init = async () => {
    try {
      const THREE = await loadThree();
      if (cancelled) return;

      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const compact = window.matchMedia("(max-width: 720px)").matches;
      const count = compact ? 7200 : 11200;
      const coreCount = Math.floor(count * 0.93);
      const positions = new Float32Array(count * 3);
      const basePositions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      const dustDirections = new Float32Array(count * 2);
      const dustEnergy = new Float32Array(count);

      const renderer = new THREE.WebGLRenderer({ canvas, antialias: !compact, alpha: true, powerPreference: "high-performance" });
      renderer.setClearColor(0x090b0c, 0);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, compact ? 1.3 : 1.75));
      renderer.outputColorSpace = THREE.SRGBColorSpace;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(36, 1, 1, 1200);
      camera.position.set(0, 0, 420);

      const textureCanvas = document.createElement("canvas");
      textureCanvas.width = 64;
      textureCanvas.height = 64;
      const textureContext = textureCanvas.getContext("2d");
      if (!textureContext) throw new Error("2D canvas unavailable");
      const dotGradient = textureContext.createRadialGradient(32, 32, 0, 32, 32, 32);
      dotGradient.addColorStop(0, "rgba(255,255,255,1)");
      dotGradient.addColorStop(0.3, "rgba(255,255,255,.94)");
      dotGradient.addColorStop(0.68, "rgba(255,255,255,.16)");
      dotGradient.addColorStop(1, "rgba(255,255,255,0)");
      textureContext.fillStyle = dotGradient;
      textureContext.fillRect(0, 0, 64, 64);

      const dotTexture = new THREE.CanvasTexture(textureCanvas);
      dotTexture.colorSpace = THREE.SRGBColorSpace;
      const basePointSize = compact ? 1.85 : 2.05;
      const material = new THREE.PointsMaterial({
        size: basePointSize, map: dotTexture, vertexColors: true, transparent: true, opacity: 0.9,
        depthWrite: false, blending: THREE.NormalBlending, sizeAttenuation: true,
      });
      const glowMaterial = new THREE.PointsMaterial({
        size: basePointSize * 2.7, map: dotTexture, vertexColors: true, transparent: true, opacity: 0.12,
        depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
      });

      const worldWidth = compact ? 228 : 258;
      const slabHeight = compact ? 40 : 46;
      const skew = compact ? 38 : 43;
      const slabDepth = compact ? 14 : 18;

      const green = new THREE.Color("#00ECA0");
      const greenHighlight = new THREE.Color("#8DE7C3");
      const greenSecondary = new THREE.Color("#00A979");
      const ice = new THREE.Color("#D7E2E4");
      const iceShadow = new THREE.Color("#7EA1A0");

      const setColor = (index, tone) => {
        const i3 = index * 3;
        colors[i3] = tone.r;
        colors[i3 + 1] = tone.g;
        colors[i3 + 2] = tone.b;
      };

      const sampleSlab = (slab, u, v) => {
        const leftX = slab.direction === 1 ? -worldWidth / 2 + skew * (1 - v) : -worldWidth / 2 + skew * v;
        const rightX = slab.direction === 1 ? worldWidth / 2 - skew * v : worldWidth / 2 - skew * (1 - v);
        return [leftX + (rightX - leftX) * u, slab.centerY + slabHeight / 2 - v * slabHeight];
      };

      for (let index = 0; index < count; index += 1) {
        const slabIndex = index % SOLANA_SLABS.length;
        const slab = SOLANA_SLABS[slabIndex];
        const isDust = index >= coreCount;
        let u = seeded(index, 1);
        let v = seeded(index, 2);
        if (isDust) {
          const edge = Math.floor(seeded(index, 3) * 4);
          if (edge === 0) v = 0;
          if (edge === 1) u = 1;
          if (edge === 2) v = 1;
          if (edge === 3) u = 0;
        }
        const [sampleX, sampleY] = sampleSlab(slab, u, v);
        const localX = sampleX;
        const localY = sampleY - slab.centerY;
        const localLength = Math.max(1, Math.hypot(localX, localY * 2.5));
        const directionX = localX / localLength;
        const directionY = (localY * 2.5) / localLength;
        const i3 = index * 3;
        if (isDust) {
          const outward = 1.5 + Math.pow(seeded(index, 4), 1.8) * 9;
          const tangent = (seeded(index, 5) - 0.5) * 4;
          basePositions[i3] = sampleX + directionX * outward - directionY * tangent;
          basePositions[i3 + 1] = sampleY + directionY * outward + directionX * tangent;
          dustDirections[index * 2] = directionX;
          dustDirections[index * 2 + 1] = directionY;
          dustEnergy[index] = 0.55 + seeded(index, 6) * 0.9;
        } else {
          basePositions[i3] = sampleX + (seeded(index, 7) - 0.5) * 0.36;
          basePositions[i3 + 1] = sampleY + (seeded(index, 8) - 0.5) * 0.36;
        }
        const depthSeed = seeded(index, 9);
        const faceSeed = seeded(index, 10);
        const depth = faceSeed < 0.68
          ? (depthSeed < 0.5 ? -0.5 : 0.5) * slabDepth + (seeded(index, 11) - 0.5) * 1.1
          : (depthSeed - 0.5) * slabDepth;
        basePositions[i3 + 2] = isDust ? depth * 1.35 : depth;
        positions[i3] = basePositions[i3];
        positions[i3 + 1] = basePositions[i3 + 1];
        positions[i3 + 2] = basePositions[i3 + 2];

        const horizontalMix = clamp((sampleX + worldWidth / 2) / worldWidth);
        let tone;
        if (slabIndex === 0) tone = green.clone().lerp(greenHighlight, 0.16 + horizontalMix * 0.34);
        else if (slabIndex === 1) tone = iceShadow.clone().lerp(ice, 0.42 + horizontalMix * 0.48);
        else tone = greenSecondary.clone().lerp(green, 0.22 + horizontalMix * 0.44);
        const depthMix = clamp(depth / slabDepth + 0.5);
        tone.multiplyScalar(0.78 + depthMix * 0.28);
        if (isDust) tone.multiplyScalar(0.72);
        setColor(index, tone);
      }

      const geometry = new THREE.BufferGeometry();
      const positionAttribute = new THREE.BufferAttribute(positions, 3);
      positionAttribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute("position", positionAttribute);
      geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

      const markGroup = new THREE.Group();
      const glowPoints = new THREE.Points(geometry, glowMaterial);
      glowPoints.frustumCulled = false;
      glowPoints.renderOrder = 0;
      const points = new THREE.Points(geometry, material);
      points.frustumCulled = false;
      points.renderOrder = 1;
      markGroup.add(glowPoints);
      markGroup.add(points);
      scene.add(markGroup);

      const renderStatic = () => {
        markGroup.scale.setScalar(MARK_BASE_SCALE);
        material.opacity = 0.9;
        material.size = basePointSize;
        glowMaterial.opacity = 0.12;
        glowMaterial.size = basePointSize * 2.7;
        for (let index = coreCount; index < count; index += 1) {
          const i3 = index * 3;
          positions[i3] = basePositions[i3];
          positions[i3 + 1] = basePositions[i3 + 1];
        }
        positionAttribute.needsUpdate = true;
        renderer.render(scene, camera);
      };

      const resize = () => {
        const width = Math.max(1, host.clientWidth);
        const height = Math.max(1, host.clientHeight);
        renderer.setSize(width, height, false);
        const aspect = width / height;
        const visibleHeight = Math.max(224, (worldWidth * 1.1) / Math.max(0.65, aspect));
        const halfFovRadians = THREE.MathUtils.degToRad(camera.fov / 2);
        camera.aspect = aspect;
        camera.position.z = visibleHeight / (2 * Math.tan(halfFovRadians));
        camera.updateProjectionMatrix();
        renderStatic();
      };
      const resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(host);
      resize();

      let animationId = 0;
      let seenSampleSignal = sampleSignal;
      let pulseStartedAt = null;
      let activeProfile = getHeartbeatProfile(pulseData);
      let pulseCount = 0;
      host.dataset.pulseState = "idle";
      host.dataset.orbitState = reduceMotion ? "reduced-motion" : "orbiting";
      host.dataset.pulseCount = "0";
      host.dataset.pulseBeats = String(activeProfile.beatCount);
      host.dataset.pulseIntensity = activeProfile.intensityLabel;

      const renderFrame = (now) => {
        animationId = requestAnimationFrame(renderFrame);
        if (document.hidden) return;
        if (reduceMotion) markGroup.rotation.set(-0.06, 0, 0);
        else {
          const seconds = now / 1000;
          markGroup.rotation.x = -0.075 + Math.sin(seconds * 0.22) * 0.022;
          markGroup.rotation.y = Math.sin(seconds * 0.36) * 0.5;
        }
        if (seenSampleSignal !== sampleSignal) {
          seenSampleSignal = sampleSignal;
          activeProfile = getHeartbeatProfile(pulseData);
          pulseCount += 1;
          host.dataset.pulseCount = String(pulseCount);
          host.dataset.pulseBeats = String(activeProfile.beatCount);
          host.dataset.pulseIntensity = activeProfile.intensityLabel;
          if (reduceMotion) {
            pulseStartedAt = null;
            host.dataset.pulseState = "idle";
            renderStatic();
          } else {
            pulseStartedAt = now;
            host.dataset.pulseState = "pulsing";
          }
        }
        if (pulseStartedAt === null) {
          if (!reduceMotion) renderer.render(scene, camera);
          return;
        }
        const progress = (now - pulseStartedAt) / activeProfile.durationMs;
        if (progress >= 1) {
          pulseStartedAt = null;
          host.dataset.pulseState = "idle";
          renderStatic();
          return;
        }
        const heartbeat = sampleHeartbeat(progress, activeProfile);
        markGroup.scale.setScalar(MARK_BASE_SCALE * (1 + heartbeat * activeProfile.strength));
        const dustDisplacement = heartbeat * activeProfile.dustTravel;
        for (let index = coreCount; index < count; index += 1) {
          const i3 = index * 3;
          const i2 = index * 2;
          positions[i3] = basePositions[i3] + dustDirections[i2] * dustDisplacement * dustEnergy[index];
          positions[i3 + 1] = basePositions[i3 + 1] + dustDirections[i2 + 1] * dustDisplacement * dustEnergy[index];
        }
        positionAttribute.needsUpdate = true;
        material.opacity = 0.9 + heartbeat * 0.08;
        material.size = basePointSize + heartbeat * activeProfile.pointLift;
        glowMaterial.opacity = 0.12 + heartbeat * activeProfile.peakGlow;
        glowMaterial.size = basePointSize * (2.7 + heartbeat * (0.35 + activeProfile.intensity * 0.65));
        renderer.render(scene, camera);
      };

      animationId = requestAnimationFrame(renderFrame);
      setState("ready");

      cleanup = () => {
        cancelAnimationFrame(animationId);
        resizeObserver.disconnect();
        geometry.dispose();
        material.dispose();
        glowMaterial.dispose();
        dotTexture.dispose();
        renderer.dispose();
      };
    } catch {
      if (!cancelled) setState("fallback");
    }
  };

  setState("loading");
  void init();

  return {
    update(computeConsumed, utilization) {
      pulseData = clamp(utilization);
      if (lastCompute !== null && computeConsumed !== lastCompute) sampleSignal += 1;
      lastCompute = computeConsumed;
    },
    destroy() {
      cancelled = true;
      cleanup();
    },
  };
}
