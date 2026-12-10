import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, BarChart3, BookOpen, Bot, CalendarDays, ChevronDown, Clock, Compass, Cpu, Database,
  ExternalLink, Eye, FileText, Folder, GraduationCap, Home, MoreHorizontal, Palette, Pin, PinOff,
  Plus, Search, Settings, Shield, Target, Trophy, UserRound, Wrench, Zap
} from 'lucide-react';
import {
  MAX_ITEM_WIDTH, MIN_ITEM_WIDTH, pageById, shortcutLabel, snapToGrid
} from '../state/navigation.js';
import { BarEditStrip, BarItemPopover, itemLabel } from './bar-editor.jsx';
import { BrandLogo } from './BrandLogo.jsx';

const ICONS = {
  home: Home, chart: BarChart3, file: FileText, activity: Activity, trophy: Trophy,
  target: Target, zap: Zap, shield: Shield, book: BookOpen, bot: Bot, settings: Settings,
  calendar: CalendarDays, wrench: Wrench, cap: GraduationCap, link: ExternalLink, compass: Compass, user: UserRound,
  palette: Palette, cpu: Cpu, clock: Clock, database: Database, eye: Eye
};

export function PageIcon({ name, size = 16, strokeWidth = 1.85 }) {
  const Icon = ICONS[name] || Target;
  return <Icon size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
}

function useDismiss(ref, onClose, active) {
  useEffect(() => {
    if (!active) return undefined;
    const onPointerDown = (event) => { if (!ref.current?.contains(event.target)) onClose(); };
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose(); };
    // Capture phase: a board drag, menu button, or any other inner handler that
    // stops propagation must not leave the folder open behind it.
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onClose);
    };
  }, [ref, onClose, active]);
}

/** Width of a label at bar type size, so collapse happens on real text width. */
function useLabelMeasurer() {
  const canvas = useRef(null);
  return (text) => {
    if (!canvas.current && typeof document !== 'undefined') canvas.current = document.createElement('canvas');
    const context = canvas.current?.getContext('2d');
    if (!context) return String(text).length * 7;
    context.font = '500 13.5px Inter, system-ui, sans-serif';
    return Math.ceil(context.measureText(String(text)).width);
  };
}

export function TopBar({
  layout, section, rating, ratingView, onNavigate, onTogglePin, onOpenSearch, onOpenSettings, onCreateFolder,
  editing, selectedKey, announcement,
  onCustomise, onDone, onSelectItem, onRemoveItem, onResizeItem, onMoveItem, onToggleIconOnly,
  onReset, onRestore, onReplaceLayout, onGridLock, onGridSize
}) {
  const [openFolder, setOpenFolder] = useState(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [hiddenKeys, setHiddenKeys] = useState([]);
  const [drag, setDrag] = useState(null);
  const [guide, setGuide] = useState(null);
  const itemsRef = useRef(null);
  const measureRef = useRef(null);
  const moreRef = useRef(null);
  const newFolderRef = useRef(null);
  const folderItemRef = useRef(null);
  const dragRef = useRef(null);
  const measure = useLabelMeasurer();

  useDismiss(moreRef, () => setMoreOpen(false), moreOpen);
  useDismiss(newFolderRef, () => { setNewFolderOpen(false); setFolderName(''); }, newFolderOpen);
  useDismiss(folderItemRef, () => setOpenFolder(null), Boolean(openFolder));

  useEffect(() => {
    if (!editing) return undefined;
    const onKeyDown = (event) => { if (event.key === 'Escape') onDone(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing, onDone]);

  // Items that do not fit move into "More". Widths come from a separate hidden
  // row, never from the visible row: measuring the row that hiding reshapes
  // makes items flip between visible and hidden on every frame.
  useLayoutEffect(() => {
    const element = itemsRef.current;
    const measureRow = measureRef.current;
    if (!element || !measureRow) return undefined;
    const compute = () => {
      if (editing) { setHiddenKeys([]); return; }
      const nodes = [...measureRow.querySelectorAll('[data-measure-key]')];
      const available = element.clientWidth;
      const gap = 8;
      const fit = (budget) => {
        let used = 0;
        const hidden = [];
        nodes.forEach((node) => {
          const width = node.getBoundingClientRect().width;
          if (hidden.length === 0 && used + width + gap <= budget) used += width + gap;
          else hidden.push(node.dataset.measureKey);
        });
        return hidden;
      };
      let hidden = fit(available);
      if (hidden.length) hidden = fit(Math.max(0, available - 112));
      setHiddenKeys((current) => (current.join('|') === hidden.join('|') ? current : hidden));
    };
    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(element);
    observer.observe(measureRow);
    return () => observer.disconnect();
  }, [layout.items, editing]);

  const neededWidth = (item) => {
    const label = item.key.startsWith('folder:') ? 'Folder' : itemLabel(layout, item.key);
    return measure(label) + 16 + 8 + 28 + 24;
  };

  const isIconOnly = (item) => item.iconOnly || (item.width !== null && item.width < neededWidth(item));

  // ------------------------------------------------------------- drag + resize

  const startDrag = (event, key) => {
    if (!editing || event.button !== 0) return;
    if (event.target.closest('.occ-item-remove, .occ-item-handle, .occ-item-popover, input')) return;
    const node = event.currentTarget;
    dragRef.current = { key, startX: event.clientX, node, moved: false, pointerId: event.pointerId };
    node.setPointerCapture(event.pointerId);
    onSelectItem(key);
  };

  const onDragMove = (event, key) => {
    const current = dragRef.current;
    if (!current || current.key !== key) return;
    const dx = event.clientX - current.startX;
    if (!current.moved && Math.abs(dx) < 4) return;
    current.moved = true;
    setDrag({ key, dx: Math.max(-current.node.offsetLeft, dx) });
    const container = itemsRef.current;
    if (!container) return;
    const barRect = container.getBoundingClientRect();
    const x = snapToGrid(event.clientX - barRect.left, layout.grid.size, layout.grid.lock);
    setGuide({ x: Math.max(0, Math.min(x, container.clientWidth)) });
    const siblings = [...container.querySelectorAll(':scope > .occ-item')];
    let target = 0;
    siblings.forEach((node, index) => {
      const rect = node.getBoundingClientRect();
      if (event.clientX > rect.left + rect.width / 2) target = index + 1;
    });
    const from = layout.items.findIndex((item) => item.key === key);
    if (from === -1) return;
    const next = target > from ? target - 1 : target;
    if (next !== from) onMoveItem(key, next);
  };

  const endDrag = (event, key) => {
    const current = dragRef.current;
    if (!current || current.key !== key) return;
    if (current.node.hasPointerCapture?.(current.pointerId)) current.node.releasePointerCapture(current.pointerId);
    dragRef.current = null;
    setDrag(null);
    setGuide(null);
  };

  const startResize = (event, item) => {
    event.preventDefault();
    event.stopPropagation();
    const startWidth = event.currentTarget.parentElement.getBoundingClientRect().width;
    const startX = event.clientX;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    onSelectItem(item.key);
    const move = (moveEvent) => {
      const raw = Math.round(startWidth + moveEvent.clientX - startX);
      const snapped = snapToGrid(raw, layout.grid.size, layout.grid.lock);
      onResizeItem(item.key, Math.max(MIN_ITEM_WIDTH, Math.min(MAX_ITEM_WIDTH, snapped === 0 ? MIN_ITEM_WIDTH : snapped)), true);
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  const onItemKeyDown = (event, item) => {
    if (!editing) return;
    const step = layout.grid.lock ? layout.grid.size : 8;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (event.shiftKey) {
        const currentWidth = event.currentTarget.getBoundingClientRect().width;
        onResizeItem(item.key, currentWidth + (event.key === 'ArrowRight' ? step : -step));
      } else {
        const index = layout.items.findIndex((entry) => entry.key === item.key);
        onMoveItem(item.key, index + (event.key === 'ArrowRight' ? 1 : -1), true);
      }
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onRemoveItem(item.key);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelectItem(item.key);
    }
  };

  // --------------------------------------------------------------------- items

  const itemPill = (item, label, icon, content) => {
    const iconOnly = isIconOnly(item);
    const dragging = drag?.key === item.key;
    const selected = selectedKey === item.key;
    return <div
      key={item.key}
      ref={content.ref}
      className={`occ-item${dragging ? ' is-dragging' : ''}${selected && editing ? ' is-selected' : ''}${editing ? ' is-editable' : ''}`}
      data-bar-key={item.key}
      data-editable={item.key.split(':')[0]}
      style={{
        width: item.width ? `${item.width}px` : undefined,
        transform: dragging ? `translateX(${drag.dx}px)` : undefined
      }}
      tabIndex={editing ? 0 : undefined}
      role={editing ? 'group' : undefined}
      aria-label={editing ? `${label}, ${item.width ? `${item.width} pixels wide` : 'automatic width'}` : undefined}
      onPointerDown={(event) => startDrag(event, item.key)}
      onPointerMove={(event) => onDragMove(event, item.key)}
      onPointerUp={(event) => endDrag(event, item.key)}
      onPointerCancel={(event) => endDrag(event, item.key)}
      onKeyDown={(event) => onItemKeyDown(event, item)}
      onClick={editing ? () => onSelectItem(item.key) : undefined}
    >
      <button
        type="button"
        className={`occ-pill${item.key === 'search' ? ' occ-pill-search' : ''}${iconOnly ? ' is-icon-only' : ''}${selected && editing ? ' is-active' : ''}${content.className ? ` ${content.className}` : ''}`}
        tabIndex={editing ? -1 : undefined}
        aria-label={editing ? undefined : (content.aria || label)}
        title={content.title || label}
        aria-current={!editing && section === item.key.slice(4) ? 'page' : undefined}
        onClick={editing ? undefined : content.onClick}
      >
        {icon}
        {!iconOnly && <span className="occ-pill-label">{label}</span>}
        {!iconOnly && content.trailing}
      </button>
      {content.menu}
      {editing && <>
        <button type="button" className="occ-item-remove" aria-label={`Remove ${label} from the bar`} tabIndex={-1} onClick={(event) => { event.stopPropagation(); onRemoveItem(item.key); }}>×</button>
        <button type="button" className="occ-item-handle" aria-label={`Resize ${label}`} tabIndex={-1} onPointerDown={(event) => startResize(event, item)} />
        {selected && <BarItemPopover layout={layout} item={item} onChangeWidth={onResizeItem} onToggleIconOnly={onToggleIconOnly} />}
      </>}
    </div>;
  };

  const renderPin = (item) => {
    const page = pageById(item.key.slice(4));
    if (!page) return null;
    return itemPill(item, page.label, <PageIcon name={page.icon} />, {
      onClick: () => onNavigate(page.id)
    });
  };

  const renderFolder = (item) => {
    const folder = layout.folders.find((entry) => entry.id === item.key.split(':')[1]);
    if (!folder) return null;
    const open = openFolder === folder.id && !editing;
    const menu = open ? <div className="occ-menu" role="menu" aria-label={`${folder.name} pages`}>
      <span className="occ-menu-eyebrow">{folder.name}</span>
      {folder.pages.length === 0 && <p className="occ-menu-empty">No pages yet. Add some in Settings › Navigation.</p>}
      {folder.pages.map((pageId) => {
        const page = pageById(pageId);
        if (!page) return null;
        const pinned = layout.pinned.includes(pageId);
        return <div className="occ-menu-row" key={pageId}>
          <button type="button" role="menuitem" className={`occ-menu-link${pageId === section ? ' is-active' : ''}`} onClick={() => { setOpenFolder(null); onNavigate(pageId); }}>
            <PageIcon name={page.icon} />
            <span>{page.label}</span>
          </button>
          <button
            type="button"
            className={`occ-menu-pin${pinned ? ' is-on' : ''}`}
            aria-label={pinned ? `Unpin ${page.label}` : `Pin ${page.label}`}
            aria-pressed={pinned}
            title={pinned ? 'Remove from top bar' : 'Add to top bar'}
            onClick={() => onTogglePin(pageId)}
          >
            {pinned ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
        </div>;
      })}
      <button type="button" role="menuitem" className="occ-menu-footer" onClick={() => { setOpenFolder(null); onNavigate('settings-navigation'); }}>
        <Settings size={14} aria-hidden="true" />
        <span>Edit folders</span>
      </button>
    </div> : null;
    return itemPill(item, folder.name, <Folder size={16} />, {
      ref: open ? folderItemRef : undefined,
      aria: folder.name + ' folder, ' + folder.pages.length + ' page' + (folder.pages.length === 1 ? '' : 's'),
      onClick: () => setOpenFolder(open ? null : folder.id),
      trailing: <ChevronDown size={14} aria-hidden="true" className="occ-caret" />,
      menu
    });
  };

  const renderSingles = (item) => {
    if (item.key === 'search') {
      const hint = shortcutLabel(layout.search.shortcut, navigator.platform);
      return itemPill(item, 'Search', <Search size={16} />, {
        aria: 'Search pages and actions (' + hint + ')',
        onClick: onOpenSearch,
        trailing: <kbd className="occ-kbd">{hint}</kbd>
      });
    }
    if (item.key === 'settings') {
      return itemPill(item, 'Settings', <Settings size={18} />, { aria: 'Settings and navigation', onClick: onOpenSettings });
    }
    const view = ratingView || { state: 'estimated', label: `Estimated ${rating}`, title: 'Estimated training rating. This is not an account rating.' };
    const displayLabel = view.state === 'connected' && view.accountLabel && view.rating
      ? `${view.accountLabel} • ${view.rating}${view.timeControl ? ` ${view.timeControl}` : ''}`
      : view.label;
    const icon = view.state === 'syncing'
      ? <span className="rating-spinner" aria-hidden="true" />
      : <Trophy size={16} />;
    return itemPill(item, displayLabel, icon, {
      aria: `${displayLabel}. ${view.title}`,
      title: view.title,
      className: `rating-pill rating-${view.state}`,
      onClick: () => onNavigate(view.state === 'not-connected' ? 'settings' : 'account', view.state === 'not-connected' ? 'accounts' : undefined)
    });
  };

  const renderItem = (item) => {
    if (item.key.startsWith('pin:')) return renderPin(item);
    if (item.key.startsWith('folder:')) return renderFolder(item);
    return renderSingles(item);
  };

  const barItems = layout.items.filter((item) => item.key.startsWith('pin:') || item.key.startsWith('folder:'));
  const endItems = layout.items.filter((item) => ['search', 'settings', 'rating'].includes(item.key));
  const hiddenItems = barItems.filter((item) => hiddenKeys.includes(item.key));

  return <div className="occ-header">
    <header
      className={`occ-bar${editing ? ' is-editing' : ''}${layout.grid.lock && editing ? ' is-grid-locked' : ''}`}
      style={editing ? { '--occ-grid': `${layout.grid.size}px` } : undefined}
      onContextMenu={(event) => { if (event.target.closest('button, input, a')) return; event.preventDefault(); onCustomise(); }}
    >
      <button type="button" className="occ-brand" onClick={() => onNavigate('dashboard')} aria-label="OpenChessCoach home">
        <BrandLogo size={24} />
      </button>

      <div className="occ-bar-items" ref={itemsRef}>
        {(editing ? layout.items : barItems.filter((item) => !hiddenKeys.includes(item.key))).map(renderItem)}
        <div className="occ-measure" ref={measureRef} aria-hidden="true" inert="">
          {barItems.map((item) => {
            const folder = item.key.startsWith('folder:') ? layout.folders.find((entry) => entry.id === item.key.split(':')[1]) : null;
            const label = folder ? folder.name : itemLabel(layout, item.key);
            return <div className="occ-pill" key={item.key} data-measure-key={item.key} style={item.width ? { width: `${item.width}px` } : undefined}>
              <PageIcon name={folder ? 'file' : pageById(item.key.slice(4))?.icon} />
              {!isIconOnly(item) && <span className="occ-pill-label">{label}</span>}
            </div>;
          })}
        </div>
        {!editing && hiddenItems.length > 0 && <div className="occ-more" ref={moreRef}>
          <button type="button" className="occ-pill occ-more-trigger" aria-label="More" aria-expanded={moreOpen} aria-haspopup="menu" onClick={() => setMoreOpen((open) => !open)}>
            <MoreHorizontal size={16} aria-hidden="true" />
            <span className="occ-pill-label">More</span>
          </button>
          {moreOpen && <div className="occ-menu" role="menu" aria-label="More pages">
            <span className="occ-menu-eyebrow">More</span>
            {hiddenItems.map((item) => {
              if (item.key.startsWith('pin:')) {
                const page = pageById(item.key.slice(4));
                return page && <button key={item.key} type="button" role="menuitem" className="occ-menu-link" onClick={() => { setMoreOpen(false); onNavigate(page.id); }}>
                  <PageIcon name={page.icon} /><span>{page.label}</span>
                </button>;
              }
              const folder = layout.folders.find((entry) => entry.id === item.key.split(':')[1]);
              return folder && <div className="occ-more-folder" key={item.key}>
                <span className="occ-menu-eyebrow">{folder.name}</span>
                {folder.pages.map((pageId) => {
                  const page = pageById(pageId);
                  return page && <button key={pageId} type="button" role="menuitem" className="occ-menu-link" onClick={() => { setMoreOpen(false); onNavigate(pageId); }}>
                    <PageIcon name={page.icon} /><span>{page.label}</span>
                  </button>;
                })}
              </div>;
            })}
          </div>}
        </div>}
      </div>

      {!editing && <div className="occ-new-folder" ref={newFolderRef}>
        <button type="button" className="occ-add-folder" aria-label="Create a folder" title="Create a folder" aria-expanded={newFolderOpen} onClick={() => setNewFolderOpen((open) => !open)}>
          <Plus size={16} aria-hidden="true" />
        </button>
        {newFolderOpen && <form className="occ-popover" onSubmit={(event) => {
          event.preventDefault();
          onCreateFolder(folderName || 'New folder');
          setFolderName('');
          setNewFolderOpen(false);
        }}>
          <label className="occ-field" htmlFor="occ-new-folder-name">Folder name</label>
          <input id="occ-new-folder-name" value={folderName} autoFocus placeholder="Endgames" onChange={(event) => setFolderName(event.target.value)} />
          <div className="occ-popover-actions">
            <button type="button" className="occ-button" onClick={() => { setNewFolderOpen(false); setFolderName(''); }}>Cancel</button>
            <button type="submit" className="occ-button occ-button-primary">Create</button>
          </div>
        </form>}
      </div>}

      {!editing && <div className="occ-bar-end">
        {endItems.map(renderSingles)}
      </div>}

      {editing && guide && <div className="occ-guide" style={{ '--occ-guide-x': `${guide.x}px` }} aria-hidden="true"><span className="occ-guide-label">x {Math.round(guide.x)}</span></div>}
    </header>

    {editing && <BarEditStrip
      layout={layout}
      announcement={announcement}
      onDone={onDone}
      onReset={onReset}
      onGridLock={onGridLock}
      onGridSize={onGridSize}
      onReplaceLayout={onReplaceLayout}
      onRestore={onRestore}
    />}
  </div>;
}
