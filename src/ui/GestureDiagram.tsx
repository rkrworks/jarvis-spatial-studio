import type { GestureName } from '../types/spatial';

/**
 * Minimal CAD schematic SVG diagrams showing hand pose & motion arrow for each of the 10 new gestures.
 * Pure vector linework using CSS tokens (no violet, no emoji clutter, crisp at light & dark themes).
 */
export function GestureDiagram({ gesture }: { gesture: GestureName }) {
  const s = 'currentColor';
  const a = 'var(--selection)';
  const h = 'var(--hover-accent)';

  const hand = (cx: number, fingers: number[], open = false) => (
    <g key={cx}>
      <rect x={cx - 6} y={24} width={12} height={11} rx={3} fill="none" stroke={s} strokeWidth={1.3} />
      {fingers.map((ext, i) => {
        const fx = cx - 5 + i * 3.3;
        const len = ext ? (open ? 12 : 11) : 4;
        return (
          <line
            key={i}
            x1={fx}
            y1={24}
            x2={fx + (i === 0 ? -3 : i === 4 ? 2 : 0)}
            y2={24 - len}
            stroke={ext ? a : s}
            strokeWidth={ext ? 1.8 : 1.2}
            strokeLinecap="round"
          />
        );
      })}
    </g>
  );

  return (
    <svg width="78" height="42" viewBox="0 0 78 42" className="gesture-diagram" aria-hidden="true">
      {(gesture === 'camera_zoom_in' || gesture === 'camera_zoom_out') && (
        <>
          {hand(22, [0, 1, 0, 0, 0])}
          {hand(56, [0, 1, 0, 0, 0])}
          {gesture === 'camera_zoom_in' ? (
            <>
              <path d="M27 12 L36 12 M33 9 L36 12 L33 15" fill="none" stroke={h} strokeWidth={1.4} strokeLinecap="round" />
              <path d="M51 12 L42 12 M45 9 L42 12 L45 15" fill="none" stroke={h} strokeWidth={1.4} strokeLinecap="round" />
            </>
          ) : (
            <>
              <path d="M36 12 L27 12 M30 9 L27 12 L30 15" fill="none" stroke={h} strokeWidth={1.4} strokeLinecap="round" />
              <path d="M42 12 L51 12 M48 9 L51 12 L48 15" fill="none" stroke={h} strokeWidth={1.4} strokeLinecap="round" />
            </>
          )}
        </>
      )}
      {(gesture === 'explode_assembly' || gesture === 'reassemble_assembly') && (
        <>
          <circle cx={24} cy={22} r={7} fill="none" stroke={s} strokeWidth={1.5} />
          <circle cx={54} cy={22} r={7} fill="none" stroke={s} strokeWidth={1.5} />
          {gesture === 'explode_assembly' ? (
            <>
              <path d="M15 22 L7 22 M10 19 L7 22 L10 25" fill="none" stroke={h} strokeWidth={1.5} strokeLinecap="round" />
              <path d="M63 22 L71 22 M68 19 L71 22 L68 25" fill="none" stroke={h} strokeWidth={1.5} strokeLinecap="round" />
            </>
          ) : (
            <>
              <path d="M33 22 L38 22 M35 19 L38 22 L35 25" fill="none" stroke={h} strokeWidth={1.5} strokeLinecap="round" />
              <path d="M45 22 L40 22 M43 19 L40 22 L43 25" fill="none" stroke={h} strokeWidth={1.5} strokeLinecap="round" />
            </>
          )}
        </>
      )}
      {gesture === 'duplicate_flick' && (
        <>
          {hand(36, [1, 1, 0, 0, 0])}
          <circle cx={34} cy={14} r={3} fill="none" stroke={a} strokeWidth={1.4} />
          <path d="M48 27 L48 9 M44 13 L48 9 L52 13" fill="none" stroke={h} strokeWidth={1.6} strokeLinecap="round" />
        </>
      )}
      {gesture === 'isolate_selection' && (
        <>
          {hand(24, [1, 1, 1, 1, 1], true)}
          {hand(54, [0, 1, 0, 0, 0])}
          <circle cx={54} cy={10} r={3} fill="none" stroke={h} strokeWidth={1.2} />
        </>
      )}
      {gesture === 'show_all_objects' && (
        <>
          {hand(24, [1, 1, 1, 1, 1], true)}
          {hand(54, [1, 1, 1, 1, 1], true)}
          <path d="M13 18 L5 18 M8 15 L5 18 L8 21" fill="none" stroke={h} strokeWidth={1.4} strokeLinecap="round" />
          <path d="M65 18 L73 18 M70 15 L73 18 L70 21" fill="none" stroke={h} strokeWidth={1.4} strokeLinecap="round" />
        </>
      )}
      {gesture === 'section_view_toggle' && (
        <>
          {hand(22, [1, 1, 0, 0, 0])}
          {hand(54, [1, 1, 0, 0, 0])}
          <line x1={39} y1={6} x2={39} y2={36} stroke={h} strokeWidth={1.3} strokeDasharray="3 2" />
          <path d="M63 14 L69 9 M69 9 L64 9 M69 9 L69 14" fill="none" stroke={a} strokeWidth={1.3} strokeLinecap="round" />
        </>
      )}
      {gesture === 'lock_selection' && (
        <>
          {hand(39, [1, 1, 1, 0, 0])}
          <rect x={54} y={18} width={10} height={8} rx={1.5} fill="none" stroke={h} strokeWidth={1.4} />
          <path d="M56 18 V15 a3 3 0 0 1 6 0 V18" fill="none" stroke={h} strokeWidth={1.4} />
        </>
      )}
      {gesture === 'toggle_precision_grid' && (
        <>
          <line x1={18} y1={24} x2={46} y2={24} stroke={a} strokeWidth={2.2} strokeLinecap="round" />
          <path d="M22 16 A12 12 0 0 1 42 16" fill="none" stroke={h} strokeWidth={1.4} />
          <path d="M39 13 L42 16 L38 17" fill="none" stroke={h} strokeWidth={1.3} strokeLinecap="round" />
          <path d="M53 14 H69 M53 21 H69 M53 28 H69 M59 10 V32 M65 10 V32" stroke={s} strokeWidth={0.9} opacity={0.65} />
        </>
      )}
    </svg>
  );
}
