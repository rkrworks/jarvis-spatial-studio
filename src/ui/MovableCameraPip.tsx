import { useRef, useState } from 'react';
import { GripHorizontal, X } from 'lucide-react';
import type { CameraStatus, TrackingStatus } from '../types/spatial';
import { useCadStore } from '../scene/cadStore';

interface MovableCameraPipProps {
  visible: boolean;
  cameraStatus: CameraStatus;
  trackingStatus: TrackingStatus;
  handsCount: number;
  pipCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  onClose: () => void;
}

/**
 * Small, movable floating camera preview (Phase 2).
 * Stays completely hidden until the camera is enabled.
 */
export function MovableCameraPip({
  visible,
  cameraStatus,
  trackingStatus,
  handsCount,
  pipCanvasRef,
  onClose,
}: MovableCameraPipProps) {
  const [pos, setPos] = useState({ x: 256, y: 64 });
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  const cue = useCadStore((s) => s.handActionCue);

  if (!visible) return null;

  const onPointerDown = (e: React.PointerEvent) => {
    dragRef.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    setPos({
      x: Math.max(8, Math.min(window.innerWidth - 260, e.clientX - dragRef.current.dx)),
      y: Math.max(48, Math.min(window.innerHeight - 230, e.clientY - dragRef.current.dy)),
    });
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  const label =
    trackingStatus === 'tracking'
      ? `${handsCount} hand${handsCount === 1 ? '' : 's'} tracked`
      : cameraStatus === 'ready'
        ? 'Ready for hands'
        : cameraStatus === 'requesting'
          ? 'Requesting webcam…'
          : 'Camera unavailable';

  return (
    <div className="movable-pip" style={{ left: pos.x, top: pos.y }} role="region" aria-label="Webcam hand tracking preview">
      <div
        className="movable-pip__bar"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        <GripHorizontal size={13} />
        <span style={{ flex: 1 }}>{label}</span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close camera preview">
          <X size={12} />
        </button>
      </div>
      <canvas ref={pipCanvasRef} width={248} height={186} className="movable-pip__canvas" />
      <div className="movable-pip__cue">{cue}</div>
    </div>
  );
}
