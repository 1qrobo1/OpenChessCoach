// The single data file for OpenChessCoach's external links. These are plain
// anchor destinations only — never fetched, never embedded, no query strings,
// no fragments, no data URLs. Every link opens on https://lichess.org in a new
// tab (target="_blank" rel="noopener noreferrer") and renders as text with a
// Lucide external-link icon and a visible "Opens lichess.org" hint — no
// Lichess logos or other artwork.

export const EXTERNAL_LINK_BASE = 'https://lichess.org';

// Grouped for the "More resources" sidebar page.
export const LICHESS_LINK_GROUPS = [
  {
    id: 'puzzles',
    title: 'Puzzles',
    links: [
      { path: '/training', label: 'Puzzle trainer' },
      { path: '/training/themes', label: 'Puzzle themes' },
      { path: '/streak', label: 'Puzzle Streak' },
      { path: '/storm', label: 'Puzzle Storm' },
      { path: '/racer', label: 'Puzzle Racer' },
      { path: '/training/coordinate', label: 'Coordinate training' }
    ]
  },
  {
    id: 'learn',
    title: 'Learn',
    links: [
      { path: '/learn', label: 'Learn chess basics' },
      { path: '/practice', label: 'Practice positions' }
    ]
  },
  {
    id: 'openings',
    title: 'Openings',
    links: [
      { path: '/opening', label: 'Opening explorer' },
      { path: '/study', label: 'Studies' }
    ]
  },
  {
    id: 'tools',
    title: 'Tools',
    links: [
      { path: '/broadcast', label: 'Broadcasts' },
      { path: '/video', label: 'Video library' },
      { path: '/editor', label: 'Board editor' },
      { path: '/paste', label: 'Import game (paste PGN)' }
    ]
  }
];

// "More puzzles on Lichess" card on the local Puzzles page.
export const LICHESS_PUZZLE_LINKS = LICHESS_LINK_GROUPS[0].links;

// Small "In the meantime" links shown under the upcoming Courses sidebar
// item (grouped by nav item id). The Opening Trainer has shipped, so it no
// longer needs a placeholder.
export const IN_THE_MEANTIME_LINKS = {
  courses: [
    { path: '/learn', label: 'Learn chess basics' },
    { path: '/practice', label: 'Practice positions' },
    { path: '/video', label: 'Video library' }
  ]
};
