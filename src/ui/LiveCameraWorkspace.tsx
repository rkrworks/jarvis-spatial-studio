import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Box,
  Crosshair,
  Eye,
  Layers,
  Maximize2,
  Move,
  Ruler,
  Scan,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { CameraManager, CameraDeviceInfo } from '../camera/cameraManager';
import type { HandTracker } from '../tracking/handTracker';
import type { GestureEngine } from '../gestures/gestureEngine';
import { CAMERA_RESOLUTIONS, type CameraStatus, type GestureSnapshot, type TrackingStatus } from '../types/spatial';
import { useSceneStore } from '../scene/sceneStore';
import { useCameraModeStore, type CameraSubMode, type CameraTool } from '../cameraMode/cameraModeStore';
import {
  computeVideoDisplayRect,
  hitTestQuad,
  normToCanvas,
  rawVideoNormToCanvas,
  canvasToNorm,
  type Pt2,
  type VideoDisplayRect,
} from '../cameraMode/coordinateMap';
import { QuadDetector, type DetectionResult } from '../vision/quadDetector';
import { QuadTracker, type TrackedQuad } from '../vision/quadTracker';
import { buildPlaneCalibration, formatCameraDistance } from '../calibration/homography';
import { buildShapeProfilePoints, commitCameraQuadAs3D } from '../cameraMode/profileTo3D';
import { drawHandSkeletonOverlay } from '../rendering/handOverlay';

interface LiveCameraWorkspaceProps {
  cameraRef: React.RefObject<CameraManager | null>;
  trackerRef: React.RefObject<HandTracker | null>;
  gestureRef: React.RefObject<GestureEngine | null>;
  cameraStatus: CameraStatus;
  trackingStatus: TrackingStatus;
  onStartCamera: (deviceId?: string, width?: number, height?: number) => Promise<void>;
  onStopAndExit: () => void;
}

const DET_W = 320;
const DET_H = 240;

export function LiveCameraWorkspace({
  cameraRef,
  trackerRef,
  gestureRef,
  cameraStatus,
  trackingStatus,
  onStartCamera,
  onStopAndExit,
}: LiveCameraWorkspaceProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const detCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const detectorRef = useRef<QuadDetector>(new QuadDetector());
  const trackerQuadRef = useRef<QuadTracker>(new QuadTracker());
  const trackedQuadsRef = useRef<TrackedQuad[]>([]);
  const lastDetRef = useRef<DetectionResult | null>(null);
  const displayRectRef = useRef<VideoDisplayRect | null>(null);
  const lastSnapRef = useRef<GestureSnapshot | null>(null);

  // Interactive drag state (corner / edge / center / shape drawing / measure)
  const dragRef = useRef<
    | { kind: 'corner'; cornerIndex: number }
    | { kind: 'edge'; edgeIndex: number; startPt: Pt2; startCorners: [Pt2, Pt2, Pt2, Pt2] }
    | { kind: 'move'; startPt: Pt2; startCorners: [Pt2, Pt2, Pt2, Pt2] }
    | { kind: 'draw'; startPt: Pt2; curPt: Pt2 }
    | { kind: 'measure'; startPt: Pt2; curPt: Pt2 }
    | null
  >(null);

  const [devices, setDevices] = useState<CameraDeviceInfo[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [extrudeCm, setExtrudeCm] = useState(18);
  const [bevelEnabled, setBevelEnabled] = useState(false);
  const [calWidthCm, setCalWidthCm] = useState(21.0); // Default A4 sheet width
  const [lastGestureNote, setLastGestureNote] = useState<string>('Point at a detected rectangle · Pinch to select');

  const displayLayout = useCameraModeStore((s) => s.displayLayout);
  const subMode = useCameraModeStore((s) => s.subMode);
  const activeTool = useCameraModeStore((s) => s.activeTool);
  const mirror = useCameraModeStore((s) => s.mirror);
  const resolutionIndex = useCameraModeStore((s) => s.resolutionIndex);
  const deviceId = useCameraModeStore((s) => s.deviceId);
  const detection = useCameraModeStore((s) => s.detection);
  const overlays = useCameraModeStore((s) => s.overlays);
  const selectedQuadId = useCameraModeStore((s) => s.selectedQuadId);
  const editedCorners = useCameraModeStore((s) => s.editedCorners);
  const previewExtrudeDepth = useCameraModeStore((s) => s.previewExtrudeDepth);
  const planeCalibration = useCameraModeStore((s) => s.planeCalibration);
  const stats = useCameraModeStore((s) => s.stats);

  const setDisplayLayout = useCameraModeStore((s) => s.setDisplayLayout);
  const setSubMode = useCameraModeStore((s) => s.setSubMode);
  const setActiveTool = useCameraModeStore((s) => s.setActiveTool);
  const setMirror = useCameraModeStore((s) => s.setMirror);
  const setResolutionIndex = useCameraModeStore((s) => s.setResolutionIndex);
  const setDeviceId = useCameraModeStore((s) => s.setDeviceId);
  const updateDetection = useCameraModeStore((s) => s.updateDetection);
  const updateOverlays = useCameraModeStore((s) => s.updateOverlays);
  const setSelectedQuad = useCameraModeStore((s) => s.setSelectedQuad);
  const setEditedCorners = useCameraModeStore((s) => s.setEditedCorners);
  const setPreviewExtrudeDepth = useCameraModeStore((s) => s.setPreviewExtrudeDepth);
  const setPlaneCalibration = useCameraModeStore((s) => s.setPlaneCalibration);
  const addMeasurement = useCameraModeStore((s) => s.addMeasurement);
  const clearMeasurements = useCameraModeStore((s) => s.clearMeasurements);

  // Attach shared CameraManager to our full-viewport <video> element and start automatically
  useEffect(() => {
    const cam = cameraRef.current;
    const vid = videoRef.current;
    if (cam && vid) {
      cam.attachVideoElement(vid);
      void cam.listDevices().then(setDevices);
    }
    const res = CAMERA_RESOLUTIONS[resolutionIndex] ?? CAMERA_RESOLUTIONS[1];
    if (cameraStatus !== 'ready' && cameraStatus !== 'requesting') {
      void onStartCamera(deviceId, res.width, res.height);
    }
  }, [cameraRef, videoRef]); // eslint-disable-line react-hooks/exhaustive-deps

  // Helper: convert raw unmirrored quad corners to displayed mirrored norm [0..1]
  const toMirroredNorm = useCallback(
    (rawCorners: readonly [Pt2, Pt2, Pt2, Pt2], isMirrored: boolean): [Pt2, Pt2, Pt2, Pt2] =>
      rawCorners.map((c) => ({ x: isMirrored ? 1 - c.x : c.x, y: c.y })) as [Pt2, Pt2, Pt2, Pt2],
    [],
  );

  // Find snap target (detected corners / edges / centres)
  const findSnapTarget = useCallback((normPt: Pt2, isMirrored: boolean): { pt: Pt2; label: string } | null => {
    let best: { pt: Pt2; label: string; d: number } | null = null;
    for (const q of trackedQuadsRef.current) {
      if (!q.stable) continue;
      const mc = toMirroredNorm(q.corners, isMirrored);
      for (let i = 0; i < 4; i++) {
        const d = Math.hypot(mc[i].x - normPt.x, mc[i].y - normPt.y);
        if (d < 0.03 && (!best || d < best.d)) best = { pt: mc[i], label: 'Corner', d };
      }
      const cx = (mc[0].x + mc[1].x + mc[2].x + mc[3].x) * 0.25;
      const cy = (mc[0].y + mc[1].y + mc[2].y + mc[3].y) * 0.25;
      const dc = Math.hypot(cx - normPt.x, cy - normPt.y);
      if (dc < 0.03 && (!best || dc < best.d)) best = { pt: { x: cx, y: cy }, label: 'Centre', d: dc };
    }
    return best ? { pt: best.pt, label: best.label } : null;
  }, [toMirroredNorm]);

  // Main live vision + hand overlay loop (reuses single shared MediaPipe tracker & gesture engine!)
  useEffect(() => {
    if (!detCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = DET_W;
      c.height = DET_H;
      detCanvasRef.current = c;
    }

    let rafId = 0;
    let lastDetectAt = 0;
    let frames = 0;
    let fpsWin = performance.now();
    let lastStatsPush = 0;
    let lastPinching = false;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const container = containerRef.current;
      const video = videoRef.current;
      const overlay = overlayRef.current;
      if (!container || !overlay) return;

      const cw = container.clientWidth;
      const ch = container.clientHeight;
      if (overlay.width !== cw || overlay.height !== ch) {
        overlay.width = cw;
        overlay.height = ch;
      }
      const ctx = overlay.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, cw, ch);

      const st = useCameraModeStore.getState();
      const vw = video?.videoWidth || 640;
      const vh = video?.videoHeight || 480;
      const fit = st.displayLayout === 'camera_first' ? 'cover' : 'contain';
      const rect = computeVideoDisplayRect(vw, vh, cw, ch, fit, st.mirror);
      displayRectRef.current = rect;

      frames++;
      if (now - fpsWin >= 600) {
        const fps = Math.round((frames * 1000) / (now - fpsWin));
        frames = 0;
        fpsWin = now;
        st.setStats({ fps, resolution: `${vw}×${vh}` });
      }

      // 1. Run quad detection at ~12 Hz (every 85 ms) using reused 320×240 offscreen buffer
      const videoReady = Boolean(video && video.readyState >= 2 && video.videoWidth > 0);
      if (videoReady && st.detection.enabled && now - lastDetectAt >= 85) {
        lastDetectAt = now;
        const dctx = detCanvasRef.current!.getContext('2d', { willReadFrequently: true });
        if (dctx) {
          dctx.drawImage(video!, 0, 0, DET_W, DET_H);
          const img = dctx.getImageData(0, 0, DET_W, DET_H);
          const res = detectorRef.current.detect(img.data, DET_W, DET_H, {
            ...st.detection,
            debug: st.overlays.showDebugCandidates || st.detection.debug,
          });
          lastDetRef.current = res;
          trackedQuadsRef.current = trackerQuadRef.current.update(res.detections);
          if (now - lastStatsPush >= 250) {
            lastStatsPush = now;
            st.setStats({
              rawCount: res.rawCount,
              filteredCount: res.filteredCount,
              stableCount: trackedQuadsRef.current.filter((q) => q.stable).length,
              detectMs: res.processingMs,
            });
          }
        }
      }

      // 2. Run shared MediaPipe HandTracker + GestureEngine
      let snapshot: GestureSnapshot | null = null;
      const trk = trackerRef.current;
      const gst = gestureRef.current;
      if (videoReady && trk && gst) {
        const hands = trk.detect(video!, now, st.mirror);
        snapshot = gst.update(hands, now, st.previewExtrudeDepth !== null ? 'dragging' : 'idle');
        lastSnapRef.current = snapshot;
        st.setStats({ handMs: Number(trk.getLastDetectMs().toFixed(1)) });

        // Hand hover / pinch selection / corner dragging on stable detected quads
        const domHand =
          snapshot.hands.find((h) => h.handedness === useSceneStore.getState().calibration.dominantHand) ??
          snapshot.hands[0];
        const domState = domHand ? snapshot.handStates[domHand.handedness] : undefined;
        if (domHand && domState) {
          const cursorNorm = domState.pinching ? domHand.pinchPoint : domHand.indexTip;
          const cursorCanvas = normToCanvas(cursorNorm, rect);
          const justPinched = domState.pinching && !lastPinching;
          const justReleased = !domState.pinching && lastPinching;
          lastPinching = domState.pinching;

          // Check hover
          let hoveredId: string | null = null;
          for (const q of trackedQuadsRef.current) {
            if (!q.stable) continue;
            const dispCorners = q.corners.map((c) => rawVideoNormToCanvas(c, rect)) as [Pt2, Pt2, Pt2, Pt2];
            if (hitTestQuad(cursorCanvas, dispCorners, 22, 14)) {
              hoveredId = q.id;
              if (justPinched) {
                const mc = toMirroredNorm(q.corners, st.mirror);
                st.setSelectedQuad(q.id, mc);
                setLastGestureNote(`Selected ${q.kind} (${q.id}) — adjust corners or click MAKE 3D`);
              }
              break;
            }
          }
          if (hoveredId !== st.hoveredQuadId) st.setHoveredQuadId(hoveredId);

          if (justReleased && dragRef.current) {
            dragRef.current = null;
          }

          // Confirm / cancel preview via gestures
          const ev = snapshot.lastEvent;
          if (ev && ev.accepted) {
            if (ev.gesture === 'thumbs_up' && st.previewExtrudeDepth !== null && st.editedCorners) {
              commitCameraQuadAs3D(st.editedCorners, {
                extrudeDepth: st.previewExtrudeDepth,
                aspect: vw / vh,
                calibration: st.planeCalibration,
                bevelEnabled,
              });
              st.setPreviewExtrudeDepth(null);
            } else if (ev.gesture === 'open_palm' && st.previewExtrudeDepth !== null) {
              st.setPreviewExtrudeDepth(null);
            }
          }

          // Draw crisp fingertip reticle on exact video-mapped coordinates
          ctx.save();
          ctx.strokeStyle = domState.pinching ? '#1E7E4E' : '#22D3EE';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cursorCanvas.x, cursorCanvas.y, domState.pinching ? 8 : 11, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = domState.pinching ? '#1E7E4E' : '#FFFFFF';
          ctx.beginPath();
          ctx.arc(cursorCanvas.x, cursorCanvas.y, 2.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // 3. Draw debug raw & filtered candidates when enabled
      if (st.overlays.showDebugCandidates && lastDetRef.current) {
        ctx.save();
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
        ctx.lineWidth = 1;
        for (const poly of lastDetRef.current.rawCandidates) {
          if (poly.length < 3) continue;
          ctx.beginPath();
          const p0 = rawVideoNormToCanvas(poly[0], rect);
          ctx.moveTo(p0.x, p0.y);
          for (let i = 1; i < poly.length; i++) {
            const pi = rawVideoNormToCanvas(poly[i], rect);
            ctx.lineTo(pi.x, pi.y);
          }
          ctx.closePath();
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Draw detected stable/stabilizing quadrilaterals with cyan/blue spatial outlines
      if (st.overlays.showBoundaries) {
        for (const q of trackedQuadsRef.current) {
          const isSelected = q.id === st.selectedQuadId;
          const isHovered = q.id === st.hoveredQuadId;
          const pts =
            isSelected && st.editedCorners
              ? (st.editedCorners.map((c) => normToCanvas(c, rect)) as [Pt2, Pt2, Pt2, Pt2])
              : (q.corners.map((c) => rawVideoNormToCanvas(c, rect)) as [Pt2, Pt2, Pt2, Pt2]);

          ctx.save();
          if (!q.stable) ctx.setLineDash([5, 4]);
          ctx.strokeStyle = isSelected
            ? '#1668C5'
            : isHovered
              ? '#E08A00'
              : q.stable
                ? '#0891B2'
                : 'rgba(224, 138, 0, 0.7)';
          ctx.lineWidth = isSelected ? 2.5 : isHovered ? 2.2 : 1.75;
          ctx.fillStyle = isSelected
            ? 'rgba(22, 104, 197, 0.14)'
            : isHovered
              ? 'rgba(224, 138, 0, 0.12)'
              : 'rgba(8, 145, 178, 0.06)';
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          ctx.lineTo(pts[1].x, pts[1].y);
          ctx.lineTo(pts[2].x, pts[2].y);
          ctx.lineTo(pts[3].x, pts[3].y);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);

          // Corner tracking markers
          if (st.overlays.showCorners) {
            for (let i = 0; i < 4; i++) {
              ctx.fillStyle = isSelected ? '#FFFFFF' : '#22D3EE';
              ctx.strokeStyle = isSelected ? '#1668C5' : '#0891B2';
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.arc(pts[i].x, pts[i].y, isSelected ? 6 : 4, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }

          // Center reticle + honest label
          const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) * 0.25;
          const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) * 0.25;
          ctx.fillStyle = isSelected ? '#1668C5' : '#22D3EE';
          ctx.beginPath();
          ctx.arc(cx, cy, 3, 0, Math.PI * 2);
          ctx.fill();

          if (st.overlays.showDimensions || st.overlays.showConfidence) {
            const normPts =
              isSelected && st.editedCorners
                ? st.editedCorners
                : toMirroredNorm(q.corners, st.mirror);
            const wMeas = formatCameraDistance(normPts[0], normPts[1], vw, vh, st.planeCalibration);
            const hMeas = formatCameraDistance(normPts[1], normPts[2], vw, vh, st.planeCalibration);
            const label = [
              q.kind,
              st.overlays.showDimensions ? `${wMeas.text} × ${hMeas.text}` : '',
              st.overlays.showConfidence ? `${Math.round(q.confidence * 100)}%` : '',
              !q.stable ? '(stabilizing)' : '',
            ]
              .filter(Boolean)
              .join(' · ');

            ctx.font = '500 10.5px "IBM Plex Mono", ui-monospace, monospace';
            const tw = ctx.measureText(label).width;
            ctx.fillStyle = 'rgba(15, 23, 32, 0.82)';
            ctx.fillRect(cx - tw * 0.5 - 5, cy - 22, tw + 10, 17);
            ctx.fillStyle = '#E5F2F8';
            ctx.fillText(label, cx - tw * 0.5, cy - 10);
          }

          // Live translucent 3D extrusion preview when MAKE 3D is active!
          if (isSelected && st.previewExtrudeDepth !== null) {
            const liftPx = st.previewExtrudeDepth * 260;
            const topPts = pts.map((p) => ({ x: p.x - liftPx * 0.28, y: p.y - liftPx }));
            ctx.strokeStyle = '#1668C5';
            ctx.fillStyle = 'rgba(22, 104, 197, 0.18)';
            ctx.lineWidth = 2;
            // Side edges
            for (let i = 0; i < 4; i++) {
              ctx.beginPath();
              ctx.moveTo(pts[i].x, pts[i].y);
              ctx.lineTo(topPts[i].x, topPts[i].y);
              ctx.stroke();
            }
            // Top face
            ctx.beginPath();
            ctx.moveTo(topPts[0].x, topPts[0].y);
            ctx.lineTo(topPts[1].x, topPts[1].y);
            ctx.lineTo(topPts[2].x, topPts[2].y);
            ctx.lineTo(topPts[3].x, topPts[3].y);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      // 5. Render active drag shape preview (Sketch / Create / Measure tools)
      if (dragRef.current && (dragRef.current.kind === 'draw' || dragRef.current.kind === 'measure')) {
        const { startPt, curPt } = dragRef.current;
        const p1 = normToCanvas(startPt, rect);
        const p2 = normToCanvas(curPt, rect);
        ctx.save();
        if (dragRef.current.kind === 'measure') {
          ctx.strokeStyle = '#E08A00';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
          const meas = formatCameraDistance(startPt, curPt, vw, vh, st.planeCalibration);
          ctx.font = '600 11px "IBM Plex Mono", monospace';
          const mx = (p1.x + p2.x) * 0.5;
          const my = (p1.y + p2.y) * 0.5 - 8;
          ctx.fillStyle = 'rgba(15, 23, 32, 0.88)';
          ctx.fillRect(mx - 40, my - 12, 80, 18);
          ctx.fillStyle = '#FCD34D';
          ctx.fillText(meas.text, mx - 34, my);
        } else {
          const shapePts = buildShapeProfilePoints(
            st.activeTool === 'square' || st.activeTool === 'circle' || st.activeTool === 'ellipse' || st.activeTool === 'polygon'
              ? st.activeTool
              : 'rect',
            startPt,
            curPt,
          ).map((p) => normToCanvas(p, rect));
          ctx.strokeStyle = '#22D3EE';
          ctx.fillStyle = 'rgba(34, 211, 238, 0.14)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(shapePts[0].x, shapePts[0].y);
          for (let i = 1; i < shapePts.length; i++) ctx.lineTo(shapePts[i].x, shapePts[i].y);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }

      // 6. Render saved camera measurements
      for (const m of st.measurements) {
        const p1 = normToCanvas(m.p1, rect);
        const p2 = normToCanvas(m.p2, rect);
        ctx.save();
        ctx.strokeStyle = '#E08A00';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
        const mx = (p1.x + p2.x) * 0.5;
        const my = (p1.y + p2.y) * 0.5;
        ctx.font = '500 10.5px "IBM Plex Mono", monospace';
        const tw = ctx.measureText(m.label).width;
        ctx.fillStyle = 'rgba(15, 23, 32, 0.84)';
        ctx.fillRect(mx - tw * 0.5 - 4, my - 10, tw + 8, 16);
        ctx.fillStyle = '#FCD34D';
        ctx.fillText(m.label, mx - tw * 0.5, my + 2);
        ctx.restore();
      }

      // 7. Render translucent hand skeleton overlay using the same full-screen canvas
      if (st.overlays.showHands && snapshot && snapshot.hands.length > 0) {
        // Draw into a dedicated lightweight transform matching video rect
        ctx.save();
        ctx.translate(rect.offsetX, rect.offsetY);
        const tmp = document.createElement('canvas');
        tmp.width = Math.max(1, Math.round(rect.renderW));
        tmp.height = Math.max(1, Math.round(rect.renderH));
        const tctx = tmp.getContext('2d');
        if (tctx) {
          drawHandSkeletonOverlay(tctx, tmp.width, tmp.height, snapshot, {
            showVideo: false,
            showLabels: true,
            subtle: true,
          });
          ctx.drawImage(tmp, 0, 0);
        }
        ctx.restore();
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [trackerRef, gestureRef, bevelEnabled, toMirroredNorm]);

  // Pointer interactions: select quad, drag corner/edge/center, draw shapes, measure distance
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = displayRectRef.current;
    if (!rect) return;
    const box = e.currentTarget.getBoundingClientRect();
    const px = { x: e.clientX - box.left, y: e.clientY - box.top };
    const normPt = canvasToNorm(px, rect);

    if (activeTool === 'measure') {
      const snap = findSnapTarget(normPt, mirror);
      const pt = snap ? snap.pt : normPt;
      dragRef.current = { kind: 'measure', startPt: pt, curPt: pt };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (['rect', 'square', 'circle', 'ellipse', 'polygon'].includes(activeTool)) {
      const snap = findSnapTarget(normPt, mirror);
      const pt = snap ? snap.pt : normPt;
      dragRef.current = { kind: 'draw', startPt: pt, curPt: pt };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // Check currently selected quad corners/edges/center first
    if (selectedQuadId && editedCorners) {
      const disp = editedCorners.map((c) => normToCanvas(c, rect)) as [Pt2, Pt2, Pt2, Pt2];
      const hit = hitTestQuad(px, disp, 18, 12);
      if (hit?.kind === 'corner') {
        dragRef.current = { kind: 'corner', cornerIndex: hit.index };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
      if (hit?.kind === 'edge') {
        dragRef.current = { kind: 'edge', edgeIndex: hit.index, startPt: normPt, startCorners: editedCorners };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
      if (hit?.kind === 'center' || hit?.kind === 'body') {
        dragRef.current = { kind: 'move', startPt: normPt, startCorners: editedCorners };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    // Select a newly clicked stable quad
    for (const q of trackedQuadsRef.current) {
      if (!q.stable) continue;
      const disp = q.corners.map((c) => rawVideoNormToCanvas(c, rect)) as [Pt2, Pt2, Pt2, Pt2];
      if (hitTestQuad(px, disp, 18, 12)) {
        setSelectedQuad(q.id, toMirroredNorm(q.corners, mirror));
        setLastGestureNote(`Selected ${q.kind} (${q.id}) — drag corners or press MAKE 3D`);
        return;
      }
    }
    setSelectedQuad(null);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    const rect = displayRectRef.current;
    if (!d || !rect) return;
    const box = e.currentTarget.getBoundingClientRect();
    const rawNorm = canvasToNorm({ x: e.clientX - box.left, y: e.clientY - box.top }, rect);
    const snap = findSnapTarget(rawNorm, mirror);
    const pt = snap ? snap.pt : rawNorm;

    if (d.kind === 'corner' && editedCorners) {
      const next = editedCorners.map((c, i) => (i === d.cornerIndex ? pt : c)) as [Pt2, Pt2, Pt2, Pt2];
      setEditedCorners(next);
    } else if (d.kind === 'edge') {
      const dx = pt.x - d.startPt.x;
      const dy = pt.y - d.startPt.y;
      const i0 = d.edgeIndex;
      const i1 = (d.edgeIndex + 1) % 4;
      const next = d.startCorners.map((c, i) =>
        i === i0 || i === i1 ? { x: c.x + dx, y: c.y + dy } : c,
      ) as [Pt2, Pt2, Pt2, Pt2];
      setEditedCorners(next);
    } else if (d.kind === 'move') {
      const dx = pt.x - d.startPt.x;
      const dy = pt.y - d.startPt.y;
      const next = d.startCorners.map((c) => ({ x: c.x + dx, y: c.y + dy })) as [Pt2, Pt2, Pt2, Pt2];
      setEditedCorners(next);
    } else if (d.kind === 'draw' || d.kind === 'measure') {
      d.curPt = pt;
    }
  };

  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    const vw = videoRef.current?.videoWidth || 640;
    const vh = videoRef.current?.videoHeight || 480;

    if (d.kind === 'measure') {
      const meas = formatCameraDistance(d.startPt, d.curPt, vw, vh, planeCalibration);
      addMeasurement({ p1: d.startPt, p2: d.curPt, label: meas.text, precisionKind: meas.precisionKind });
    } else if (d.kind === 'draw') {
      const dist = Math.hypot(d.curPt.x - d.startPt.x, d.curPt.y - d.startPt.y);
      if (dist > 0.03) {
        const pts = buildShapeProfilePoints(
          activeTool === 'square' || activeTool === 'circle' || activeTool === 'ellipse' || activeTool === 'polygon'
            ? activeTool
            : 'rect',
          d.startPt,
          d.curPt,
        );
        if (pts.length === 4) {
          setSelectedQuad(`drawn_${Date.now()}`, pts as [Pt2, Pt2, Pt2, Pt2]);
          setPreviewExtrudeDepth(extrudeCm / 100);
        } else {
          // Direct extrusion for circles / ellipses / polygons
          const store = useSceneStore.getState();
          const aspect = vw / vh;
          const profile = pts.map((p): [number, number] => [
            Number(((p.x - (d.startPt.x + d.curPt.x) * 0.5) * 3.2 * aspect).toFixed(4)),
            Number((((d.startPt.y + d.curPt.y) * 0.5 - p.y) * 3.2).toFixed(4)),
          ]);
          const obj = store.addObject('extrusion', {
            name: `Camera ${activeTool}`,
            color: '#B8C2CC',
            position: [0, (extrudeCm / 100) * 0.5, 0],
            rotation: [-Math.PI / 2, 0, 0],
            params: { profile, extrudeDepth: extrudeCm / 100, closed: true },
          });
          store.pushToast(`Created "${obj.name}" in scene.`, 'ok');
        }
      }
    }
  };

  const handleConfirmMake3D = () => {
    if (!editedCorners) {
      useSceneStore.getState().pushToast('Select a detected rectangle or draw a shape first.', 'warn');
      return;
    }
    const vw = videoRef.current?.videoWidth || 640;
    const vh = videoRef.current?.videoHeight || 480;
    commitCameraQuadAs3D(editedCorners, {
      extrudeDepth: (previewExtrudeDepth ?? extrudeCm / 100),
      aspect: vw / vh,
      calibration: planeCalibration,
      bevelEnabled,
      name: `Camera Solid`,
    });
    setPreviewExtrudeDepth(null);
  };

  const handleCalibratePlane = () => {
    if (!editedCorners) {
      useSceneStore.getState().pushToast('Select a detected flat reference rectangle (e.g. A4 sheet) first.', 'warn');
      return;
    }
    const vw = videoRef.current?.videoWidth || 640;
    const vh = videoRef.current?.videoHeight || 480;
    const cal = buildPlaneCalibration(editedCorners, Math.max(0.01, calWidthCm / 100), undefined, vw / vh, 'Desk Reference');
    if (!cal) {
      useSceneStore.getState().pushToast('Could not solve homography — make sure all 4 corners form a valid rectangle.', 'err');
      return;
    }
    setPlaneCalibration(cal);
    useSceneStore.getState().pushToast(`Plane calibrated (${calWidthCm.toFixed(1)} cm width). Distances now labeled (cal).`, 'ok');
  };

  const camBlocked = cameraStatus === 'denied' || cameraStatus === 'unavailable' || cameraStatus === 'error';

  return (
    <div className="live-cam-shell" ref={containerRef}>
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`live-cam-video ${mirror ? 'is-mirrored' : ''} ${displayLayout === 'camera_first' ? 'is-cover' : 'is-contain'}`}
      />
      <canvas
        ref={overlayRef}
        className="live-cam-overlay"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      />

      {/* Graceful camera permission denied / unavailable screen */}
      {camBlocked && (
        <div className="live-cam-fallback" role="alert">
          <h2>Webcam {cameraStatus === 'denied' ? 'Permission Denied' : 'Unavailable'}</h2>
          <p>
            {cameraStatus === 'denied'
              ? 'Allow camera access in your browser site settings to inspect real-world rectangles and spatial overlays.'
              : 'No active webcam was detected. Connect a camera or return to the CAD workspace.'}
          </p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
            <button
              type="button"
              className="cad-btn cad-btn--active"
              onClick={() => {
                const res = CAMERA_RESOLUTIONS[resolutionIndex] ?? CAMERA_RESOLUTIONS[1];
                void onStartCamera(deviceId, res.width, res.height);
              }}
            >
              Retry Camera
            </button>
            <button type="button" className="cad-btn" onClick={onStopAndExit}>
              Back to CAD
            </button>
          </div>
        </div>
      )}

      {/* Minimal top floating JARVIS bar */}
      <div className="lc-topbar">
        <button type="button" className="cad-btn cad-btn--sm" onClick={onStopAndExit}>
          <ArrowLeft size={13} /> CAD Mode
        </button>
        <span className="lc-status tabular">
          <span className={`lc-dot ${cameraStatus === 'ready' ? 'is-live' : ''}`} />
          LIVE CAMERA · {stats.resolution} · {stats.fps} FPS · {stats.stableCount} quad{stats.stableCount === 1 ? '' : 's'}
          {planeCalibration ? ' · Calibrated' : ' · Uncalibrated (px)'}
        </span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className={`cad-btn cad-btn--sm ${displayLayout === 'camera_first' ? 'cad-btn--active' : ''}`}
            onClick={() => setDisplayLayout(displayLayout === 'camera_first' ? 'spatial_studio' : 'camera_first')}
            title="Switch between Camera-first and Spatial studio framing"
          >
            <Maximize2 size={12} /> {displayLayout === 'camera_first' ? 'Camera-first' : 'Spatial studio'}
          </button>
          <button
            type="button"
            className={`cad-btn cad-btn--sm ${settingsOpen ? 'cad-btn--active' : ''}`}
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <SlidersHorizontal size={12} /> Detection &amp; Debug
          </button>
        </div>
      </div>

      {/* Sub-mode tabs + tool strip */}
      <div className="lc-bottom-dock">
        <div className="lc-submodes">
          {(
            [
              ['detect', 'Detect', Scan],
              ['sketch', 'Sketch', Layers],
              ['construct', '3D', Box],
              ['measure', 'Measure', Ruler],
              ['assemble', 'Assemble', Move],
              ['calibrate', 'Calibrate', Crosshair],
            ] as Array<[CameraSubMode, string, typeof Scan]>
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              className={`cad-btn cad-btn--sm ${subMode === id ? 'cad-btn--active' : ''}`}
              onClick={() => {
                setSubMode(id);
                if (id === 'measure') setActiveTool('measure');
                else if (id === 'sketch') setActiveTool('rect');
                else setActiveTool('select');
              }}
            >
              <Icon size={12} /> {label}
            </button>
          ))}
        </div>

        <div className="lc-tools">
          {subMode === 'sketch' &&
            (['rect', 'square', 'circle', 'ellipse', 'polygon'] as CameraTool[]).map((t) => (
              <button
                key={t}
                type="button"
                className={`cad-btn cad-btn--sm ${activeTool === t ? 'cad-btn--active' : ''}`}
                onClick={() => setActiveTool(t)}
              >
                {t}
              </button>
            ))}

          {subMode === 'measure' && (
            <button type="button" className="cad-btn cad-btn--sm" onClick={clearMeasurements}>
              Clear measurements
            </button>
          )}

          {subMode === 'assemble' && (
            <>
              <button type="button" className="cad-btn cad-btn--sm" onClick={() => useSceneStore.getState().explodeAssembly()}>
                Explode
              </button>
              <button type="button" className="cad-btn cad-btn--sm" onClick={() => useSceneStore.getState().reassembleAssembly()}>
                Reassemble
              </button>
            </>
          )}

          {subMode === 'calibrate' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <label style={{ fontSize: 11, color: '#E2E8F0' }}>
                Known width (cm):
                <input
                  type="number"
                  min={1}
                  max={500}
                  step={0.5}
                  value={calWidthCm}
                  onChange={(e) => setCalWidthCm(Number(e.target.value))}
                  style={{ width: 60, marginLeft: 4, padding: '2px 4px', borderRadius: 3, border: '1px solid #475569', background: '#0F172A', color: '#F8FAFC' }}
                />
              </label>
              <button type="button" className="cad-btn cad-btn--sm cad-btn--active" onClick={handleCalibratePlane}>
                Calibrate Plane
              </button>
              {planeCalibration && (
                <button type="button" className="cad-btn cad-btn--sm" onClick={() => setPlaneCalibration(null)}>
                  Clear
                </button>
              )}
            </div>
          )}

          {editedCorners && (
            <div className="lc-make3d">
              <label className="tabular" style={{ fontSize: 11, color: '#E2E8F0' }}>
                Depth {extrudeCm} cm
                <input
                  type="range"
                  min={2}
                  max={120}
                  value={extrudeCm}
                  onChange={(e) => {
                    const cm = Number(e.target.value);
                    setExtrudeCm(cm);
                    if (previewExtrudeDepth !== null) setPreviewExtrudeDepth(cm / 100);
                  }}
                  style={{ width: 80, marginLeft: 6, verticalAlign: 'middle' }}
                />
              </label>
              <label style={{ fontSize: 11, color: '#E2E8F0', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <input type="checkbox" checked={bevelEnabled} onChange={(e) => setBevelEnabled(e.target.checked)} />
                Bevel
              </label>
              {previewExtrudeDepth === null ? (
                <button
                  type="button"
                  className="cad-btn cad-btn--sm cad-btn--active"
                  onClick={() => setPreviewExtrudeDepth(extrudeCm / 100)}
                >
                  <Box size={12} /> MAKE 3D
                </button>
              ) : (
                <>
                  <button type="button" className="cad-btn cad-btn--sm cad-btn--active" onClick={handleConfirmMake3D}>
                    Confirm Solid
                  </button>
                  <button type="button" className="cad-btn cad-btn--sm" onClick={() => setPreviewExtrudeDepth(null)}>
                    Cancel
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="lc-cue">
          {lastGestureNote} · Hands: {trackingStatus}
        </div>
      </div>

      {/* Collapsible Detection Settings & Live Debug Panel */}
      {settingsOpen && (
        <aside className="lc-drawer" role="region" aria-label="Detection settings and debug panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ fontSize: 12 }}>Detection &amp; Camera Settings</strong>
            <button type="button" className="icon-xs" onClick={() => setSettingsOpen(false)} aria-label="Close panel">
              <X size={14} />
            </button>
          </div>

          <div className="lc-stat-grid mono">
            <span>Raw: {stats.rawCount}</span>
            <span>Filtered: {stats.filteredCount}</span>
            <span>Stable: {stats.stableCount}</span>
            <span>CV: {stats.detectMs} ms</span>
            <span>Hand: {stats.handMs} ms</span>
            <span>FPS: {stats.fps}</span>
          </div>

          <div className="lc-section">
            <label className="check-row"><input type="checkbox" checked={detection.enabled} onChange={(e) => updateDetection({ enabled: e.target.checked })} /><span>Rectangle detection enabled</span></label>
            <label className="check-row"><input type="checkbox" checked={mirror} onChange={(e) => setMirror(e.target.checked)} /><span>Mirror webcam feed</span></label>
            <label className="check-row"><input type="checkbox" checked={overlays.showBoundaries} onChange={(e) => updateOverlays({ showBoundaries: e.target.checked })} /><span>Boundaries</span></label>
            <label className="check-row"><input type="checkbox" checked={overlays.showCorners} onChange={(e) => updateOverlays({ showCorners: e.target.checked })} /><span>Corner markers</span></label>
            <label className="check-row"><input type="checkbox" checked={overlays.showDimensions} onChange={(e) => updateOverlays({ showDimensions: e.target.checked })} /><span>Dimensions</span></label>
            <label className="check-row"><input type="checkbox" checked={overlays.showConfidence} onChange={(e) => updateOverlays({ showConfidence: e.target.checked })} /><span>Confidence scores</span></label>
            <label className="check-row"><input type="checkbox" checked={overlays.showDebugCandidates} onChange={(e) => updateOverlays({ showDebugCandidates: e.target.checked })} /><span>Debug raw candidates</span></label>
            <label className="check-row"><input type="checkbox" checked={overlays.showHands} onChange={(e) => updateOverlays({ showHands: e.target.checked })} /><span><Eye size={11} style={{ verticalAlign: 'middle' }} /> Hand skeleton overlay</span></label>
          </div>

          <div className="lc-section">
            <label className="slider-row"><span>Sensitivity</span><span className="mono">{detection.sensitivity.toFixed(2)}</span></label>
            <input type="range" min="0.5" max="2.0" step="0.05" value={detection.sensitivity} onChange={(e) => updateDetection({ sensitivity: Number(e.target.value) })} />

            <label className="slider-row"><span>Min area</span><span className="mono">{(detection.minAreaFraction * 100).toFixed(1)}%</span></label>
            <input type="range" min="0.005" max="0.15" step="0.005" value={detection.minAreaFraction} onChange={(e) => updateDetection({ minAreaFraction: Number(e.target.value) })} />

            <label className="slider-row"><span>Confidence</span><span className="mono">{Math.round(detection.confidenceThreshold * 100)}%</span></label>
            <input type="range" min="0.2" max="0.9" step="0.05" value={detection.confidenceThreshold} onChange={(e) => updateDetection({ confidenceThreshold: Number(e.target.value) })} />
          </div>

          <div className="lc-section">
            <label className="slider-row"><span>Resolution</span></label>
            <select
              className="lc-select"
              value={resolutionIndex}
              onChange={(e) => {
                const idx = Number(e.target.value);
                setResolutionIndex(idx);
                const r = CAMERA_RESOLUTIONS[idx];
                void onStartCamera(deviceId, r.width, r.height);
              }}
            >
              {CAMERA_RESOLUTIONS.map((r, i) => (
                <option key={r.label} value={i}>{r.label}</option>
              ))}
            </select>

            {devices.length > 0 && (
              <>
                <label className="slider-row" style={{ marginTop: 6 }}><span>Camera device</span></label>
                <select
                  className="lc-select"
                  value={deviceId ?? ''}
                  onChange={(e) => {
                    const id = e.target.value || undefined;
                    setDeviceId(id);
                    const r = CAMERA_RESOLUTIONS[resolutionIndex];
                    void onStartCamera(id, r.width, r.height);
                  }}
                >
                  {devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                  ))}
                </select>
              </>
            )}
          </div>
          <p className="hint-text" style={{ color: '#94A3B8', marginTop: 6 }}>
            Frames are processed 100% locally in your browser. Tip: even room lighting improves paper/book edge stability.
          </p>
        </aside>
      )}
    </div>
  );
}
