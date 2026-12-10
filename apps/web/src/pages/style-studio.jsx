import { useEffect, useState } from 'react';
import {
  Check, Layers, LayoutGrid, Moon, Palette, Pin, PinOff, Sliders, Sparkles, Sun
} from 'lucide-react';
import { BOARD_APPEARANCE_PRESETS, BOARD_PIECE_SETS } from '../state/appearance.js';
import { CUSTOM_THEME_EVENT, readCustomTheme } from '../state/custom-theme.js';
import {
  NAV_SHELLS, UI_DENSITIES, UI_GLASS_MODES, UI_STYLES, UI_STYLE_EVENT,
  applyNavShell, applyUiDensity, applyUiGlass, applyUiStyle,
  readNavShell, readUiDensity, readUiGlass, readUiStyle
} from '../state/ui-styles.js';
import { SettingsGroup, SettingsRow, SettingsToggle } from '../components/settings-controls.jsx';
import { CustomThemeEditor } from '../components/custom-theme-editor.jsx';

function ShellWireframe({ shell, collapsed = false, sw, tone, styleId, isGlass, customTheme = null }) {
  const isLight = tone === 'light';
  const isHardGraphic = styleId === 'bauhaus-1925' || styleId === 'memphis-84' || (styleId === 'custom' && customTheme?.shadowStyle === 'hard');
  const isRiso = styleId === 'risograph-tokyo';
  const isCrt = styleId === 'crt-phosphor';
  const isY2k = styleId === 'y2k-chrome';
  const isAero = styleId === 'frutiger-aero';
  const isVapor = styleId === 'vaporwave-94';
  const inkOnAccent = isLight ? '#ffffff' : '#091015';
  const previewAccentInk = sw.accent;
  const surfaceBg = isGlass ? `${sw.surface}cc` : sw.surface;
  const borderColor = isHardGraphic
    ? sw.text
    : isRiso
      ? sw.secondary
      : isCrt
        ? '#6e5118'
        : isY2k
          ? 'rgba(186, 214, 245, 0.42)'
          : 'rgba(128,128,128,0.28)';
  const cardBorder = isHardGraphic
    ? `2px solid ${sw.text}`
    : isRiso
      ? `1.5px solid ${sw.secondary}`
      : `1px solid ${borderColor}`;
  const shadow = styleId === 'bauhaus-1925'
    ? '3px 3px 0 #141414'
    : styleId === 'memphis-84'
      ? `3px 3px 0 ${sw.accent}`
      : isRiso
        ? '3px 3px 0 rgba(225, 29, 72, 0.28)'
        : isY2k
          ? 'inset 0 1px 0 rgba(255,255,255,0.55), 0 4px 12px rgba(56,232,255,0.16)'
          : isAero
            ? 'inset 0 1.5px 0 rgba(255,255,255,0.92), 0 4px 12px rgba(2,132,199,0.14)'
            : isGlass
              ? 'inset 0 1px 0 rgba(255,255,255,0.32)'
              : undefined;

  let wfBg = sw.bg;
  if (styleId === 'custom' && customTheme) {
    if (customTheme.backgroundMode === 'image' && customTheme.backgroundImage) {
      const safeUrl = customTheme.backgroundImage.replace(/["'()\\\n\r]/g, '');
      wfBg = `linear-gradient(rgba(0,0,0,0.28), rgba(0,0,0,0.28)), url("${safeUrl}") center / cover no-repeat, ${sw.bg}`;
    } else if (customTheme.backgroundMode === 'gradient') {
      wfBg = `linear-gradient(${customTheme.backgroundGradientAngle}deg, ${sw.bg} 0%, ${customTheme.backgroundGradientEnd} 100%)`;
    }
  } else if (isCrt) {
    wfBg = `repeating-linear-gradient(0deg, rgba(255,176,0,0.09) 0px, rgba(255,176,0,0.09) 1px, transparent 1px, transparent 3px), ${sw.bg}`;
  } else if (isVapor) {
    wfBg = `linear-gradient(135deg, ${sw.bg} 0%, #24113f 55%, #162642 100%)`;
  } else if (isAero) {
    wfBg = `linear-gradient(180deg, #ccebff 0%, ${sw.bg} 62%, #dff8ee 100%)`;
  } else if (isY2k) {
    wfBg = `linear-gradient(145deg, #1b2434 0%, ${sw.bg} 65%, #101d2c 100%)`;
  }

  const wfRadius = styleId === 'custom' && customTheme
    ? Math.min(16, customTheme.radius)
    : styleId === 'bauhaus-1925'
      ? 0
      : isCrt
        ? 2
        : isY2k || isAero
          ? 14
          : 10;

  const cardLabel = styleId === 'custom'
    ? (customTheme?.name || 'Custom Studio')
    : isY2k
      ? 'Chrome OS'
      : isVapor
        ? 'VHS Plaza'
        : isCrt
          ? 'P3-TERM'
          : styleId === 'cassette-futurism'
            ? 'DECK-79'
            : isRiso
              ? 'Riso Zine'
              : styleId === 'bauhaus-1925'
                ? 'Dessau Grid'
                : styleId === 'memphis-84'
                  ? 'Milano Studio'
                  : isAero
                    ? 'Aqua Glass'
                    : styleId === 'solarpunk-botanical'
                      ? 'Atrium'
                      : 'Tactics DNA';

  return (
    <div
      className={`style-wf is-${shell}${isGlass ? ' is-glass-wf' : ''}`}
      style={{
        background: wfBg,
        color: sw.text,
        border: cardBorder,
        borderRadius: wfRadius,
        boxShadow: shadow,
        fontFamily: isCrt || styleId === 'cassette-futurism' || (styleId === 'custom' && customTheme?.fontPreset === 'terminal')
          ? 'ui-monospace, monospace'
          : undefined
      }}
    >
      {shell === 'sidebar' && !collapsed && (
        <div className="style-wf-split">
          <div className="style-wf-side" style={{ background: surfaceBg, borderRight: `1px solid ${borderColor}` }}>
            <i className="style-wf-bar" style={{ background: sw.accent, width: '74%' }} />
            <i className="style-wf-bar" style={{ background: sw.text, opacity: 0.25, width: '58%' }} />
            <i className="style-wf-bar" style={{ background: sw.text, opacity: 0.25, width: '66%' }} />
          </div>
          <div className="style-wf-main">
            <div className="style-wf-card" style={{ background: surfaceBg, border: cardBorder }}>
              <span style={{ fontSize: 11, fontWeight: 700 }}>{cardLabel}</span>
              <span style={{ fontSize: 10, color: previewAccentInk, fontWeight: 700 }}>1480 Elo</span>
            </div>
            <div className="style-wf-progress"><i style={{ background: sw.accent, width: '74%' }} /></div>
          </div>
        </div>
      )}

      {shell === 'sidebar' && collapsed && (
        <div className="style-wf-split is-rail">
          <div className="style-wf-rail" style={{ background: surfaceBg, borderRight: `1px solid ${borderColor}` }}>
            <i style={{ background: sw.accent }} />
            <i style={{ background: sw.text, opacity: 0.3 }} />
            <i style={{ background: sw.text, opacity: 0.3 }} />
          </div>
          <div className="style-wf-main">
            <div className="style-wf-card" style={{ background: surfaceBg, border: cardBorder }}>
              <span style={{ fontSize: 11, fontWeight: 700 }}>{cardLabel}</span>
              <span style={{ fontSize: 10, color: previewAccentInk, fontWeight: 700 }}>+38 Elo</span>
            </div>
            <div className="style-wf-progress"><i style={{ background: sw.accent, width: '80%' }} /></div>
          </div>
        </div>
      )}

      {shell === 'dock' && (
        <div className="style-wf-stack">
          <div className="style-wf-card" style={{ background: surfaceBg, border: cardBorder, boxShadow: shadow }}>
            <span style={{ fontSize: 11, fontWeight: 700 }}>{cardLabel}</span>
            <span className="style-wf-badge" style={{ background: sw.accent, color: inkOnAccent }}>1480</span>
          </div>
          <div className="style-wf-dock" style={{ background: surfaceBg, border: cardBorder, boxShadow: shadow }}>
            <i style={{ background: sw.accent }} />
            <i style={{ background: sw.secondary }} />
            <i style={{ background: sw.text, opacity: 0.4 }} />
            <i style={{ background: sw.text, opacity: 0.4 }} />
          </div>
        </div>
      )}

      {shell === 'topbar' && (
        <div className="style-wf-stack">
          <div className="style-wf-topbar" style={{ background: surfaceBg, borderBottom: `1px solid ${borderColor}` }}>
            <i style={{ background: sw.accent, width: 22 }} />
            <i style={{ background: sw.secondary, width: 16 }} />
            <i style={{ background: sw.text, opacity: 0.3, width: 16 }} />
          </div>
          <div className="style-wf-card" style={{ background: surfaceBg, border: cardBorder }}>
            <span style={{ fontSize: 11, fontWeight: 700 }}>{cardLabel}</span>
            <span style={{ fontSize: 10, color: previewAccentInk, fontWeight: 700 }}>1480 Elo</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function StyleStudioPage({ onNavigate, embedded = false, isStylesPinned = false, onToggleStylesPin = null }) {
  const [activeId, setActiveId] = useState(readUiStyle);
  const [activeShell, setActiveShell] = useState(readNavShell);
  const [activeDensity, setActiveDensity] = useState(readUiDensity);
  const [activeGlass, setActiveGlass] = useState(readUiGlass);
  const [customTheme, setCustomTheme] = useState(readCustomTheme);
  const [toneFilter, setToneFilter] = useState('all');

  useEffect(() => {
    const sync = (event) => {
      setActiveId(event?.detail?.id || readUiStyle());
      setActiveShell(event?.detail?.shell || readNavShell());
      setActiveDensity(event?.detail?.density || readUiDensity());
      setActiveGlass(event?.detail?.glass || readUiGlass());
    };
    const syncCustom = (event) => setCustomTheme(event?.detail || readCustomTheme());
    window.addEventListener(UI_STYLE_EVENT, sync);
    window.addEventListener(CUSTOM_THEME_EVENT, syncCustom);
    return () => {
      window.removeEventListener(UI_STYLE_EVENT, sync);
      window.removeEventListener(CUSTOM_THEME_EVENT, syncCustom);
    };
  }, []);

  const resolvedStyles = UI_STYLES.map((s) => (
    s.id === 'custom'
      ? {
          ...s,
          name: customTheme.name || s.name,
          tone: customTheme.tone,
          boardPreset: customTheme.boardPreset,
          pieceSet: customTheme.pieceSet,
          swatches: {
            bg: customTheme.bg,
            surface: customTheme.surface,
            accent: customTheme.accent,
            secondary: customTheme.secondary,
            text: customTheme.text
          }
        }
      : s
  ));

  const visible = resolvedStyles.filter((s) => toneFilter === 'all' || s.tone === toneFilter);
  const activeStyle = resolvedStyles.find((s) => s.id === activeId) || resolvedStyles[0];
  const darkCount = resolvedStyles.filter((s) => s.tone === 'dark').length;
  const lightCount = resolvedStyles.filter((s) => s.tone === 'light').length;

  const chooseStyle = (id) => {
    const isCustom = id === 'custom';
    const applied = applyUiStyle(id, {
      persist: true,
      syncShell: !isCustom,
      syncGlass: !isCustom,
      syncBoard: true
    });
    setActiveId(applied.id);
    if (!isCustom) {
      setActiveShell(applied.defaultShell);
      setActiveDensity(applied.defaultDensity);
      setActiveGlass(applied.defaultGlass);
    }
  };

  const chooseShell = (shellId) => {
    applyNavShell(shellId);
    setActiveShell(shellId);
  };

  const chooseDensity = (densityId) => {
    applyUiDensity(densityId);
    setActiveDensity(densityId);
  };

  const chooseGlass = (glassId) => {
    applyUiGlass(glassId);
    setActiveGlass(glassId);
  };

  const toneSegmented = (
    <div className="occ-seg" role="group" aria-label="Filter styles by tone">
      <button type="button" className={toneFilter === 'all' ? 'is-active' : ''} onClick={() => setToneFilter('all')}>
        All ({resolvedStyles.length})
      </button>
      <button type="button" className={toneFilter === 'dark' ? 'is-active' : ''} onClick={() => setToneFilter('dark')}>
        <Moon size={12} aria-hidden="true" /> Dark ({darkCount})
      </button>
      <button type="button" className={toneFilter === 'light' ? 'is-active' : ''} onClick={() => setToneFilter('light')}>
        <Sun size={12} aria-hidden="true" /> Light ({lightCount})
      </button>
    </div>
  );

  return (
    <div className={embedded ? 'style-studio is-embedded' : 'page style-studio'} data-testid="style-studio-page">
      {embedded ? (
        <>
          <SettingsGroup title="Layout & surface">
            <SettingsRow
              title="Navigation shell"
              hint="Collapsible sidebar, top bar, or floating dock"
              control={
                <div className="occ-seg" role="group" aria-label="Navigation shell">
                  {NAV_SHELLS.map((shell) => (
                    <button
                      key={shell.id}
                      type="button"
                      data-testid={`studio-shell-${shell.id}`}
                      className={activeShell === shell.id ? 'is-active' : ''}
                      aria-pressed={activeShell === shell.id}
                      onClick={() => chooseShell(shell.id)}
                    >
                      {shell.shortName}
                    </button>
                  ))}
                </div>
              }
            />
            <SettingsRow
              title="Surface finish"
              hint="Solid panels or translucent glass"
              control={
                <div className="occ-seg" role="group" aria-label="Surface material">
                  {UI_GLASS_MODES.map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      data-testid={`studio-glass-${mode.id}`}
                      className={activeGlass === mode.id ? 'is-active' : ''}
                      aria-pressed={activeGlass === mode.id}
                      onClick={() => chooseGlass(mode.id)}
                    >
                      {mode.name}
                    </button>
                  ))}
                </div>
              }
            />
            <SettingsRow
              title="Spacing density"
              control={
                <div className="occ-seg" role="group" aria-label="Spacing density">
                  {UI_DENSITIES.map((density) => (
                    <button
                      key={density.id}
                      type="button"
                      data-testid={`studio-density-${density.id}`}
                      className={activeDensity === density.id ? 'is-active' : ''}
                      aria-pressed={activeDensity === density.id}
                      onClick={() => chooseDensity(density.id)}
                    >
                      {density.name}
                    </button>
                  ))}
                </div>
              }
            />
            {onToggleStylesPin && (
              <SettingsToggle
                title="Pin Styles to bar"
                hint="Quick access shortcut in navigation"
                checked={isStylesPinned}
                testId="pin-styles-to-bar"
                onChange={() => onToggleStylesPin()}
              />
            )}
          </SettingsGroup>

          <div className="occ-set-group-head">
            <h2 className="occ-set-group-title">Themes · {activeStyle.name}</h2>
            {toneSegmented}
          </div>
        </>
      ) : (
        <>
          <header className="style-studio-head">
            <div>
              <span className="dash-eyebrow">Niche Aesthetic Studio</span>
              <h1>Explore curated aesthetics or build your own theme.</h1>
              <p>Each theme pairs a complete palette, typography, corner geometry, chessboard, and piece set — or switch to Custom Theme for full wallpaper and palette control.</p>
            </div>
            <div className="style-studio-head-actions">
              {onToggleStylesPin && (
                <button
                  type="button"
                  className="secondary compact"
                  data-testid="pin-styles-to-bar"
                  onClick={onToggleStylesPin}
                >
                  {isStylesPinned ? <><PinOff size={14} aria-hidden="true" /> Unpin</> : <><Pin size={14} aria-hidden="true" /> Pin to bar</>}
                </button>
              )}
              {toneSegmented}
            </div>
          </header>

          <section className="style-arch-controls" aria-label="Layout architecture and material controls">
            <div className="style-arch-group">
              <span className="style-arch-label"><LayoutGrid size={14} aria-hidden="true" /> Navigation shell</span>
              <div className="occ-seg" role="group" aria-label="Navigation shell">
                {NAV_SHELLS.map((shell) => (
                  <button
                    key={shell.id}
                    type="button"
                    data-testid={`studio-shell-${shell.id}`}
                    className={activeShell === shell.id ? 'is-active' : ''}
                    aria-pressed={activeShell === shell.id}
                    onClick={() => chooseShell(shell.id)}
                  >
                    {shell.shortName}
                  </button>
                ))}
              </div>
            </div>

            <div className="style-arch-group">
              <span className="style-arch-label"><Layers size={14} aria-hidden="true" /> Surface material</span>
              <div className="occ-seg" role="group" aria-label="Surface material">
                {UI_GLASS_MODES.map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    data-testid={`studio-glass-${mode.id}`}
                    className={activeGlass === mode.id ? 'is-active' : ''}
                    aria-pressed={activeGlass === mode.id}
                    onClick={() => chooseGlass(mode.id)}
                  >
                    {mode.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="style-arch-group">
              <span className="style-arch-label"><Palette size={14} aria-hidden="true" /> Density</span>
              <div className="occ-seg" role="group" aria-label="Spacing density">
                {UI_DENSITIES.map((density) => (
                  <button
                    key={density.id}
                    type="button"
                    data-testid={`studio-density-${density.id}`}
                    className={activeDensity === density.id ? 'is-active' : ''}
                    aria-pressed={activeDensity === density.id}
                    onClick={() => chooseDensity(density.id)}
                  >
                    {density.name}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {onNavigate && (
            <div className="style-studio-bar">
              <div className="style-studio-active-summary">
                <Palette size={17} aria-hidden="true" />
                <span>Active: <strong>{activeStyle.name}</strong> · {activeStyle.architectureTag}</span>
              </div>
              <div className="style-studio-preview-links">
                <button type="button" className="secondary compact" onClick={() => onNavigate('dashboard')}>Preview on Today</button>
                <button type="button" className="secondary compact" onClick={() => onNavigate('dna')}>Preview on Chess DNA</button>
                <button type="button" className="secondary compact" onClick={() => onNavigate('review')}>Preview on Game Review</button>
              </div>
            </div>
          )}
        </>
      )}

      {activeId === 'custom' && (
        <CustomThemeEditor onThemeUpdated={setCustomTheme} />
      )}

      <section className="style-studio-grid" aria-label="Available UI/UX styles">
        {visible.map((style) => {
          const isActive = style.id === activeId;
          const sw = style.swatches;
          const boardColors = style.id === 'custom' && customTheme.boardPreset === 'custom'
            ? { label: 'Custom board', lightSquare: customTheme.boardLightSquare, darkSquare: customTheme.boardDarkSquare }
            : (BOARD_APPEARANCE_PRESETS[style.boardPreset] || BOARD_APPEARANCE_PRESETS.classic);
          const pieceLabel = BOARD_PIECE_SETS[style.pieceSet]?.label || 'Custom';

          return (
            <article className={`style-card${isActive ? ' is-active' : ''}`} key={style.id} data-style-card={style.id}>
              <ShellWireframe
                shell={style.id === 'custom' ? activeShell : style.defaultShell}
                collapsed={Boolean(style.defaultSidebarCollapsed)}
                sw={sw}
                tone={style.tone}
                styleId={style.id}
                isGlass={style.defaultGlass === 'liquid-glass' || style.defaultGlass === 'frosted'}
                customTheme={style.id === 'custom' ? customTheme : null}
              />

              <div className="style-card-head">
                <h3>{style.name}</h3>
                <span className="style-tone-tag">{style.tone} · {style.isCustom ? 'custom' : style.defaultShell}</span>
              </div>

              <p className="style-card-desc">{style.tagline}</p>

              <div className="style-card-meta">
                <span>Layout: <strong>{style.architectureTag}</strong></span>
                <span className="style-card-board-meta">
                  <i
                    className="board-preset-swatch"
                    style={{ '--swatch-light': boardColors.lightSquare, '--swatch-dark': boardColors.darkSquare }}
                    aria-hidden="true"
                  />
                  <strong>{boardColors.label}</strong> · {pieceLabel}
                </span>
              </div>

              <div className="style-card-foot">
                <div className="style-card-swatches" aria-label="Color palette swatches">
                  <i style={{ background: sw.bg }} title={`Background ${sw.bg}`} />
                  <i style={{ background: sw.surface }} title={`Surface ${sw.surface}`} />
                  <i style={{ background: sw.accent }} title={`Accent ${sw.accent}`} />
                  <i style={{ background: sw.secondary }} title={`Secondary ${sw.secondary}`} />
                </div>
                <button
                  type="button"
                  className={isActive ? 'primary compact' : 'secondary compact'}
                  onClick={() => chooseStyle(style.id)}
                  data-testid={`apply-style-${style.id}`}
                >
                  {isActive
                    ? <><Check size={14} aria-hidden="true" /> Active</>
                    : style.isCustom
                      ? <><Sliders size={14} aria-hidden="true" /> Customize</>
                      : <><Sparkles size={14} aria-hidden="true" /> Apply</>}
                </button>
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}
