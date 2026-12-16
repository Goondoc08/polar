import type { NodeStatus } from '../domain/types';

export const STATUS_LABEL: Record<NodeStatus, string> = {
  locked: 'Locked',
  available: 'Available',
  practicing: 'Practicing',
  mastered: 'Mastered',
};

/** Status by shape, not colour: locked = barred square, available = open circle,
 *  practicing = half circle, mastered = solid diamond. */
export function NodeStatusGlyph({ status }: { status: NodeStatus }) {
  const common = { width: 22, height: 22, viewBox: '0 0 22 22', 'aria-hidden': true, focusable: false } as const;
  const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 } as const;
  switch (status) {
    case 'locked':
      return (
        <svg {...common}>
          <rect x="3.5" y="3.5" width="15" height="15" {...stroke} />
          <path d="M7 11h8" {...stroke} />
        </svg>
      );
    case 'available':
      return (
        <svg {...common}>
          <circle cx="11" cy="11" r="7.5" {...stroke} />
        </svg>
      );
    case 'practicing':
      return (
        <svg {...common}>
          <circle cx="11" cy="11" r="7.5" {...stroke} />
          <path d="M11 3.5a7.5 7.5 0 0 1 0 15z" fill="currentColor" />
        </svg>
      );
    case 'mastered':
      return (
        <svg {...common}>
          <path d="M11 2.5 19.5 11 11 19.5 2.5 11z" fill="currentColor" />
        </svg>
      );
  }
}
