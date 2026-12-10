import Fuse from 'fuse.js';
import { FLAT_MODULE_ROUTES } from '../routes/flat-routes.js';

/**
 * Quiet, unclickable visual group ordering for the global Ctrl+K Command Palette.
 * Primary SaaS product pillars appear first, followed by core workspace destinations.
 */
export const COMMAND_PALETTE_GROUP_ORDER = Object.freeze([
  'ANALYSIS',
  'TRAINING',
  'DATABASE',
  'WORKSPACE'
]);

/**
 * Explicit Fuse.js fuzzy-search configuration for the Command Palette.
 *
 * - `threshold: 0.42` + `ignoreLocation: true` catches common adjacent-key
 *   typos (e.g. "endgane" -> Woodpecker Sprints, "opemimg" -> Opening DNA)
 *   without matching unrelated gibberish.
 * - Weighted keys prioritize title and chess-domain keyword synonyms while
 *   keeping subtitles and flat route paths searchable.
 */
export const COMMAND_PALETTE_FUSE_OPTIONS = Object.freeze({
  keys: [
    { name: 'title', weight: 0.42 },
    { name: 'keywords', weight: 0.38 },
    { name: 'subtitle', weight: 0.12 },
    { name: 'path', weight: 0.08 }
  ],
  threshold: 0.42,
  distance: 80,
  ignoreLocation: true,
  includeScore: true,
  minMatchCharLength: 2,
  findAllMatches: true,
  shouldSort: true
});

const WORKSPACE_COMMAND_ITEMS = Object.freeze([
  {
    id: 'endgames',
    path: '/endgames',
    title: 'Endgames Hub',
    subtitle: 'Category stats · Study games · Play vs Maia',
    group: 'TRAINING',
    icon: 'trophy',
    keywords: ['endgames hub', 'maia endgame', 'neural net endgame', 'rook endgame', 'pawn endgame', 'study endings']
  },
  {
    id: 'mate-drill',
    path: '/mate-drill',
    title: 'Mate Drill',
    subtitle: 'Instant-jump checkmate practice',
    group: 'TRAINING',
    icon: 'target',
    keywords: ['mate drill', 'checkmate sprint', 'instant mate', 'mating patterns']
  },
  {
    id: 'quiet-moves',
    path: '/quiet-moves',
    title: 'Quiet Moves Drill',
    subtitle: 'Non-forcing positional accuracy',
    group: 'TRAINING',
    icon: 'compass',
    keywords: ['quiet moves', 'quiet drill', 'non forcing', 'positional move', 'zugzwang']
  },
  {
    id: 'eval-drill',
    path: '/eval-drill',
    title: 'Eval Drill',
    subtitle: 'Judge positions (+-, ±, ⩲, =, ⩱, ∓, -+)',
    group: 'TRAINING',
    icon: 'chart',
    keywords: ['eval', 'eval drill', 'evaluate', 'evaluation', 'advantage', 'symbols']
  },
  {
    id: 'intuition-storm',
    path: '/intuition-storm',
    title: 'Intuition Storm',
    subtitle: '3-minute rapid-fire good move sprint',
    group: 'TRAINING',
    icon: 'zap',
    keywords: ['intuition storm', '3 minute storm', 'blitz intuition', 'rapid moves']
  },
  {
    id: 'maneuvers',
    path: '/maneuvers',
    title: 'Maneuvers Flow',
    subtitle: 'Play multi-move GM piece reroutes',
    group: 'TRAINING',
    icon: 'activity',
    keywords: ['maneuvers', 'maneuver', 'maneuvers flow', 'reroute', 'knight route', 'piece maneuver']
  },
  {
    id: 'opening-weakness',
    path: '/opening-weakness',
    title: 'Opening Weakness Finder',
    subtitle: 'Lichess · Chess.com · OTB opening scan',
    group: 'DATABASE',
    icon: 'shield',
    keywords: ['opening weakness finder', 'otb weakness', 'lichess opening leaks', 'chesscom opening leaks']
  },
  {
    id: 'dashboard',
    path: '/dashboard',
    title: 'Dashboard',
    subtitle: 'Overview · Daily readiness',
    group: 'WORKSPACE',
    icon: 'home',
    keywords: ['dashboard', 'today', 'home', 'overview', 'summary']
  },
  {
    id: 'review',
    path: '/review',
    title: 'Game Review',
    subtitle: 'Engine review · Coach HUD',
    group: 'WORKSPACE',
    icon: 'chart',
    keywords: ['review', 'pgn', 'import', 'analyse', 'analyze', 'coach', 'stockfish']
  },
  {
    id: 'analysis',
    path: '/analysis',
    title: 'Analysis Board',
    subtitle: 'Free board · Multi-PV engine',
    group: 'WORKSPACE',
    icon: 'cpu',
    keywords: ['analysis', 'board', 'engine', 'variations', 'lines']
  },
  {
    id: 'library',
    path: '/library',
    title: 'Game Library',
    subtitle: 'Saved reviews · Local archive',
    group: 'WORKSPACE',
    icon: 'file',
    keywords: ['library', 'saved', 'archive', 'history', 'collection']
  },
  {
    id: 'puzzles',
    path: '/puzzles',
    title: 'Puzzles',
    subtitle: 'Adaptive tactical solver',
    group: 'WORKSPACE',
    icon: 'target',
    keywords: ['puzzles', 'puzzle', 'solve', 'solver']
  },
  {
    id: 'dna',
    path: '/dna',
    title: 'Chess DNA',
    subtitle: 'Style radar · Strengths profile',
    group: 'WORKSPACE',
    icon: 'activity',
    keywords: ['chess dna', 'profile', 'style', 'stats', 'report', 'elo']
  },
  {
    id: 'settings',
    path: '/settings',
    title: 'Settings',
    subtitle: 'Accounts · Engine · Appearance',
    group: 'WORKSPACE',
    icon: 'settings',
    keywords: ['settings', 'preferences', 'accounts', 'theme', 'shortcuts', 'config']
  }
]);

/**
 * Canonical Command Palette directory entries.
 * Combines the 8 flagship flat routes with core workspace pages.
 */
export const COMMAND_PALETTE_ITEMS = Object.freeze([
  ...FLAT_MODULE_ROUTES.map((route) => Object.freeze({
    id: route.id,
    path: route.path,
    title: route.title,
    subtitle: route.subtitle,
    group: route.group,
    icon: route.icon,
    flagship: true,
    keywords: Object.freeze([...route.keywords])
  })),
  ...WORKSPACE_COMMAND_ITEMS.map((item) => Object.freeze({
    ...item,
    flagship: false,
    keywords: Object.freeze([...item.keywords])
  }))
]);

const DEFAULT_FUSE = new Fuse(COMMAND_PALETTE_ITEMS, COMMAND_PALETTE_FUSE_OPTIONS);

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9/+\s-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Optimal String Alignment (Damerau-Levenshtein) edit distance.
 * Treats adjacent character transpositions (e.g. "clokc", "tactisc", "bludner")
 * as a single edit so fast typing mistakes match cleanly.
 */
export function damerauLevenshteinDistance(a, b) {
  const s = normalizeText(a);
  const t = normalizeText(b);
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let best = Math.min(
        dp[i - 1][j] + 1,      // deletion
        dp[i][j - 1] + 1,      // insertion
        dp[i - 1][j - 1] + cost // substitution
      );
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + 1); // adjacent transposition
      }
      dp[i][j] = best;
    }
  }
  return dp[m][n];
}

function itemSearchTerms(item) {
  const titleWords = normalizeText(item.title).split(' ').filter(Boolean);
  const pathTerm = normalizeText(item.path).replace(/^\//, '');
  const keywordTerms = (item.keywords || []).map(normalizeText).filter(Boolean);
  const keywordWords = keywordTerms.flatMap((kw) => kw.split(' ').filter(Boolean));
  const subtitleWords = normalizeText(item.subtitle).split(' ').filter(Boolean);
  return {
    title: normalizeText(item.title),
    pathTerm,
    keywordTerms,
    words: [...new Set([...titleWords, pathTerm, ...keywordTerms, ...keywordWords, ...subtitleWords].filter(Boolean))]
  };
}

/**
 * Returns a normalized fuzzy distance score in [0, 1] for a single query token
 * against an item's terms using Damerau-Levenshtein (0 = exact, lower is better),
 * or null when outside the typo tolerance window.
 */
function bestTokenEditRatio(token, terms) {
  if (!token) return 0;
  let best = null;

  for (const candidate of terms.words) {
    if (candidate === token) return 0;
    if (candidate.startsWith(token) && token.length >= 2) {
      best = best === null ? 0.06 : Math.min(best, 0.06);
      continue;
    }
    if (token.length < 3 || candidate.length < 3) continue;

    // Compare full candidate AND prefix slice of matching length for partial-word typos
    const maxEdits = token.length <= 4 ? 1 : 2;
    const distFull = damerauLevenshteinDistance(token, candidate);
    const prefixSlice = candidate.length > token.length ? candidate.slice(0, token.length) : candidate;
    const distPrefix = prefixSlice !== candidate ? damerauLevenshteinDistance(token, prefixSlice) : distFull;

    const effectiveDist = Math.min(distFull, distPrefix + 0.15);
    const maxLen = Math.max(token.length, distFull <= distPrefix ? candidate.length : prefixSlice.length);
    const ratio = effectiveDist / maxLen;

    if (Math.floor(effectiveDist) <= maxEdits && ratio <= COMMAND_PALETTE_FUSE_OPTIONS.threshold) {
      best = best === null ? ratio : Math.min(best, ratio);
    }
  }

  return best;
}

function createFuseInstance(items) {
  return items === COMMAND_PALETTE_ITEMS
    ? DEFAULT_FUSE
    : new Fuse(items, COMMAND_PALETTE_FUSE_OPTIONS);
}

/**
 * Computes a combined ranking penalty (lower = stronger match) using Fuse.js
 * fuzzy search plus Damerau-Levenshtein typo tolerance for adjacent-key swaps
 * and multi-token queries.
 */
export function searchCommandPalette(query, items = COMMAND_PALETTE_ITEMS) {
  const trimmed = normalizeText(query);
  if (!trimmed) {
    return [...items];
  }

  const fuse = createFuseInstance(items);
  const fuseScores = new Map();

  // 1. Primary Fuse.js fuzzy search on the full query
  for (const hit of fuse.search(trimmed)) {
    const score = typeof hit.score === 'number' ? hit.score : 0.5;
    fuseScores.set(hit.item.id, score);
  }

  // 2. Token-level Fuse.js + Damerau-Levenshtein evaluation for multi-word
  // queries and adjacent-key typos (e.g., "endgane", "opemimg", "pawn structre")
  const tokens = trimmed.split(' ').filter(Boolean);
  const scored = [];

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const terms = itemSearchTerms(item);
    const fullFuseScore = fuseScores.has(item.id) ? fuseScores.get(item.id) : null;

    let tokenPenaltySum = 0;
    let allTokensMatched = true;

    for (const token of tokens) {
      const editRatio = bestTokenEditRatio(token, terms);
      if (editRatio !== null) {
        tokenPenaltySum += editRatio;
        continue;
      }
      // Fall back to Fuse.js on this individual token
      const tokenHits = fuse.search(token);
      const tokenHit = tokenHits.find((h) => h.item.id === item.id);
      if (tokenHit && typeof tokenHit.score === 'number' && tokenHit.score <= COMMAND_PALETTE_FUSE_OPTIONS.threshold) {
        tokenPenaltySum += tokenHit.score;
      } else {
        allTokensMatched = false;
        break;
      }
    }

    if (!allTokensMatched && fullFuseScore === null) {
      continue;
    }

    const avgTokenScore = allTokensMatched ? tokenPenaltySum / tokens.length : 0.55;
    let combined = fullFuseScore !== null
      ? Math.min(fullFuseScore, avgTokenScore) * 0.7 + Math.max(fullFuseScore, avgTokenScore) * 0.3
      : avgTokenScore + 0.05;

    // Exact keyword/title/path boosts ensure canonical chess synonyms
    // ("guess", "master", "game", "tank", "mate", "structure") rank #1 cleanly.
    if (terms.title === trimmed || terms.pathTerm === trimmed) {
      combined -= 0.25;
    } else if (terms.keywordTerms.includes(trimmed)) {
      combined -= 0.22;
    } else if (terms.keywordTerms.some((kw) => kw.startsWith(trimmed)) || terms.title.startsWith(trimmed)) {
      combined -= 0.1;
    }

    if (item.flagship) {
      combined -= 0.14;
    }

    scored.push({ item, score: combined, index });
  }

  return scored
    .sort((a, b) => (a.score - b.score) || (a.index - b.index))
    .map((entry) => entry.item);
}

/**
 * Groups fuzzy-matched Command Palette items under quiet visual headers
 * (ANALYSIS, TRAINING, DATABASE, WORKSPACE). When searching, groups are
 * ordered by their highest-ranked matched item so the best match always sits
 * at the very top of the palette.
 */
export function groupCommandPaletteResults(query, items = COMMAND_PALETTE_ITEMS) {
  const trimmed = normalizeText(query);
  const matched = searchCommandPalette(trimmed, items);
  if (!matched.length) return [];

  const buckets = new Map();
  for (const item of matched) {
    if (!buckets.has(item.group)) buckets.set(item.group, []);
    buckets.get(item.group).push(item);
  }

  if (!trimmed) {
    return COMMAND_PALETTE_GROUP_ORDER
      .filter((name) => buckets.has(name))
      .map((name) => ({ name, items: buckets.get(name) }));
  }

  return [...buckets.entries()].map(([name, groupItems]) => ({
    name,
    items: groupItems
  }));
}
