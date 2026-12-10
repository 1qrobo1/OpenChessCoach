// Pure optical parameters, SDF geometry math, and software-WebGL detection
// powering our @liqui-design/glass, GSAP, and React Three Fiber Liquid Glass chrome.

export const LIQUID_GLASS_PRESETS = Object.freeze({
  capsule: Object.freeze({
    material: 'auto',
    profile: 'squircle',
    finish: 'classic',
    corner: 'round',
    radius: 31,
    refraction: 52,
    bezel: 18,
    blur: 4.5,
    dispersion: 0.16,
    specular: 0.96,
    frost: 0.18,
    saturation: 1.9,
    elevated: true,
    hairline: 0.34,
    brightness: 1.05
  }),
  lens: Object.freeze({
    material: 'auto',
    profile: 'convex',
    finish: 'classic',
    corner: 'round',
    radius: 26,
    refraction: 44,
    bezel: 14,
    blur: 1.5,
    dispersion: 0.12,
    specular: 0.92,
    frost: 0.14,
    saturation: 1.85,
    elevated: false,
    hairline: 0.42,
    brightness: 1.08
  }),
  lensScrubbing: Object.freeze({
    material: 'auto',
    profile: 'convex',
    finish: 'prism',
    corner: 'round',
    radius: 36,
    refraction: 86,
    bezel: 22,
    blur: 1.2,
    dispersion: 0.46,
    specular: 1.0,
    frost: 0.06,
    saturation: 2.15,
    elevated: true,
    lightAngle: -28,
    hairline: 0.56,
    brightness: 1.14
  }),
  pill: Object.freeze({
    material: 'auto',
    profile: 'squircle',
    finish: 'classic',
    corner: 'round',
    radius: 22,
    refraction: 40,
    bezel: 14,
    blur: 4,
    dispersion: 0.1,
    specular: 0.9,
    frost: 0.22,
    saturation: 1.8,
    elevated: true,
    hairline: 0.32,
    brightness: 1.04
  }),
  gesturePill: Object.freeze({
    material: 'auto',
    profile: 'convex',
    finish: 'prism',
    corner: 'round',
    radius: 23,
    refraction: 58,
    bezel: 16,
    blur: 3.5,
    dispersion: 0.28,
    specular: 0.98,
    frost: 0.18,
    saturation: 1.95,
    elevated: true,
    lightAngle: -24,
    hairline: 0.45,
    brightness: 1.08
  }),
  sheet: Object.freeze({
    material: 'auto',
    profile: 'squircle',
    finish: 'classic',
    corner: 'squircle',
    radius: 30,
    refraction: 58,
    bezel: 24,
    blur: 10,
    dispersion: 0.08,
    specular: 0.88,
    frost: 0.58,
    saturation: 1.85,
    elevated: true,
    hairline: 0.3,
    brightness: 1.02
  })
});

export function resolveLiquidGlassPreset(variant = 'capsule', options = {}) {
  const { scrubbing = false, reducedMotion = false, overrides = null } = options || {};
  const effectiveVariant = variant === 'lens' && scrubbing ? 'lensScrubbing' : variant;
  const base = LIQUID_GLASS_PRESETS[effectiveVariant] || LIQUID_GLASS_PRESETS.capsule;
  const merged = overrides ? { ...base, ...overrides } : { ...base };
  if (reducedMotion) {
    merged.dispersion = 0;
  }
  return merged;
}

export function computeLiquidLensGeometry({
  tabCount = 5,
  activeIndex = 0,
  scrubPercent = null,
  scrubbing = false
} = {}) {
  const safeCount = Math.max(1, Math.floor(Number(tabCount) || 5));
  const clampedIndex = Math.max(0, Math.min(safeCount - 1, Math.floor(Number(activeIndex) || 0)));
  const halfSlotPercent = 50 / safeCount;
  const rawCenter = scrubPercent !== null && Number.isFinite(Number(scrubPercent))
    ? Number(scrubPercent)
    : ((clampedIndex + 0.5) / safeCount) * 100;
  const centerPercent = Math.max(halfSlotPercent, Math.min(100 - halfSlotPercent, rawCenter));
  const normalizedX = centerPercent / 100;
  return {
    centerPercent,
    normalizedX,
    halfSlotPercent,
    verticalInsetPx: scrubbing ? -11 : 5,
    scaleX: scrubbing ? 1.16 : 1,
    scaleY: scrubbing ? 1.04 : 1,
    dispersionStrength: scrubbing ? 1.0 : 0.28
  };
}

const SOFTWARE_GL_PATTERN = /SwiftShader|llvmpipe|softpipe|Software|Basic Render|Mesa OffScreen/i;

export function isSoftwareWebGLRenderer(rendererString) {
  if (!rendererString || typeof rendererString !== 'string') return false;
  return SOFTWARE_GL_PATTERN.test(rendererString);
}

/**
 * Signed distance field for a 2D rounded rectangle / capsule centered at (0, 0).
 * Mirrors the GLSL sdRoundedBox() used in the R3F LiquidGlassShaderOverlay
 * (following dashersw/liquid-glass-js shape-aware SDF refraction geometry).
 */
export function computeRoundedBoxSdf(px, py, halfW, halfH, radius) {
  const r = Math.max(0, Math.min(radius, halfW, halfH));
  const qx = Math.abs(px) - (halfW - r);
  const qy = Math.abs(py) - (halfH - r);
  const outX = Math.max(qx, 0);
  const outY = Math.max(qy, 0);
  const outside = Math.hypot(outX, outY);
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}
