import { Minus, Plus } from 'lucide-react';

export function SettingsGroup({ title, action = null, children, className = '', id, testId }) {
  return (
    <section
      className={`occ-set-group${className ? ` ${className}` : ''}`}
      id={id}
      data-testid={testId}
      aria-label={typeof title === 'string' ? title : undefined}
    >
      {(title || action) && (
        <div className="occ-set-group-head">
          {title && <h2 className="occ-set-group-title">{title}</h2>}
          {action && <div className="occ-set-group-action">{action}</div>}
        </div>
      )}
      <div className="occ-set-card">{children}</div>
    </section>
  );
}

export function SettingsRow({ title, hint = null, control, stacked = false, className = '' }) {
  return (
    <div className={`occ-set-row${stacked ? ' is-stacked' : ''}${className ? ` ${className}` : ''}`}>
      <div className="occ-set-copy">
        <span className="occ-set-title">{title}</span>
        {hint && <span className="occ-set-hint">{hint}</span>}
      </div>
      <div className="occ-set-control">{control}</div>
    </div>
  );
}

export function SettingsToggle({
  title,
  hint = null,
  checked = false,
  onChange,
  testId,
  ariaLabel,
  disabled = false,
  className = ''
}) {
  return (
    <label className={`occ-set-row occ-set-toggle-row${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}>
      <span className="occ-set-copy">
        <span className="occ-set-title">{title}</span>
        {hint && <span className="occ-set-hint">{hint}</span>}
      </span>
      <span className="occ-switch-wrap">
        <input
          type="checkbox"
          role="switch"
          className="occ-switch-input"
          checked={Boolean(checked)}
          disabled={disabled}
          data-testid={testId}
          aria-label={ariaLabel || (typeof title === 'string' ? title : undefined)}
          onChange={(event) => onChange?.(event.target.checked)}
        />
        <span className="occ-switch-track" aria-hidden="true">
          <span className="occ-switch-thumb" />
        </span>
      </span>
    </label>
  );
}

export function SettingsStepper({
  value,
  min = 4,
  max = 30,
  step = 1,
  onChange,
  onBlur,
  presets = null,
  ariaLabel = 'Value',
  inputTestId
}) {
  const numeric = Number(value);
  const safeValue = Number.isFinite(numeric) ? numeric : min;
  const safeStep = Math.max(1, Math.round(Number(step) || 1));
  const clamp = (next) => Math.max(min, Math.min(max, Math.round(next)));

  return (
    <div className="occ-stepper-bundle">
      {Array.isArray(presets) && presets.length > 0 && (
        <div className="occ-seg" role="group" aria-label={`${ariaLabel} presets`}>
          {presets.map((preset) => {
            const active = safeValue === preset.value;
            return (
              <button
                key={preset.value}
                type="button"
                className={active ? 'is-active' : ''}
                aria-pressed={active}
                onClick={() => onChange?.(preset.value)}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      )}
      <div className="occ-stepper" role="group" aria-label={ariaLabel}>
        <button
          type="button"
          className="occ-stepper-btn"
          aria-label={`Decrease ${ariaLabel.toLowerCase()}`}
          disabled={safeValue <= min}
          onClick={() => onChange?.(clamp(safeValue - safeStep))}
        >
          <Minus size={14} aria-hidden="true" />
        </button>
        <input
          type="number"
          className="occ-stepper-input"
          min={min}
          max={max}
          step={safeStep}
          value={value}
          data-testid={inputTestId}
          aria-label={ariaLabel}
          onChange={(event) => onChange?.(event.target.value)}
          onBlur={onBlur}
        />
        <button
          type="button"
          className="occ-stepper-btn"
          aria-label={`Increase ${ariaLabel.toLowerCase()}`}
          disabled={safeValue >= max}
          onClick={() => onChange?.(clamp(safeValue + safeStep))}
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
