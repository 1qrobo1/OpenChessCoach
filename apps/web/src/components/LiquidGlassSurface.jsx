import React, { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { LiquiGlass } from '@liqui-design/glass';
import { Canvas, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import {
  isSoftwareWebGLRenderer,
  resolveLiquidGlassPreset
} from '../utils/liquid-glass-optics.js';

/**
 * Library-backed Liquid Glass surface built on @liqui-design/glass (LiquiGlass).
 * Provides real SVG feDisplacementMap edge refraction, canvas-baked surface-normal
 * specular rims, and optional prismatic chromatic dispersion.
 */
export const LiquidGlassSurface = forwardRef(function LiquidGlassSurface(
  {
    variant = 'capsule',
    scrubbing = false,
    reducedMotion = false,
    optics = null,
    className = '',
    contentClassName = '',
    children,
    ...rest
  },
  ref
) {
  const preset = useMemo(
    () => resolveLiquidGlassPreset(variant, { scrubbing, reducedMotion, overrides: optics }),
    [variant, scrubbing, reducedMotion, optics]
  );

  return (
    <LiquiGlass
      ref={ref}
      material={preset.material}
      profile={preset.profile}
      finish={preset.finish}
      corner={preset.corner}
      radius={preset.radius}
      refraction={preset.refraction}
      bezel={preset.bezel}
      blur={preset.blur}
      dispersion={preset.dispersion}
      specular={preset.specular}
      frost={preset.frost}
      saturation={preset.saturation}
      elevated={preset.elevated}
      lightAngle={preset.lightAngle}
      hairline={preset.hairline}
      brightness={preset.brightness}
      className={className}
      contentClassName={contentClassName}
      {...rest}
    >
      {children}
    </LiquiGlass>
  );
});

// Shape-aware SDF Liquid Glass Fresnel & chromatic rim-refraction shader
// (adapted from dashersw/liquid-glass-js rounded-capsule SDF + Snell rim optics).
const LIQUID_GLASS_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const LIQUID_GLASS_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;

  uniform float uAspect;
  uniform float uLensX;
  uniform float uScrub;
  uniform float uDark;

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }

  vec2 sdfNormal(vec2 p, vec2 b, float r) {
    vec2 e = vec2(0.0025, 0.0);
    float dx = sdRoundedBox(p + e.xy, b, r) - sdRoundedBox(p - e.xy, b, r);
    float dy = sdRoundedBox(p + e.yx, b, r) - sdRoundedBox(p - e.yx, b, r);
    return normalize(vec2(dx, dy) + vec2(1e-5));
  }

  void main() {
    // Aspect-corrected coordinates in [-uAspect, uAspect] x [-1, 1]
    vec2 p = vec2((vUv.x * 2.0 - 1.0) * uAspect, vUv.y * 2.0 - 1.0);
    vec2 halfSize = vec2(uAspect - 0.02, 0.96);
    float radius = min(halfSize.x, halfSize.y);

    float d = sdRoundedBox(p, halfSize, radius);
    if (d > 0.02) {
      discard;
    }

    // Exact SDF surface normal along the curved glass bevel
    vec2 n = sdfNormal(p, halfSize, radius);
    float bezelWidth = mix(0.24, 0.34, uScrub);
    float edgeMask = 1.0 - smoothstep(-bezelWidth, 0.0, d);
    float rimMask = smoothstep(-bezelWidth, -0.01, d) * (1.0 - smoothstep(-0.01, 0.015, d));

    // Lens-local caustic field tracking the active / scrubbing droplet
    float lensCenterX = (uLensX * 2.0 - 1.0) * uAspect;
    vec2 lp = vec2(p.x - lensCenterX, p.y);
    vec2 lensHalf = vec2(mix(0.82, 1.06, uScrub), mix(0.84, 0.96, uScrub));
    float ld = sdRoundedBox(lp, lensHalf, min(lensHalf.x, lensHalf.y));
    float lensRim = smoothstep(-0.34, -0.015, ld) * (1.0 - smoothstep(-0.015, 0.08, ld));
    float lensCore = 1.0 - smoothstep(-0.06, 0.25, ld);

    // Dual-axis Apple key light + bottom bounce catchlight
    vec2 keyLight = normalize(vec2(-0.28, 0.96));
    vec2 bounceLight = normalize(vec2(0.18, -0.98));
    float keySpec = pow(max(dot(n, keyLight), 0.0), 3.0);
    float bounceSpec = pow(max(dot(n, bounceLight), 0.0), 4.0) * 0.42;

    // Fresnel refraction & prismatic RGB chromatic dispersion around the droplet rim
    float fresnel = pow(clamp(1.0 - abs(d) / max(bezelWidth, 0.01), 0.0, 1.0), 2.4);
    float prismWeight = mix(0.18, 0.82, uScrub) * (lensRim * 1.15 + rimMask * 0.45);
    vec3 prismColor = vec3(
      smoothstep(-0.6, 0.7, -lp.x) * 0.34 + 0.56,
      0.84,
      smoothstep(-0.6, 0.7, lp.x) * 0.42 + 0.58
    );

    // Subtle specular sheen in dark vs light mode
    vec3 baseRim = mix(vec3(0.92, 0.96, 1.0), vec3(1.0, 1.0, 1.0), uDark);
    vec3 rgb = baseRim * (keySpec * 0.65 + bounceSpec + fresnel * 0.25);
    rgb = mix(rgb, prismColor, clamp(prismWeight, 0.0, 0.78));

    // Gentle top glass dome highlight across the active lens
    float domeSheen = lensCore * smoothstep(0.05, 0.92, vUv.y) * mix(0.08, 0.22, uScrub);
    rgb += vec3(1.0) * domeSheen;

    float alpha =
      rimMask * mix(0.24, 0.42, uDark) * (0.45 + keySpec * 0.75 + bounceSpec) +
      lensRim * mix(0.18, 0.44, uScrub) +
      domeSheen +
      edgeMask * 0.015;

    gl_FragColor = vec4(rgb, clamp(alpha, 0.0, 0.62));
  }
`;

function LiquidGlassShaderPlane({ lensX, scrubbing, isDark }) {
  const { size, invalidate } = useThree();
  const materialRef = useRef(null);

  const geometry = useMemo(() => new THREE.PlaneGeometry(2, 2), []);
  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: LIQUID_GLASS_VERTEX_SHADER,
    fragmentShader: LIQUID_GLASS_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uAspect: { value: 5.5 },
      uLensX: { value: 0.1 },
      uScrub: { value: 0.0 },
      uDark: { value: 1.0 }
    }
  }), []);

  useEffect(() => {
    materialRef.current = material;
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  useEffect(() => {
    const mat = materialRef.current;
    if (!mat) return;
    const aspect = size.height > 0 ? size.width / size.height : 5.5;
    mat.uniforms.uAspect.value = aspect;
    mat.uniforms.uLensX.value = lensX;
    mat.uniforms.uScrub.value = scrubbing ? 1.0 : 0.0;
    mat.uniforms.uDark.value = isDark ? 1.0 : 0.0;
    invalidate();
  }, [size.width, size.height, lensX, scrubbing, isDark, invalidate]);

  return <mesh geometry={geometry} material={material} frustumCulled={false} />;
}

class ShaderCanvasBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * On-demand React Three Fiber WebGL optical rim & chromatic refraction layer.
 * Uses frameloop="demand" and software-WebGL detection so it never loops when idle.
 */
export function LiquidGlassShaderOverlay({
  lensX = 0.1,
  scrubbing = false,
  isDark = true,
  className = ''
}) {
  const [softwareGl, setSoftwareGl] = useState(false);

  const dpr = useMemo(() => {
    if (softwareGl || typeof window === 'undefined') return 1;
    return Math.min(window.devicePixelRatio || 1, 2);
  }, [softwareGl]);

  const handleCreated = ({ gl }) => {
    try {
      const ctx = gl.getContext();
      const debugInfo = ctx?.getExtension?.('WEBGL_debug_renderer_info');
      const renderer = debugInfo
        ? ctx.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
        : ctx?.getParameter?.(ctx.RENDERER);
      if (isSoftwareWebGLRenderer(String(renderer || ''))) {
        setSoftwareGl(true);
      }
    } catch (_err) {
      // Ignore WebGL debug info restrictions
    }
  };

  return (
    <ShaderCanvasBoundary>
      <div
        className={`occ-liquid-r3f-layer${className ? ` ${className}` : ''}`}
        data-testid="liquid-glass-r3f-layer"
        aria-hidden="true"
      >
        <Canvas
          frameloop="demand"
          dpr={dpr}
          orthographic
          camera={{ position: [0, 0, 1], zoom: 1 }}
          gl={{
            alpha: true,
            antialias: !softwareGl,
            depth: false,
            stencil: false,
            powerPreference: 'high-performance',
            preserveDrawingBuffer: false
          }}
          onCreated={handleCreated}
          style={{ width: '100%', height: '100%', pointerEvents: 'none', display: 'block' }}
        >
          <LiquidGlassShaderPlane lensX={lensX} scrubbing={scrubbing} isDark={isDark} />
        </Canvas>
      </div>
    </ShaderCanvasBoundary>
  );
}
