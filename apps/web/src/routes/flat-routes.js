/**
 * Flat top-level routing registry for OpenChessCoach's Command-Driven architecture.
 *
 * Every destination lives at a single, non-nested top-level path so users can
 * jump anywhere via Ctrl+K (Cmd+K) or direct URL without deep path hierarchies.
 */

export const FLAT_MODULE_ROUTES = Object.freeze([
  {
    id: 'telemetry',
    path: '/telemetry',
    title: 'Grandmaster Telemetry',
    subtitle: 'Guess The Move · Stockfish comparison',
    group: 'ANALYSIS',
    icon: 'compass',
    eyebrow: 'Analysis · Master Sandbox',
    summary:
      'Step through annotated grandmaster classics move by move, predict candidate continuations, and compare your intuition against master-level evaluation curves.',
    primaryAction: { label: 'Open Analysis Board', to: '/analysis' },
    secondaryAction: { label: 'Review a Game', to: '/review' },
    capabilities: [
      { label: 'Mode', value: 'Guess-the-Move Sandbox' },
      { label: 'Focus', value: 'Candidate accuracy & plan alignment' },
      { label: 'Access', value: 'Flat route /telemetry' }
    ],
    keywords: [
      'guess',
      'guess the move',
      'master',
      'grandmaster',
      'gm',
      'game',
      'master game',
      'sandbox',
      'telemetry',
      'classic',
      'model games'
    ]
  },
  {
    id: 'prophylaxis',
    path: '/prophylaxis',
    title: 'Prophylaxis Engine',
    subtitle: 'Thinking Process Drill · Prophylaxis & candidates',
    group: 'ANALYSIS',
    icon: 'shield',
    eyebrow: 'Analysis · Thinking Process',
    summary:
      'Train structured prophylactic thinking: identify your opponent’s sharpest threat first, filter candidate moves systematically, and stop counterplay before it starts.',
    primaryAction: { label: 'Launch Analysis Board', to: '/analysis' },
    secondaryAction: { label: 'Open Game Review', to: '/review' },
    capabilities: [
      { label: 'Method', value: 'Opponent threat scan & candidate tree' },
      { label: 'Focus', value: 'Preventative positional decisions' },
      { label: 'Access', value: 'Flat route /prophylaxis' }
    ],
    keywords: [
      'prophylaxis',
      'thinking',
      'thinking process',
      'candidate',
      'candidate moves',
      'opponent',
      'threat',
      'threats',
      'prevent',
      'plan',
      'strategy',
      'positional'
    ]
  },
  {
    id: 'audit',
    path: '/audit',
    title: 'Tactical Audit',
    subtitle: 'Blunder Fix Grid · Lichess & Chess.com',
    group: 'ANALYSIS',
    icon: 'wrench',
    eyebrow: 'Analysis · Blunder Remediation',
    summary:
      'Inspect recurring tactical blind spots across your reviewed games in a structured remediation grid and convert costly blunders into permanent pattern memory.',
    primaryAction: { label: 'Start Blunder Fix', to: '/training' },
    secondaryAction: { label: 'Open Game Library', to: '/library' },
    capabilities: [
      { label: 'Workflow', value: 'Blunder capture & spaced retry' },
      { label: 'Focus', value: 'Forks, hanging pieces, forced mates' },
      { label: 'Access', value: 'Flat route /audit' }
    ],
    keywords: [
      'audit',
      'tactical audit',
      'blunder',
      'blunders',
      'mistake',
      'mistakes',
      'remediation',
      'grid',
      'errors',
      'fix',
      'remediate'
    ]
  },
  {
    id: 'pacing',
    path: '/pacing',
    title: 'Pacing Analytics',
    subtitle: 'Time Management Analysis · Lichess & Chess.com',
    group: 'ANALYSIS',
    icon: 'clock',
    eyebrow: 'Analysis · Time Management',
    summary:
      'Measure where you burn clock across opening, middlegame, and time-trouble phases to eliminate costly tanks and preserve calculation reserves for critical positions.',
    primaryAction: { label: 'Inspect Chess DNA', to: '/dna' },
    secondaryAction: { label: 'Open Game Review', to: '/review' },
    capabilities: [
      { label: 'Metric', value: 'Clock burn rate & move-time curve' },
      { label: 'Focus', value: 'Tank detection & scramble accuracy' },
      { label: 'Access', value: 'Flat route /pacing' }
    ],
    keywords: [
      'pacing',
      'time',
      'time management',
      'clock',
      'burn',
      'burn rate',
      'tank',
      'tanks',
      'thinking time',
      'flag',
      'scramble',
      'speed',
      'tempo'
    ]
  },
  {
    id: 'visualization',
    path: '/visualization',
    title: 'Visualization Grid',
    subtitle: 'Blindfold Drill · PGN visualization',
    group: 'TRAINING',
    icon: 'eye',
    eyebrow: 'Training · Blindfold Vision',
    summary:
      'Build deep mental board clarity through blindfold coordinate drills, square-color recognition, and multi-ply calculation sequences without moving pieces.',
    primaryAction: { label: 'Open Puzzles', to: '/puzzles' },
    secondaryAction: { label: 'Woodpecker Sprints', to: '/woodpecker' },
    capabilities: [
      { label: 'Format', value: 'Blindfold square & diagonal grid' },
      { label: 'Focus', value: 'Calculation depth & board geometry' },
      { label: 'Access', value: 'Flat route /visualization' }
    ],
    keywords: [
      'visualization',
      'visual',
      'blindfold',
      'vision',
      'board vision',
      'coordinates',
      'squares',
      'mental',
      'calculation',
      'memory',
      'grid'
    ]
  },
  {
    id: 'woodpecker',
    path: '/woodpecker',
    title: 'Woodpecker Sprints',
    subtitle: 'Quiet Moves · Mate Drill · Intuition Storm · Endgame Trainer',
    group: 'TRAINING',
    icon: 'zap',
    eyebrow: 'Training · Pattern Repetition',
    summary:
      'Drill timed tactical, quiet-move, intuition-storm, endgame, and checkmate cycles with decreasing time budgets to turn deliberate calculation into instant subconscious pattern recognition.',
    primaryAction: null,
    secondaryAction: null,
    capabilities: [
      { label: 'Method', value: 'Repeated cycle compression' },
      { label: 'Focus', value: 'Quiet Moves, Mate Drill, Intuition Storm, Endgame Trainer' },
      { label: 'Access', value: 'Flat routes /woodpecker & /endgames' }
    ],
    keywords: [
      'woodpecker',
      'sprint',
      'sprints',
      'tactics',
      'tactical',
      'endgame',
      'endgames',
      'endgame trainer',
      'mate',
      'mate drill',
      'checkmate',
      'quiet',
      'quiet moves',
      'intuition',
      'intuition storm',
      'puzzles',
      'pattern',
      'drill',
      'repetition'
    ]
  },
  {
    id: 'openings',
    path: '/openings',
    title: 'Opening DNA',
    subtitle: 'Elite Book Trainer · Weakness Finder · SRS',
    group: 'DATABASE',
    icon: 'book',
    eyebrow: 'Database · Repertoire Intelligence',
    summary:
      'Map your opening repertoire, isolate recurring first-inaccuracy lines, and drill high-yield model positions with spaced repetition.',
    primaryAction: null,
    secondaryAction: null,
    capabilities: [
      { label: 'Scope', value: 'Repertoire lines & weakness finder' },
      { label: 'Focus', value: 'Early deviations & model structures' },
      { label: 'Access', value: 'Flat route /openings' }
    ],
    keywords: [
      'opening',
      'openings',
      'opening dna',
      'dna',
      'repertoire',
      'weakness',
      'weakness finder',
      'models',
      'theory',
      'prep',
      'lines',
      'book',
      'eco'
    ]
  },
  {
    id: 'matrix',
    path: '/matrix',
    title: 'Position Matrix',
    subtitle: 'Opening Models · Masters & Lichess GMs',
    group: 'DATABASE',
    icon: 'database',
    eyebrow: 'Database · Structural Explorer',
    summary:
      'Query positions by pawn skeleton, piece configuration, or FEN across local and master game archives to uncover recurring strategic motifs and plans.',
    primaryAction: { label: 'Open Game Library', to: '/library' },
    secondaryAction: { label: 'Open Analysis Board', to: '/analysis' },
    capabilities: [
      { label: 'Index', value: 'Pawn structure & FEN lookup' },
      { label: 'Focus', value: 'Carlsbad, IQP, Maroczy, Hanging Pawns' },
      { label: 'Access', value: 'Flat route /matrix' }
    ],
    keywords: [
      'matrix',
      'position',
      'position matrix',
      'piece config',
      'piece configuration',
      'database',
      'db',
      'search',
      'structure',
      'pawn structure',
      'pawn',
      'fen',
      'explorer',
      'reference',
      'filter'
    ]
  }
]);

export const FLAT_MODULE_BY_ID = Object.freeze(
  Object.fromEntries(FLAT_MODULE_ROUTES.map((route) => [route.id, route]))
);

/**
 * Strictly restrained left-sidebar destinations.
 * Discovery of all flat training, analysis, and database routes lives in the
 * global Ctrl+K / Cmd+K Command Palette.
 */
export const MINIMAL_SIDEBAR_ROUTES = Object.freeze([
  { id: 'dashboard', label: 'Dashboard', path: '/dashboard', icon: 'home' },
  { id: 'review', label: 'Review', path: '/review', icon: 'chart' },
  { id: 'settings', label: 'Settings', path: '/settings', icon: 'settings' }
]);

const KNOWN_SECTIONS = new Set([
  'dashboard',
  'review',
  'daily',
  'library',
  'puzzles',
  'woodpecker',
  'shield',
  'training',
  'conversion',
  'openings',
  'coach',
  'sparring',
  'leaderboard',
  'dna',
  'account',
  'courses',
  'settings',
  'analysis',
  'sandbox',
  'endgames',
  'puzzle-analysis',
  'styles',
  'telemetry',
  'prophylaxis',
  'audit',
  'pacing',
  'visualization',
  'matrix',
  'mate-drill',
  'quiet-moves',
  'eval-drill',
  'intuition-storm',
  'maneuvers',
  'opening-weakness'
]);

const ROUTE_ALIASES = Object.freeze({
  opening: 'openings',
  puzzle: 'puzzles',
  game: 'review',
  games: 'review',
  play: 'review',
  'immersive-review': 'review',
  'settings-navigation': 'settings'
});

export function pathToSection(pathname = '/') {
  const cleaned = String(pathname || '').replace(/^\/+|\/+$/g, '');
  if (cleaned === 'settings' || cleaned.startsWith('settings/')) return 'settings';
  const resolved = ROUTE_ALIASES[cleaned] || cleaned || 'dashboard';
  return KNOWN_SECTIONS.has(resolved) ? resolved : 'dashboard';
}

export function sectionToPath(targetSection, settingsTarget) {
  if (!targetSection) return '/dashboard';
  if (typeof targetSection === 'string' && targetSection.startsWith('/')) {
    return targetSection;
  }
  if (targetSection === 'settings-navigation') return '/settings/navigation';
  if (targetSection === 'immersive-review') return '/immersive-review';
  if (targetSection === 'settings') {
    return settingsTarget ? `/settings/${settingsTarget}` : '/settings/review';
  }
  const normalized = ROUTE_ALIASES[targetSection] || targetSection;
  return `/${normalized}`;
}

const SECTION_TITLES = Object.freeze({
  dashboard: 'Dashboard',
  review: 'Game Review',
  daily: 'Daily Plan',
  library: 'Game Library',
  puzzles: 'Puzzles',
  woodpecker: 'Woodpecker Sprints',
  shield: 'Blunder Shield',
  training: 'Blunder Fix',
  conversion: 'Conversion Trainer',
  sparring: 'Sparring',
  openings: 'Opening DNA',
  coach: 'Coach Chat',
  leaderboard: 'Leaderboard',
  dna: 'Chess DNA',
  account: 'Player Account',
  courses: 'Courses',
  settings: 'Settings',
  'settings-navigation': 'Navigation',
  analysis: 'Analysis Board',
  sandbox: 'Master Sandbox',
  endgames: 'Endgame Trainer',
  'puzzle-analysis': 'Puzzle Analysis',
  styles: 'UI Style Studio',
  telemetry: 'Grandmaster Telemetry',
  prophylaxis: 'Prophylaxis Engine',
  audit: 'Tactical Audit',
  pacing: 'Pacing Analytics',
  visualization: 'Visualization Grid',
  matrix: 'Position Matrix',
  'mate-drill': 'Mate Drill',
  'quiet-moves': 'Quiet Moves Drill',
  'eval-drill': 'Eval Drill',
  'intuition-storm': 'Intuition Storm',
  maneuvers: 'Maneuvers Flow',
  'opening-weakness': 'Opening Weakness Finder'
});

export function titleForSection(section) {
  return `${SECTION_TITLES[section] || 'Workspace'} — OpenChessCoach`;
}
