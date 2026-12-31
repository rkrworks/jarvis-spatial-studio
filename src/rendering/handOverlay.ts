import type { GestureSnapshot } from '../types/spatial';
import { GESTURE_LABELS } from '../gestures/gestureEngine';
import { FINGERTIP_INDICES, HAND_CONNECTIONS } from '../tracking/handTracker';

/**
 * Draw crisp glowing holographic hand skeletons over either the PIP webcam canvas
 * or the translucent full-viewport interaction overlay.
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
    ctx.globalAlpha = 0.78;
    ctx.drawImage(options.video, 0, 0, width, height);
    ctx.restore();

    // Subtle navy tint so cyan skeleton pops cleanly without harshness
    ctx.fillStyle = 'rgba(6, 12, 24, 0.34)';
    ctx.fillRect(0, 0, width, height);
  }

  for (const hand of snapshot.hands) {
    const state = snapshot.handStates[hand.handedness];
    const lm = hand.landmarks;
    if (lm.length < 21) continue;

    const isRight = hand.handedness === 'Right';
    const baseColor = hand.occluded
      ? 'rgba(148, 163, 184, 0.45)'
      : isRight
        ? 'rgba(34, 211, 238, 0.92)'
        : 'rgba(96, 165, 250, 0.92)';
    const glowColor = isRight ? 'rgba(34, 211, 238, 0.42)' : 'rgba(96, 165, 250, 0.38)';
    const alphaScale = options.subtle ? 0.65 : 1;

    ctx.save();
    ctx.globalAlpha = alphaScale;

    // Bone connections with soft restrained outer pass (cheap vs canvas shadowBlur!)
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.strokeStyle = glowColor;
    ctx.lineWidth = options.subtle ? 4.5 : 5;
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.moveTo(lm[a].x * width, lm[a].y * height);
      ctx.lineTo(lm[b].x * width, lm[b].y * height);
    }
    ctx.stroke();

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
      const r = isTip ? (options.subtle ? 3.5 : 4) : 2.1;

      ctx.fillStyle = isTip ? '#edf2f7' : baseColor;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();

      if (isTip) {
        ctx.strokeStyle = baseColor;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(x, y, r + 2.8, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Pinch cue ring at thumb-index midpoint
    const px = hand.pinchPoint.x * width;
    const py = hand.pinchPoint.y * height;
    const isPinching = Boolean(state?.pinching);
    const flash = state && state.acceptedFlashMs > 0 ? 1 : 0;

    if (isPinching) {
      ctx.strokeStyle = '#edf2f7';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, options.subtle ? 11 : 10, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(34, 211, 238, 0.35)';
      ctx.beginPath();
      ctx.arc(px, py, options.subtle ? 8 : 7, 0, Math.PI * 2);
      ctx.fill();
    } else if (state && state.dwellProgress > 0.12 && state.rawGesture !== 'none') {
      // Dwell confirmation progress arc around index tip
      const ix = hand.indexTip.x * width;
      const iy = hand.indexTip.y * height;
      ctx.strokeStyle = baseColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ix, iy, 12, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * state.dwellProgress);
      ctx.stroke();
    }

    // Accepted gesture ring pulse
    if (flash) {
      const cx = hand.palmCenter.x * width;
      const cy = hand.palmCenter.y * height;
      const t = 1 - Math.min(1, (state?.acceptedFlashMs ?? 0) / 340);
      ctx.strokeStyle = `rgba(52, 211, 153, ${(1 - t) * 0.9})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 18 + t * 24, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Minimal crisp handedness + gesture label near palm
    if (options.showLabels) {
      const cx = hand.palmCenter.x * width;
      const cy = hand.palmCenter.y * height;
      const gLabel = state ? GESTURE_LABELS[state.activeGesture] : 'Idle';
      const txt = `${hand.handedness[0]} · ${gLabel}`;
      ctx.font = '500 10px "JetBrains Mono", ui-monospace, monospace';
      const tw = ctx.measureText(txt).width;
      const bx = Math.max(4, Math.min(width - tw - 14, cx - tw * 0.5 - 5));
      const by = Math.max(4, Math.min(height - 20, cy + 20));
      ctx.fillStyle = 'rgba(6, 10, 18, 0.82)';
      ctx.fillRect(bx, by, tw + 10, 16);
      ctx.strokeStyle = baseColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, tw + 10, 16);
      ctx.fillStyle = '#edf2f7';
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
    ctx.strokeStyle = active ? 'rgba(52, 211, 153, 0.9)' : 'rgba(148, 179, 214, 0.4)';
    ctx.lineWidth = active ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
  }
}
