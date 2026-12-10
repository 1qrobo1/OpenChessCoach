import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { Menu } from 'lucide-react';
import {
  MOBILE_PRIMARY_TABS,
  resolveMobileActiveTab
} from '../state/mobile-nav.js';
import { PageIcon } from './topbar.jsx';
import { computeTabScrubIndex } from '../utils/apple-gestures.js';
import { computeLiquidLensGeometry } from '../utils/liquid-glass-optics.js';
import { LiquidGlassShaderOverlay, LiquidGlassSurface } from './LiquidGlassSurface.jsx';
import { UI_STYLE_EVENT } from '../state/ui-styles.js';

const TAB_COUNT = MOBILE_PRIMARY_TABS.length + 1;

function readDocumentDarkTone() {
  if (typeof document === 'undefined') return true;
  return document.documentElement.dataset.uiTone !== 'light';
}

function readReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function MobileBottomNav({ section, searchOpen = false, onNavigate, onOpenSearch }) {
  const [scrubIndex, setScrubIndex] = useState(null);
  const [scrubPercent, setScrubPercent] = useState(null);
  const [isDarkTone, setIsDarkTone] = useState(readDocumentDarkTone);
  const [reducedMotion, setReducedMotion] = useState(readReducedMotion);

  const activeTab = resolveMobileActiveTab(section);
  const tabbarRef = useRef(null);
  const lensRef = useRef(null);
  const scrubRef = useRef(null);
  const suppressClickRef = useRef(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    const syncTone = () => setIsDarkTone(readDocumentDarkTone());
    window.addEventListener(UI_STYLE_EVENT, syncTone);
    return () => window.removeEventListener(UI_STYLE_EVENT, syncTone);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const baseActiveIndex = useMemo(() => {
    if (searchOpen || activeTab === 'more') return MOBILE_PRIMARY_TABS.length;
    const idx = MOBILE_PRIMARY_TABS.findIndex((t) => t.id === activeTab);
    return idx >= 0 ? idx : 0;
  }, [activeTab, searchOpen]);

  const isScrubbing = scrubIndex !== null;
  const visualActiveIndex = isScrubbing ? scrubIndex : baseActiveIndex;

  const lensGeometry = useMemo(
    () => computeLiquidLensGeometry({
      tabCount: TAB_COUNT,
      activeIndex: visualActiveIndex,
      scrubPercent,
      scrubbing: isScrubbing
    }),
    [visualActiveIndex, scrubPercent, isScrubbing]
  );

  // Initialize GSAP transform baseline for the LiquiGlass droplet lens
  useLayoutEffect(() => {
    const lensEl = lensRef.current;
    if (!lensEl) return undefined;
    const ctx = gsap.context(() => {
      gsap.set(lensEl, {
        left: `${lensGeometry.centerPercent}%`,
        xPercent: -50,
        top: 5,
        bottom: 5,
        scaleX: 1,
        scaleY: 1
      });
    }, tabbarRef);
    mountedRef.current = true;
    return () => {
      ctx.revert();
    };
  }, [reducedMotion]);

  // Animate lens X position via GSAP (responsive power2.out while scrubbing, elastic spring on snap)
  useEffect(() => {
    const lensEl = lensRef.current;
    if (!lensEl || !mountedRef.current) return;
    if (reducedMotion) {
      gsap.set(lensEl, { left: `${lensGeometry.centerPercent}%` });
      return;
    }
    gsap.to(lensEl, {
      left: `${lensGeometry.centerPercent}%`,
      duration: isScrubbing ? 0.075 : 0.46,
      ease: isScrubbing ? 'power2.out' : 'elastic.out(1, 0.72)',
      overwrite: 'auto'
    });
  }, [lensGeometry.centerPercent, isScrubbing, reducedMotion]);

  // Animate organic droplet swell & capsule lift with GSAP physics when scrubbing toggles
  useEffect(() => {
    const lensEl = lensRef.current;
    const barEl = tabbarRef.current;
    if (!lensEl || !barEl) return;
    if (reducedMotion) {
      gsap.set(lensEl, {
        top: lensGeometry.verticalInsetPx,
        bottom: lensGeometry.verticalInsetPx,
        scaleX: lensGeometry.scaleX,
        scaleY: lensGeometry.scaleY
      });
      gsap.set(barEl, { scale: isScrubbing ? 1.012 : 1 });
      return;
    }
    gsap.to(lensEl, {
      top: lensGeometry.verticalInsetPx,
      bottom: lensGeometry.verticalInsetPx,
      scaleX: lensGeometry.scaleX,
      scaleY: lensGeometry.scaleY,
      duration: isScrubbing ? 0.28 : 0.42,
      ease: isScrubbing ? 'back.out(1.6)' : 'elastic.out(1, 0.72)',
      overwrite: 'auto'
    });
    gsap.to(barEl, {
      scale: isScrubbing ? 1.014 : 1,
      duration: 0.28,
      ease: 'power3.out',
      overwrite: 'auto'
    });
  }, [isScrubbing, lensGeometry.verticalInsetPx, lensGeometry.scaleX, lensGeometry.scaleY, reducedMotion]);

  const commitTabIndex = (index) => {
    if (index === MOBILE_PRIMARY_TABS.length) {
      onOpenSearch?.();
      return;
    }
    const target = MOBILE_PRIMARY_TABS[index];
    if (target) onNavigate(target.id);
  };

  const handleTabbarPointerDown = (event) => {
    if (event.button > 0) return;
    const bar = tabbarRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    scrubRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      rectLeft: rect.left,
      rectWidth: rect.width,
      mode: null,
      lastIndex: baseActiveIndex
    };
  };

  // Horizontal liquid-lens scrub only (no pull-up gesture for More; Spotlight is pull-down or tapping More)
  const handleTabbarPointerMove = (event) => {
    const state = scrubRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (!state.mode) {
      if (Math.abs(dx) > 8 && Math.abs(dx) >= Math.abs(dy)) {
        state.mode = 'scrub';
        try { tabbarRef.current?.setPointerCapture?.(event.pointerId); } catch (_err) { /* ignore */ }
      } else {
        return;
      }
    }
    if (state.mode === 'scrub') {
      const nextIdx = computeTabScrubIndex({
        clientX: event.clientX,
        rectLeft: state.rectLeft,
        rectWidth: state.rectWidth,
        tabCount: TAB_COUNT
      });
      const rawPct = state.rectWidth > 0
        ? ((event.clientX - state.rectLeft) / state.rectWidth) * 100
        : ((nextIdx + 0.5) / TAB_COUNT) * 100;
      const clampedPct = Math.max(
        lensGeometry.halfSlotPercent,
        Math.min(100 - lensGeometry.halfSlotPercent, rawPct)
      );
      state.lastIndex = nextIdx;
      setScrubIndex(nextIdx);
      setScrubPercent(clampedPct);
    }
  };

  const handleTabbarPointerEnd = (event, cancelled = false) => {
    const state = scrubRef.current;
    scrubRef.current = null;
    if (!state || state.mode !== 'scrub') {
      setScrubIndex(null);
      setScrubPercent(null);
      return;
    }
    try {
      if (event && tabbarRef.current?.hasPointerCapture?.(event.pointerId)) {
        tabbarRef.current.releasePointerCapture(event.pointerId);
      }
    } catch (_err) { /* ignore */ }
    setScrubIndex(null);
    setScrubPercent(null);
    suppressClickRef.current = true;
    window.setTimeout(() => { suppressClickRef.current = false; }, 120);
    if (!cancelled) {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(8); } catch (_err) { /* ignore */ }
      }
      commitTabIndex(state.lastIndex);
    }
  };

  return (
    <LiquidGlassSurface
      ref={tabbarRef}
      variant="capsule"
      reducedMotion={reducedMotion}
      role="navigation"
      aria-label="Mobile navigation"
      className={`occ-mobile-tabbar${isScrubbing ? ' is-scrubbing' : ''}`}
      contentClassName="occ-mobile-tabbar-content"
      data-testid="mobile-bottom-nav"
      style={{
        '--active-index': visualActiveIndex,
        '--lens-x': `${lensGeometry.centerPercent.toFixed(2)}%`
      }}
      onPointerDown={handleTabbarPointerDown}
      onPointerMove={handleTabbarPointerMove}
      onPointerUp={(event) => handleTabbarPointerEnd(event, false)}
      onPointerCancel={(event) => handleTabbarPointerEnd(event, true)}
    >
      <LiquidGlassShaderOverlay
        lensX={lensGeometry.normalizedX}
        scrubbing={isScrubbing}
        isDark={isDarkTone}
      />

      <LiquidGlassSurface
        ref={lensRef}
        variant="lens"
        scrubbing={isScrubbing}
        reducedMotion={reducedMotion}
        className={`occ-mobile-tab-lens${isScrubbing ? ' is-scrubbing' : ''}`}
        data-testid="mobile-tab-lens"
        aria-hidden="true"
      />

      <div className="occ-mobile-tabbar-grid">
        {MOBILE_PRIMARY_TABS.map((tab, index) => {
          const isActive = isScrubbing ? scrubIndex === index : (activeTab === tab.id && !searchOpen);
          return (
            <button
              key={tab.id}
              type="button"
              className={`occ-mobile-tab${isActive ? ' is-active' : ''}`}
              data-testid={`mobile-tab-${tab.id}`}
              aria-current={activeTab === tab.id && !searchOpen ? 'page' : undefined}
              onClick={() => {
                if (suppressClickRef.current) return;
                onNavigate(tab.id);
              }}
            >
              <PageIcon name={tab.icon} size={20} strokeWidth={1.85} />
              <span>{tab.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          className={`occ-mobile-tab${(isScrubbing ? scrubIndex === MOBILE_PRIMARY_TABS.length : (searchOpen || activeTab === 'more')) ? ' is-active' : ''}`}
          data-testid="mobile-tab-more"
          aria-expanded={searchOpen}
          aria-controls="occ-palette-results"
          onClick={() => {
            if (suppressClickRef.current) return;
            onOpenSearch?.();
          }}
        >
          <Menu size={20} strokeWidth={1.85} aria-hidden="true" />
          <span>More</span>
        </button>
      </div>
    </LiquidGlassSurface>
  );
}
