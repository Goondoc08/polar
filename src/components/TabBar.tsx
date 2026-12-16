import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

const glyph = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, 'aria-hidden': true } as const;

const TABS: Array<{ to: string; label: string; icon: ReactNode; end?: boolean }> = [
  {
    to: '/',
    label: 'Home',
    end: true,
    icon: (
      <svg {...glyph}>
        <path d="M3 11 12 4l9 7M5.5 9.5V20h13V9.5M10 20v-5h4v5" />
      </svg>
    ),
  },
  {
    to: '/map',
    label: 'Map',
    icon: (
      <svg {...glyph}>
        <path d="M4 18 9 7l6 10 5-11" />
        <circle cx="4" cy="18" r="1.6" />
        <circle cx="9" cy="7" r="1.6" />
        <circle cx="15" cy="17" r="1.6" />
        <circle cx="20" cy="6" r="1.6" />
      </svg>
    ),
  },
  {
    to: '/dossier',
    label: 'Dossier',
    icon: (
      <svg {...glyph}>
        <path d="M3 7h7l2 2h9v11H3zM3 7V5h6l2 2" />
      </svg>
    ),
  },
  {
    to: '/stats',
    label: 'Stats',
    icon: (
      <svg {...glyph}>
        <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
      </svg>
    ),
  },
];

export function TabBar() {
  return (
    <nav className="tabbar" aria-label="Main">
      <div className="tabbar__inner">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end}>
            {t.icon}
            <span>{t.label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
