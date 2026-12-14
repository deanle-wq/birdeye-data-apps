function clampUnit(value) {
  return Math.max(0, Math.min(1, value));
}

/**
 * Convert one CU utilization sample into a short, event-driven heartbeat burst.
 * The logo still pulses only when the consumed-CU value changes.
 *
 * @param {number} utilization
 */
export function getHeartbeatProfile(utilization) {
  const intensity = clampUnit(utilization);
  const beatCount = Math.min(4, Math.max(1, Math.ceil(intensity * 4)));

  return {
    beatCount,
    durationMs: 760 + intensity * 520,
    dustTravel: 4 + intensity * 13,
    intensity,
    intensityLabel:
      beatCount === 1
        ? "light"
        : beatCount === 2
          ? "steady"
          : beatCount === 3
            ? "high"
            : "peak",
    peakGlow: 0.07 + intensity * 0.11,
    pointLift: 0.12 + intensity * 0.22,
    strength: 0.035 + Math.pow(intensity, 0.85) * 0.1,
  };
}

/**
 * Sample the burst waveform at normalized progress from 0 to 1.
 *
 * @param {number} progress
 * @param {ReturnType<typeof getHeartbeatProfile>} profile
 */
export function sampleHeartbeat(progress, profile) {
  if (progress < 0 || progress > 1) return 0;

  const width = 0.062 - profile.intensity * 0.018;
  const echoDelay = 0.09 - profile.intensity * 0.025;
  const echoWeight = 0.26 + profile.intensity * 0.2;
  let signal = 0;

  for (let beatIndex = 0; beatIndex < profile.beatCount; beatIndex += 1) {
    const center =
      profile.beatCount === 1
        ? 0.22
        : 0.15 + (beatIndex * 0.65) / (profile.beatCount - 1);
    const primary = Math.exp(-Math.pow((progress - center) / width, 2));
    const echo = Math.exp(
      -Math.pow((progress - center - echoDelay) / (width * 0.78), 2),
    );
    signal += primary + echo * echoWeight;
  }

  return Math.min(1, signal);
}
