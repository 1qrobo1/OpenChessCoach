import { Bot, Compass, KeyRound, Palette, SlidersHorizontal } from 'lucide-react';

export const SETTINGS_SECTIONS = [
  { id: 'navigation', label: 'Navigation', icon: Compass, description: 'Top bar, folders and search shortcut.' },
  { id: 'review', label: 'Review', icon: SlidersHorizontal, description: 'Default engine depth for new reviews.' },
  { id: 'accounts', label: 'Accounts', icon: KeyRound, description: 'Public rating accounts and Lichess study import.' },
  { id: 'coach', label: 'Coach', icon: Bot, description: 'OpenCoach features and provider.' },
  { id: 'appearance', label: 'Appearance', icon: Palette, description: 'Visual styles, Liquid Glass, navigation shell, and chess feedback.' }
];

export function SettingsSubnav({ active = 'review', onSelect }) {
  return <nav className="settings-subnav" aria-label="Settings sections">
    {SETTINGS_SECTIONS.map(({ id, label, icon: Icon }) => <button
      key={id}
      type="button"
      className={`settings-subnav-item${active === id ? ' is-active' : ''}`}
      aria-current={active === id ? 'page' : undefined}
      onClick={() => onSelect?.(id)}
    >
      <Icon size={16} aria-hidden="true" />
      <span>{label}</span>
    </button>)}
  </nav>;
}
