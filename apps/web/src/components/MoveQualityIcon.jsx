// The standard chess annotation for each classification, drawn as vector
// shapes instead of text: "!!" brilliant, "!" great, "?!" inaccuracy, "?"
// mistake, "??" blunder, plus an arrow, a star, a check, a book and an X.
// Shipping the marks as paths means they never depend on the user's font
// having chess annotation glyphs, and every surface gets the same mark at the
// same optical weight.

const EXCLAMATION = (
  <>
    <path d="M12 4v10.1" />
    <path d="M12 19.4h.01" />
  </>
);

const QUESTION = (
  <>
    <path d="M8.9 8.7a3.3 3.3 0 0 1 6.2 1.5c0 2.1-2.9 3.1-2.9 4.8" />
    <path d="M12 19.4h.01" />
  </>
);

// One annotation mark, centered on (x, 12). `scale` lets two marks share the
// 24px box; the stroke is divided back out so the drawn weight stays constant.
function NotationMark({ kind, x = 12, scale = 1, weight }) {
  return (
    <g
      transform={`translate(${x} 12) scale(${scale}) translate(-12 -12)`}
      strokeWidth={Number((weight / scale).toFixed(2))}
    >
      {kind === 'exclamation' ? EXCLAMATION : QUESTION}
    </g>
  );
}

const MARKS = {
  brilliant: (weight) => (
    <>
      <NotationMark kind="exclamation" x={8.5} scale={0.94} weight={weight} />
      <NotationMark kind="exclamation" x={15.5} scale={0.94} weight={weight} />
    </>
  ),
  great: (weight) => <NotationMark kind="exclamation" weight={weight} />,
  'only-move': () => (
    <>
      <path d="M4.6 12h13.6" />
      <path d="M13.1 6.4 19.4 12l-6.3 5.6" />
    </>
  ),
  best: () => (
    <path
      d="M12 3.2l2.7 5.5 6.1.9-4.4 4.3 1.1 6.1-5.5-2.9-5.5 2.9 1.1-6.1-4.4-4.3 6.1-.9z"
      fill="currentColor"
      strokeWidth={1.2}
    />
  ),
  excellent: () => (
    <g fill="currentColor" stroke="none">
      <rect x="2.6" y="10.9" width="4.2" height="9.8" rx="1.4" />
      <path d="M8.8 11.1c0-.4.1-.8.3-1.1l3.1-5.8c.5-.9 1.7-1.2 2.5-.6.7.5 1 1.4.8 2.2l-.8 3.9h4.4c1.3 0 2.3 1.2 2 2.5l-1.3 6.5c-.2 1.2-1.2 2-2.4 2H10.4c-.9 0-1.6-.7-1.6-1.6v-8z" />
    </g>
  ),
  good: () => <path d="M4.8 12.6l4.5 4.6L19.2 7.1" />,
  book: () => (
    <>
      <path d="M12 6.4C10.2 5 7.9 4.3 4.6 4.3v13.4c3.3 0 5.6.7 7.4 2.1 1.8-1.4 4.1-2.1 7.4-2.1V4.3c-3.3 0-5.6.7-7.4 2.1z" />
      <path d="M12 6.4v13.4" />
    </>
  ),
  inaccuracy: (weight) => (
    <>
      <NotationMark kind="question" x={8.4} scale={0.78} weight={weight} />
      <NotationMark kind="exclamation" x={16.2} scale={0.78} weight={weight} />
    </>
  ),
  mistake: (weight) => <NotationMark kind="question" weight={weight} />,
  miss: () => (
    <>
      <path d="M5.8 5.8l12.4 12.4" />
      <path d="M18.2 5.8 5.8 18.2" />
    </>
  ),
  blunder: (weight) => (
    <>
      <NotationMark kind="question" x={7.1} scale={0.7} weight={weight} />
      <NotationMark kind="question" x={16.9} scale={0.7} weight={weight} />
    </>
  )
};

// Board.jsx stores this component on the review feedback object and renders
// `<BadgeIcon strokeWidth={2.9} />`, so return a renderable component per type.
const ICON_COMPONENTS = Object.fromEntries(
  Object.keys(MARKS).map((type) => [type, (props) => <MoveQualityIcon type={type} {...props} />])
);

export function moveQualityIcon(type) {
  return ICON_COMPONENTS[type] || null;
}

export function MoveQualityIcon({ type, size = 12, strokeWidth = 2.9, className = '' }) {
  const mark = MARKS[type];
  if (!mark) return null;
  return (
    <svg
      className={className || undefined}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {mark(strokeWidth)}
    </svg>
  );
}
