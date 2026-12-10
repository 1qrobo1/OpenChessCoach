import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIQUID_GLASS_PRESETS,
  computeLiquidLensGeometry,
  computeRoundedBoxSdf,
  isSoftwareWebGLRenderer,
  resolveLiquidGlassPreset
} from './liquid-glass-optics.js';

test('resolveLiquidGlassPreset switches lens to convex prism scrubbing preset', () => {
  const rest = resolveLiquidGlassPreset('lens', { scrubbing: false });
  const scrub = resolveLiquidGlassPreset('lens', { scrubbing: true });

  assert.equal(rest.profile, 'convex');
  assert.equal(rest.finish, 'classic');
  assert.equal(scrub.finish, 'prism');
  assert.ok(scrub.refraction > rest.refraction, 'scrubbing droplet should bend stronger than rest lens');
  assert.ok(scrub.dispersion > rest.dispersion, 'scrubbing droplet should intensify chromatic dispersion');
});

test('resolveLiquidGlassPreset disables chromatic dispersion under reduced motion', () => {
  const reduced = resolveLiquidGlassPreset('lens', { scrubbing: true, reducedMotion: true });
  assert.equal(reduced.dispersion, 0);
  assert.equal(reduced.material, 'auto');
});

test('resolveLiquidGlassPreset falls back to capsule for unknown variants and applies overrides', () => {
  const custom = resolveLiquidGlassPreset('unknown-variant', { overrides: { radius: 24 } });
  assert.equal(custom.radius, 24);
  assert.equal(custom.bezel, LIQUID_GLASS_PRESETS.capsule.bezel);
});

test('computeLiquidLensGeometry centers tabs and clamps scrub positions inside capsule slots', () => {
  const first = computeLiquidLensGeometry({ tabCount: 5, activeIndex: 0, scrubbing: false });
  assert.equal(first.centerPercent, 10);
  assert.ok(Math.abs(first.normalizedX - 0.1) < 1e-6);
  assert.equal(first.verticalInsetPx, 5);
  assert.equal(first.scaleX, 1);

  const clampedLeft = computeLiquidLensGeometry({ tabCount: 5, activeIndex: 2, scrubPercent: 0, scrubbing: true });
  assert.equal(clampedLeft.centerPercent, 10);
  assert.equal(clampedLeft.verticalInsetPx, -11);
  assert.ok(clampedLeft.scaleX > 1);

  const clampedRight = computeLiquidLensGeometry({ tabCount: 5, activeIndex: 2, scrubPercent: 100, scrubbing: true });
  assert.equal(clampedRight.centerPercent, 90);
});

test('isSoftwareWebGLRenderer detects SwiftShader and software rasterizers', () => {
  assert.equal(isSoftwareWebGLRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'), true);
  assert.equal(isSoftwareWebGLRenderer('llvmpipe (LLVM 15.0.7, 256 bits)'), true);
  assert.equal(isSoftwareWebGLRenderer('Apple M3 Pro'), false);
  assert.equal(isSoftwareWebGLRenderer(''), false);
});

test('computeRoundedBoxSdf returns negative inside, zero on boundary, positive outside', () => {
  assert.ok(computeRoundedBoxSdf(0, 0, 1.0, 0.25, 0.25) < 0);
  assert.ok(Math.abs(computeRoundedBoxSdf(1.0, 0, 1.0, 0.25, 0.25)) < 1e-6);
  assert.ok(Math.abs(computeRoundedBoxSdf(0, 0.25, 1.0, 0.25, 0.25)) < 1e-6);
  assert.ok(computeRoundedBoxSdf(1.2, 0.4, 1.0, 0.25, 0.25) > 0);
});
