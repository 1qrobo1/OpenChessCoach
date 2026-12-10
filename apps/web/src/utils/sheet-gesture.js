import { useCallback, useEffect, useRef } from 'react';

const DRAG_SLOP_PX = 6;
const DISMISS_VELOCITY_PX_PER_MS = 0.55;
const DISMISS_MIN_FLICK_PX = 24;
const DEFAULT_MAX_RUBBER_PULL = 34;

/**
 * Hyperbolic rubber-band resistance for pulling a bottom sheet past its open rest point.
 * Downward drags (deltaY >= 0) track 1:1 with the pointer.
 */
export function rubberBandOffset(deltaY, maxPull = DEFAULT_MAX_RUBBER_PULL) {
  if (!Number.isFinite(deltaY) || deltaY >= 0) return Math.max(0, deltaY || 0);
  const abs = Math.abs(deltaY);
  const limit = Math.max(1, maxPull);
  return -((abs * limit) / (abs + limit));
}

/**
 * Decide whether releasing a dragged bottom sheet should dismiss it or snap back.
 * Considers both drag distance (proportional to sheet height, capped at 120px)
 * and downward flick velocity.
 */
export function shouldDismissSheet({ offsetY, velocityY, sheetHeight }) {
  if (!Number.isFinite(offsetY) || offsetY <= 0) return false;
  const height = Number.isFinite(sheetHeight) && sheetHeight > 0 ? sheetHeight : 360;
  const distanceThreshold = Math.min(120, Math.max(72, height * 0.28));
  if (offsetY >= distanceThreshold) return true;
  if (Number.isFinite(velocityY) && velocityY >= DISMISS_VELOCITY_PX_PER_MS && offsetY >= DISMISS_MIN_FLICK_PX) {
    return true;
  }
  return false;
}

/**
 * Compute dimmed backdrop opacity ratio [0.12, 1] directly from sheet drag offset.
 */
export function computeBackdropOpacity(offsetY, sheetHeight) {
  if (!Number.isFinite(offsetY) || offsetY <= 0) return 1;
  const height = Number.isFinite(sheetHeight) && sheetHeight > 0 ? sheetHeight : 360;
  const progress = Math.min(1, offsetY / height);
  return Number(Math.max(0.12, 1 - progress * 0.88).toFixed(3));
}

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Direct-manipulation swipe-to-dismiss hook for bottom sheets.
 * Writes directly to DOM refs during pointermove (no React state per frame).
 */
export function useSheetSwipeDismiss({ onClose, sheetRef, backdropRef, scrollRef }) {
  const dragRef = useRef(null);
  const timerRef = useRef(null);

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  const clearInlineStyles = useCallback(() => {
    const sheet = sheetRef.current;
    const backdrop = backdropRef?.current;
    if (sheet) {
      sheet.style.transition = '';
      sheet.style.transform = '';
      sheet.classList.remove('is-dragging');
    }
    if (backdrop) {
      backdrop.style.transition = '';
      backdrop.style.opacity = '';
    }
  }, [sheetRef, backdropRef]);

  const onPointerDown = useCallback((event) => {
    if (event.button > 0) return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    if (event.target.closest('button, a, input, select, textarea')) return;

    const scroller = scrollRef?.current;
    const inScroller = scroller && scroller.contains(event.target);
    if (inScroller && scroller.scrollTop > 0) return;

    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastY: event.clientY,
      lastTime: performance.now(),
      velocityY: 0,
      offsetY: 0,
      active: false,
      inScroller: Boolean(inScroller),
      sheetHeight: sheet.getBoundingClientRect().height || 360,
    };
  }, [sheetRef, scrollRef]);

  const onPointerMove = useCallback((event) => {
    const drag = dragRef.current;
    const sheet = sheetRef.current;
    if (!drag || !sheet || drag.pointerId !== event.pointerId) return;

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;

    if (!drag.active) {
      if (Math.hypot(dx, dy) < DRAG_SLOP_PX) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        dragRef.current = null;
        return;
      }
      if (drag.inScroller && dy < 0) {
        dragRef.current = null;
        return;
      }
      drag.active = true;
      sheet.classList.add('is-dragging');
      sheet.style.transition = 'none';
      if (backdropRef?.current) backdropRef.current.style.transition = 'none';
      try {
        sheet.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or unsupported pointer capture
      }
    }

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    drag.velocityY = (event.clientY - drag.lastY) / dt;
    drag.lastY = event.clientY;
    drag.lastTime = now;

    const offsetY = rubberBandOffset(dy);
    drag.offsetY = offsetY;
    sheet.style.transform = `translate3d(0, ${offsetY}px, 0)`;

    const backdrop = backdropRef?.current;
    if (backdrop) {
      backdrop.style.opacity = String(computeBackdropOpacity(offsetY, drag.sheetHeight));
    }
  }, [sheetRef, backdropRef]);

  const finishDrag = useCallback((event, cancelled = false) => {
    const drag = dragRef.current;
    const sheet = sheetRef.current;
    dragRef.current = null;
    if (!drag || !sheet || !drag.active) return;

    try {
      if (event && sheet.hasPointerCapture?.(event.pointerId)) {
        sheet.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release errors on detached pointers
    }

    sheet.classList.remove('is-dragging');
    const backdrop = backdropRef?.current;
    const reduced = prefersReducedMotion();
    const dismiss = !cancelled && shouldDismissSheet({
      offsetY: drag.offsetY,
      velocityY: drag.velocityY,
      sheetHeight: drag.sheetHeight,
    });

    if (dismiss) {
      if (reduced) {
        clearInlineStyles();
        onClose();
        return;
      }
      sheet.style.transition = 'transform 220ms var(--occ-ease-drawer, cubic-bezier(.32, .72, 0, 1))';
      sheet.style.transform = 'translate3d(0, 100%, 0)';
      if (backdrop) {
        backdrop.style.transition = 'opacity 180ms var(--occ-ease-out, cubic-bezier(.23, 1, .32, 1))';
        backdrop.style.opacity = '0';
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        clearInlineStyles();
        onClose();
      }, 220);
      return;
    }

    if (reduced) {
      clearInlineStyles();
      return;
    }
    sheet.style.transition = 'transform 260ms var(--occ-ease-drawer, cubic-bezier(.32, .72, 0, 1))';
    sheet.style.transform = 'translate3d(0, 0, 0)';
    if (backdrop) {
      backdrop.style.transition = 'opacity 200ms var(--occ-ease-out, cubic-bezier(.23, 1, .32, 1))';
      backdrop.style.opacity = '1';
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      clearInlineStyles();
    }, 260);
  }, [sheetRef, backdropRef, onClose, clearInlineStyles]);

  const onPointerUp = useCallback((event) => finishDrag(event, false), [finishDrag]);
  const onPointerCancel = useCallback((event) => finishDrag(event, true), [finishDrag]);

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel };
}
