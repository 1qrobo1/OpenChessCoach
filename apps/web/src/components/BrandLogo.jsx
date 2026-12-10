// Bespoke geometric OpenChessCoach brand emblem — architectural knight silhouette
// set inside a precision chamfered board-square frame. Adapts automatically to
// every dark and light UI style via currentColor and --occ-mint.

export function BrandMark({ size = 24, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`occ-brand-svg${className ? ` ${className}` : ''}`}
      aria-hidden="true"
    >
      <rect
        x="1.5"
        y="1.5"
        width="29"
        height="29"
        rx="8"
        fill="var(--occ-mint-tint, rgba(143, 214, 168, 0.14))"
        stroke="var(--occ-mint, #8fd6a8)"
        strokeOpacity="0.55"
        strokeWidth="1.5"
      />
      {/* Subtle 2x2 board grid accent in top-right corner */}
      <rect x="19" y="5.5" width="3.5" height="3.5" rx="0.8" fill="var(--occ-mint, #8fd6a8)" fillOpacity="0.28" />
      <rect x="22.5" y="9" width="3.5" height="3.5" rx="0.8" fill="var(--occ-mint, #8fd6a8)" fillOpacity="0.18" />
      {/* Sculpted architectural knight silhouette */}
      <path
        d="M9.4 24.8H22.6V22.4H10.6L11.2 19.2C11.7 16.4 13.7 15.1 15.8 14.3L14.4 13.4L11.3 14.5C10.5 14.8 9.7 14.1 9.9 13.2L10.7 10.6C11 9.6 11.7 8.8 12.6 8.3L13.5 7.8L13.1 6.3C14.8 6.4 16.4 7.1 17.5 8.1C19.8 9.1 21.6 11.6 21.8 14.8C22 17.7 20.8 20.1 19.6 22.4"
        fill="var(--occ-mint, #8fd6a8)"
        fillOpacity="0.18"
      />
      <path
        d="M9.5 24.6H22.5M10.4 22.2H21.4M11.6 22.2C11.9 18.6 13.4 16.2 16 14.8L13.4 13.6L10.8 14.6C10.2 14.8 9.6 14.3 9.8 13.6L10.7 10.7C11.1 9.5 12 8.6 13.2 8.1L14.2 7.7L13.8 6.4C15.6 6.6 17.2 7.4 18.4 8.6C20.4 10.5 21.4 13.2 21.2 16.4C21.1 18.6 20.4 20.5 19.5 22.2"
        stroke="var(--occ-mint, #8fd6a8)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="14.1" cy="10.8" r="1.05" fill="var(--occ-mint, #8fd6a8)" />
    </svg>
  );
}

export function BrandLogo({ compact = false, size = 24, className = '' }) {
  return (
    <span className={`occ-brand-lockup${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}>
      <BrandMark size={size} />
      {!compact && (
        <span className="occ-brand-word">
          OpenChess<span className="occ-brand-word-accent">Coach</span>
        </span>
      )}
    </span>
  );
}
