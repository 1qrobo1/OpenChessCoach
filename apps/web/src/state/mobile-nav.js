import { pageById } from './navigation.js';

export const MOBILE_PRIMARY_TABS = Object.freeze([
  { id: 'dashboard', label: 'Today', icon: 'home' },
  { id: 'review', label: 'Review', icon: 'chart' },
  { id: 'analysis', label: 'Analysis', icon: 'cpu' },
  { id: 'puzzles', label: 'Puzzles', icon: 'target' }
]);

const PRIMARY_TAB_IDS = new Set(MOBILE_PRIMARY_TABS.map((tab) => tab.id));

export const MOBILE_MORE_SECTIONS = Object.freeze([
  {
    title: 'Train',
    pages: ['endgames', 'telemetry', 'openings', 'sparring', 'shield', 'woodpecker', 'training', 'conversion']
  },
  {
    title: 'Progress',
    pages: ['daily', 'dna', 'library', 'courses', 'leaderboard']
  },
  {
    title: 'Workspace',
    pages: ['coach', 'account', 'styles', 'settings']
  }
]);

export function resolveMobileActiveTab(section) {
  if (PRIMARY_TAB_IDS.has(section)) return section;
  if (section === 'puzzle-analysis') return 'puzzles';
  return 'more';
}

export function buildMobileMoreGroups() {
  return MOBILE_MORE_SECTIONS.map((group) => ({
    title: group.title,
    items: group.pages
      .map((id) => pageById(id))
      .filter(Boolean)
  })).filter((group) => group.items.length > 0);
}
