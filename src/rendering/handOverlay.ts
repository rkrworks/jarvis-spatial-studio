import type { GestureSnapshot } from '../types/spatial';
import { GESTURE_LABELS } from '../gestures/gestureEngine';
import { FINGERTIP_INDICES, HAND_CONNECTIONS } from '../tracking/handTracker';
import { PINCH_FINGERS } from '../tracking/pinchDetector';

/**
 * Draw crisp CAD hand skeletons, pre-commit progress rings, resolved action badges,
 * destructive confirmation prompt, and optional pinch debug telemetry overlay.
 */
export function drawHandSkeletonOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  snapshot: GestureSnapshot,
  options: {
    video?: HTMLVideoElement | null;
    mirror?: boolean;
    showVideo?: boolean;
    showLabels?: boolean;
    showPinchDebug?: boolean;
    subtle?: boolean;
  } = {},
): void {
  ctx.clearRect(0, 0, width, height);

  if (options.showVideo && options.video && options.video.readyState >= 2) {
    ctx.save();
    if (options.mirror) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.globalAlpha = 0.85;
    ctx.drawImage(options.video, 0, 0, width, height);
    ctx.restore();

    ctx.fillStyle = 'rgba(22, 30, 38, 0.25)';
    ctx.fillRect(0, 0, width, height);
  }

  for (const hand of snapshot.hands) {
    const state = snapshot.handStates[hand.handedness];
    const lm = hand.landmarks;
    if (lm.length < 21) continue;

    const isRight = hand.handedness === 'Right';
    const baseColor = hand.occluded
      ? 'rgba(130, 140, 152, 0.55)'
      : isRight
        ? 'rgba(22, 104, 197, 0.92)'
        : 'rgba(224, 138, 0, 0.92)';
    const alphaScale = options.subtle ? 0.7 : 1;

    ctx.save();
    ctx.globalAlpha = alphaScale;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.strokeStyle = baseColor;
    ctx.lineWidth = options.subtle ? 1.5 : 1.75;
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.moveTo(lm[a].x * width, lm[a].y * height);
      ctx.lineTo(lm[b].x * width, lm[b].y * height);
    }
    ctx.stroke();

    // Joint nodes
    for (let i = 0; i < 21; i++) {
      const x = lm[i].x * width;
      const y = lm[i].y * height;
      const isTip = (FINGERTIP_INDICES as readonly number[]).includes(i);
      const r = isTip ? 3.5 : 2;
      ctx.fillStyle = isTip ? '#FFFFFF' : baseColor;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      if (isTip) {
        ctx.strokeStyle = baseColor;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x, y, r + 2, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Pinch cue ring at thumb-index midpoint
    const px = hand.pinchPoint.x * width;
    const py = hand.pinchPoint.y * height;
    const isPinching = Boolean(state?.pinching);
    const flash = state && state.acceptedFlashMs > 0 ? 1 : 0;

    if (isPinching) {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, 10, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(22, 104, 197, 0.35)';
      ctx.beginPath();
      ctx.arc(px, py, 8, 0, Math.PI * 2);
      ctx.fill();
    } else if (state && state.dwellProgress > 0.08 && state.candidateGesture && state.candidateGesture !== 'none') {
      // Pre-commit hold progress ring around palm / index tip
      const rx = hand.indexTip.x * width;
      const ry = hand.indexTip.y * height;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(rx, ry, 14, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#1668C5';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(rx, ry, 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * state.dwellProgress);
      ctx.stroke();

      if (state.pendingActionLabel && options.showLabels) {
        const txt = state.pendingActionLabel;
        ctx.font = '500 10px "IBM Plex Sans", system-ui, sans-serif';
        const tw = ctx.measureText(txt).width;
        const bx = Math.max(4, Math.min(width - tw - 12, rx - tw * 0.5 - 5));
        const by = Math.max(4, ry - 34);
        ctx.fillStyle = 'rgba(31, 38, 45, 0.9)';
        ctx.fillRect(bx, by, tw + 10, 17);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(txt, bx + 5, by + 12);
      }
    }

    // Accepted gesture ring pulse
    if (flash) {
      const cx = hand.palmCenter.x * width;
      const cy = hand.palmCenter.y * height;
      const t = 1 - Math.min(1, (state?.acceptedFlashMs ?? 0) / 340);
      ctx.strokeStyle = `rgba(22, 104, 197, ${(1 - t) * 0.9})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 16 + t * 22, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Handedness + active gesture badge
    if (options.showLabels) {
      const cx = hand.palmCenter.x * width;
      const cy = hand.palmCenter.y * height;
      const gLabel = state ? GESTURE_LABELS[state.activeGesture] : 'Idle';
      const txt = `${hand.handedness[0]} · ${gLabel}`;
      ctx.font = '500 10px "IBM Plex Mono", ui-monospace, monospace';
      const tw = ctx.measureText(txt).width;
      const bx = Math.max(4, Math.min(width - tw - 14, cx - tw * 0.5 - 5));
      const by = Math.max(4, Math.min(height - 20, cy + 18));
      ctx.fillStyle = 'rgba(31, 38, 45, 0.88)';
      ctx.fillRect(bx, by, tw + 10, 16);
      ctx.strokeStyle = baseColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, tw + 10, 16);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(txt, bx + 5, by + 11.5);
    }

    ctx.restore();
  }

  // Two-hand coupling line
  if (snapshot.hands.length === 2) {
    const [h0, h1] = snapshot.hands;
    const x0 = h0.pinchPoint.x * width;
    const y0 = h0.pinchPoint.y * height;
    const x1 = h1.pinchPoint.x * width;
    const y1 = h1.pinchPoint.y * height;
    const active = Boolean(snapshot.twoHand?.active);

    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = active ? 'rgba(22, 104, 197, 0.95)' : 'rgba(130, 140, 152, 0.5)';
    ctx.lineWidth = active ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
  }

  // Pinch debug telemetry overlay (Part 1, item 8)
  if (options.showPinchDebug && snapshot.hands.length > 0 && !options.subtle) {
    ctx.save();
    ctx.font = '500 9.5px "IBM Plex Mono", ui-monospace, monospace';
    let y = 10;
    for (const hand of snapshot.hands) {
      const p = hand.pinches;
      if (!p) continue;
      const boxH = 14 + PINCH_FINGERS.length * 12;
      ctx.fillStyle = 'rgba(20, 26, 32, 0.84)';
      ctx.fillRect(6, y, Math.min(width - 12, 236), boxH);
      ctx.fillStyle = '#E5ECF3';
      ctx.fillText(`${hand.handedness} Pinch Debug (3D cm · 2D/W · pass)`, 10, y + 10);
      y += 14;
      for (const f of PINCH_FINGERS) {
        const d = p[f];
        const tag = f[0].toUpperCase();
        const st = d.pinching ? 'PINCH' : d.blockedReason ? 'BLK' : 'open';
        const line = `${tag}: ${d.worldDistCm.toFixed(1)}cm ${d.worldPass ? '✓' : '×'} · ${d.screenPalmRatio.toFixed(2)} ${d.screenPass ? '✓' : '×'} · ${st}`;
        ctx.fillStyle = d.pinching ? '#60A5FA' : d.blockedReason ? '#F59E0B' : '#CBD5E1';
        ctx.fillText(line, 10, y + 8);
        y += 12;
      }
      y += 6;
    }
    ctx.restore();
  }

  // Destructive confirmation banner
  if (snapshot.pendingConfirm) {
    const txt = snapshot.pendingConfirm.label;
    ctx.save();
    ctx.font = '600 11px "IBM Plex Sans", system-ui, sans-serif';
    const tw = ctx.measureText(txt).width;
    const bx = Math.max(8, (width - tw - 20) * 0.5);
    const by = Math.max(8, height - 34);
    ctx.fillStyle = '#B3261E';
    ctx.fillRect(bx, by, tw + 20, 24);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(txt, bx + 10, by + 16);
    ctx.restore();
  }
}
