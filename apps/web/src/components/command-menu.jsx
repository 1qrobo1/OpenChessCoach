import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useDragControls } from 'framer-motion';
import { Search, Settings, X } from 'lucide-react';
import { groupCommandPaletteResults } from '../state/command-palette.js';
import {
  SHEET_SPRING_TRANSITION,
  shouldDismissBottomSheet
} from '../utils/swipe-physics.js';
import {
  LANDSCAPE_DESKTOP_EVENT,
  LANDSCAPE_DESKTOP_KEY,
  MOBILE_IMMERSIVE_QUERY,
  MOBILE_LANDSCAPE_QUERY,
  ORIENTATION_LANDSCAPE_QUERY,
  readCurrentViewportState
} from '../state/immersive-layout.js';
import { PageIcon } from './topbar.jsx';

/**
 * Global Ctrl+K / Cmd+K Command Palette.
 *
 * - Desktop (> 768px or mobile landscape desktop mode): Centered overlay with keyboard navigation.
 * - Mobile (portrait <= 768px): Native-grade Framer Motion pull-to-dismiss bottom sheet
 *   with spring physics and top drag handle.
 */
export function CommandPalette({ open, onClose, onNavigate, onOpenSettings, ratingView = null, currentPath = '' }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [isMobile, setIsMobile] = useState(
    () => readCurrentViewportState().isMobileViewport
  );
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const dragControls = useDragControls();

  const groups = useMemo(() => groupCommandPaletteResults(query), [query]);
  const flat = useMemo(() => groups.flatMap((group) => group.items), [groups]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const queries = [
      window.matchMedia(MOBILE_IMMERSIVE_QUERY),
      window.matchMedia(MOBILE_LANDSCAPE_QUERY),
      window.matchMedia(ORIENTATION_LANDSCAPE_QUERY)
    ];
    const sync = () => setIsMobile(readCurrentViewportState().isMobileViewport);
    const onStorage = (event) => { if (event.key === LANDSCAPE_DESKTOP_KEY) sync(); };
    sync();
    queries.forEach((mql) => mql.addEventListener('change', sync));
    window.addEventListener(LANDSCAPE_DESKTOP_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      queries.forEach((mql) => mql.removeEventListener('change', sync));
      window.removeEventListener(LANDSCAPE_DESKTOP_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    setQuery('');
    setActive(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const choose = (entry) => {
    if (!entry) return;
    onClose();
    onNavigate(entry.path);
  };

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => (flat.length ? (index + 1) % flat.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => (flat.length ? (index - 1 + flat.length) % flat.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(flat[active]);
    } else if (event.key === 'Tab') {
      const dialog = inputRef.current?.closest('.occ-palette');
      const focusable = dialog ? [...dialog.querySelectorAll('input, button')] : [];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };

  let optionIndex = -1;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="occ-palette-backdrop"
          data-testid="command-palette-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
        >
          <motion.section
            className={`occ-palette${isMobile ? ' is-mobile-sheet' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-label="Command Palette"
            data-testid="command-palette"
            data-presentation={isMobile ? 'bottom-sheet' : 'modal'}
            onKeyDown={onKeyDown}
            initial={isMobile ? { y: '100%' } : { opacity: 0, y: -12, scale: 0.98 }}
            animate={isMobile ? { y: 0 } : { opacity: 1, y: 0, scale: 1 }}
            exit={isMobile ? { y: '100%' } : { opacity: 0, y: -8, scale: 0.98 }}
            transition={SHEET_SPRING_TRANSITION}
            drag={isMobile ? 'y' : false}
            dragControls={dragControls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.05, bottom: 0.45 }}
            onDragEnd={(_, info) => {
              if (isMobile && shouldDismissBottomSheet({ offsetY: info.offset.y, velocityY: info.velocity.y })) {
                onClose();
              }
            }}
          >
            {isMobile && (
              <>
                <div
                  className="occ-palette-drag-zone"
                  data-testid="command-palette-drag-handle"
                  aria-label="Pull down to dismiss Spotlight"
                  onPointerDown={(event) => dragControls.start(event)}
                >
                  <span className="occ-palette-drag-pill" aria-hidden="true" />
                </div>
                <div className="occ-palette-mobile-head">
                  <div>
                    <strong>Spotlight &amp; Workspace</strong>
                    {ratingView?.label && <span className="occ-palette-mobile-meta">{ratingView.label}</span>}
                  </div>
                  <div className="occ-palette-mobile-actions">
                    {onOpenSettings && (
                      <button
                        type="button"
                        className="occ-palette-mobile-btn"
                        aria-label="Open Settings"
                        onClick={() => { onClose(); onOpenSettings(); }}
                      >
                        <Settings size={15} aria-hidden="true" />
                        <span>Settings</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="occ-palette-mobile-close"
                      aria-label="Close Spotlight"
                      onClick={onClose}
                    >
                      <X size={17} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </>
            )}

            <div className="occ-palette-field">
              <Search size={18} aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls="occ-palette-results"
                aria-autocomplete="list"
                aria-activedescendant={flat[active] ? `occ-option-${flat[active].id}` : undefined}
                aria-label="Search modules, training, or database"
                placeholder="Type a module or chess keyword (guess, clock, mate, structure)…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <kbd className="occ-kbd">esc</kbd>
            </div>

            <div className="occ-palette-results" id="occ-palette-results" role="listbox" aria-label="Command directory" ref={listRef}>
              {flat.length === 0 && (
                <p className="occ-palette-empty">
                  No module matches “{query.trim()}”. Try keywords like guess, clock, mate, tactics, blindfold, or structure.
                </p>
              )}
              {groups.map((group) => (
                <div className="occ-palette-group" key={group.name} role="group" aria-label={group.name}>
                  <div className="occ-palette-group-header" aria-hidden="true">
                    {group.name}
                  </div>
                  {group.items.map((entry) => {
                    optionIndex += 1;
                    const itemIndex = optionIndex;
                    const isActive = itemIndex === active;
                    const isCurrent = currentPath === entry.path;
                    return (
                      <div
                        id={`occ-option-${entry.id}`}
                        key={`${entry.group}-${entry.id}`}
                        role="option"
                        aria-selected={isActive}
                        data-active={isActive || undefined}
                        data-route={entry.path}
                        className={`occ-palette-row${isActive ? ' is-active' : ''}${isCurrent ? ' is-current' : ''}`}
                        onPointerEnter={() => setActive(itemIndex)}
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => choose(entry)}
                      >
                        <PageIcon name={entry.icon} size={16} />
                        <div className="occ-palette-copy">
                          <span className="occ-palette-label">{entry.title}</span>
                          <span className="occ-palette-subtitle">{entry.subtitle}</span>
                        </div>
                        <span className="occ-palette-path">{entry.path}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            <footer className="occ-palette-foot">
              <span><kbd className="occ-kbd">↑</kbd><kbd className="occ-kbd">↓</kbd> navigate</span>
              <span><kbd className="occ-kbd">↵</kbd> open route</span>
              <span><kbd className="occ-kbd">esc</kbd> close</span>
            </footer>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export const CommandMenu = CommandPalette;
