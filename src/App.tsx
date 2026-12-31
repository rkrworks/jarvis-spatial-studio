import { useCallback, useEffect, useRef, useState } from 'react';
import { CameraManager, type CameraDeviceInfo } from './camera/cameraManager';
import { HandTracker } from './tracking/handTracker';
import { GESTURE_LABELS, GestureEngine } from './gestures/gestureEngine';
import { SpatialViewportEngine, type ProjectedLabel } from './rendering/spatialViewport';
import { drawHandSkeletonOverlay } from './rendering/handOverlay';
import { CAMERA_RESOLUTIONS, type CameraStatus, type TrackingStatus } from './types/spatial';
import { useSceneStore } from './scene/sceneStore';
import { TopBar } from './ui/TopBar';
import { ToolRail } from './ui/ToolRail';
import { InspectorPanel } from './ui/InspectorPanel';
import { BottomDock } from './ui/BottomDock';
import { VoiceModal } from './ui/VoiceModal';
import { SettingsModal } from './ui/SettingsModal';

export function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SpatialViewportEngine | null>(null);
  const handOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const pipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraRef = useRef<CameraManager | null>(null);
  const trackerRef = useRef<HandTracker | null>(null);
  const gestureRef = useRef<GestureEngine | null>(null);

  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [trackingStatus, setTrackingStatus] = useState<TrackingStatus>('idle');
  const [cameraMessage, setCameraMessage] = useState('');
  const [devices, setDevices] = useState<CameraDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState('');
  const [resolutionIdx, setResolutionIdx] = useState(1); // 640×480 balanced default
  const [mirror, setMirror] = useState(true);
  const [showPip, setShowPip] = useState(false);
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);

  const [gestureHud, setGestureHud] = useState({
    activeLabel: 'Idle',
    accepted: false,
    handsCount: 0,
    leftGesture: '—',
    rightGesture: '—',
    leftDwell: 0,
    rightDwell: 0,
    leftPinchRatio: null as number | null,
    rightPinchRatio: null as number | null,
  });

  const mirrorRef = useRef(mirror);
  mirrorRef.current = mirror;
  const showPipRef = useRef(showPip);
  showPipRef.current = showPip;

  const toasts = useSceneStore((s) => s.toasts);
  const dismissToast = useSceneStore((s) => s.dismissToast);
  const calibration = useSceneStore((s) => s.calibration);
  const saveStatus = useSceneStore((s) => s.saveStatus);
  const saveToStorage = useSceneStore((s) => s.saveToStorage);

  // Sync calibration changes into live tracker & gesture engine without restarting camera
  useEffect(() => {
    trackerRef.current?.setSmoothing(calibration.smoothingMinCutoff, calibration.smoothingBeta);
    gestureRef.current?.setCalibration(calibration);
  }, [calibration]);

  // Hydrate from IndexedDB on boot & flush unsaved changes on beforeunload (B25)
  useEffect(() => {
    void useSceneStore.getState().hydrateFromIDB();
    const onBeforeUnload = () => {
      const s = useSceneStore.getState();
      if (s.saveStatus === 'dirty') {
        void s.saveToStorage();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Debounced auto-save to IndexedDB (with visible quota/error state)
  useEffect(() => {
    if (saveStatus !== 'dirty') return;
    const timer = setTimeout(() => {
      void saveToStorage();
    }, 900);
    return () => clearTimeout(timer);
  }, [saveStatus, saveToStorage]);

  // Initialize Three.js viewport engine once
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const engine = new SpatialViewportEngine(container, (nextLabels) => {
      setLabels(nextLabels);
    });
    engineRef.current = engine;

    const gestureEngine = new GestureEngine(useSceneStore.getState().calibration);
    gestureRef.current = gestureEngine;

    const tracker = new HandTracker((status, msg) => {
      setTrackingStatus(status);
      if (msg) setCameraMessage(msg);
    });
    trackerRef.current = tracker;

    const camera = new CameraManager({
      onStatus: (status, msg) => {
        setCameraStatus(status);
        if (msg) setCameraMessage(msg);
      },
      onDevices: setDevices,
    });
    cameraRef.current = camera;

    // Resize full-viewport hand overlay canvas
    const syncOverlaySize = () => {
      const c = handOverlayRef.current;
      if (!c || !container) return;
      c.width = container.clientWidth;
      c.height = container.clientHeight;
    };
    syncOverlaySize();
    const ro = new ResizeObserver(syncOverlaySize);
    ro.observe(container);

    // Unified vision + FPS heartbeat loop
    let rafId = 0;
    let lastHudUpdate = 0;
    let trackCount = 0;
    let trackWindowStart = performance.now();

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      engine.tickFpsCounter(now);

      const cam = cameraRef.current;
      const trk = trackerRef.current;
      const gst = gestureRef.current;
      const video = cam?.getVideoElement();

      if (cam?.getStatus() === 'ready' && trk && gst && video && video.readyState >= 2) {
        const hands = trk.detect(video, now, mirrorRef.current);
        trackCount++;
        const elapsed = now - trackWindowStart;
        if (elapsed >= 500) {
          engine.setTrackingMetrics(Math.round((trackCount * 1000) / elapsed), trk.getLastDetectMs());
          trackCount = 0;
          trackWindowStart = now;
        }

        const snapshot = gst.update(hands, now);
        engine.applyGestureSnapshot(snapshot);

        // Draw full-viewport translucent skeleton overlay
        const overlayCanvas = handOverlayRef.current;
        if (overlayCanvas) {
          const octx = overlayCanvas.getContext('2d');
          if (octx) {
            drawHandSkeletonOverlay(octx, overlayCanvas.width, overlayCanvas.height, snapshot, {
              showVideo: false,
              showLabels: false,
              subtle: true,
            });
          }
        }

        // Draw live PIP webcam + skeleton overlay
        const pipCanvas = pipCanvasRef.current;
        if (showPipRef.current && pipCanvas) {
          const pctx = pipCanvas.getContext('2d');
          if (pctx) {
            drawHandSkeletonOverlay(pctx, pipCanvas.width, pipCanvas.height, snapshot, {
              video,
              mirror: mirrorRef.current,
              showVideo: true,
              showLabels: true,
            });
          }
        }

        // Throttled HUD readout (~8 Hz keeps React fast on Iris Xe)
        if (now - lastHudUpdate > 120) {
          lastHudUpdate = now;
          const lh = snapshot.hands.find((h) => h.handedness === 'Left');
          const rh = snapshot.hands.find((h) => h.handedness === 'Right');
          const ls = snapshot.handStates.Left;
          const rs = snapshot.handStates.Right;
          const accepted = Boolean(
            (ls && ls.acceptedFlashMs > 0) || (rs && rs.acceptedFlashMs > 0),
          );
          setGestureHud({
            activeLabel: GESTURE_LABELS[snapshot.dominantGesture],
            accepted,
            handsCount: snapshot.hands.length,
            leftGesture: ls ? GESTURE_LABELS[ls.activeGesture] : '—',
            rightGesture: rs ? GESTURE_LABELS[rs.activeGesture] : '—',
            leftDwell: ls?.dwellProgress ?? 0,
            rightDwell: rs?.dwellProgress ?? 0,
            leftPinchRatio: lh ? lh.pinchRatio : null,
            rightPinchRatio: rh ? rh.pinchRatio : null,
          });
        }
      } else {
        const overlayCanvas = handOverlayRef.current;
        if (overlayCanvas) {
          const octx = overlayCanvas.getContext('2d');
          octx?.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
        }
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      camera.stop();
      tracker.dispose();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Keyboard shortcuts fallback for every essential operation
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const inField =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if (inField) return;

      const store = useSceneStore.getState();
      const ctrl = ev.ctrlKey || ev.metaKey;

      if (ctrl && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (ctrl && ev.key.toLowerCase() === 'y') {
        ev.preventDefault();
        store.redo();
        return;
      }
      if (ctrl && ev.key.toLowerCase() === 'd') {
        ev.preventDefault();
        store.duplicateSelected();
        return;
      }
      if (ctrl && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        store.saveToStorage();
        store.pushToast('Workspace saved locally.', 'ok');
        return;
      }
      if (ctrl && ev.key.toLowerCase() === 'a') {
        ev.preventDefault();
        store.selectAll();
        return;
      }

      switch (ev.key.toLowerCase()) {
        case 'q': store.setActiveTool('select'); break;
        case 'g': store.setActiveTool('translate'); break;
        case 'r': store.setActiveTool('rotate'); break;
        case 's': store.setActiveTool('scale'); break;
        case 'b': store.setActiveTool('box'); break;
        case 'd': store.setActiveTool('draw'); break;
        case 'e': store.setActiveTool('edit_mesh'); break;
        case 'm': store.setActiveTool('measure_distance'); break;
        case 'a': store.setActiveTool('measure_angle'); break;
        case 'f': store.requestFocusSelected(); break;
        case 'i': store.setInspectorOpen(!store.inspectorOpen); break;
        case 'v': store.setVoiceOpen(!store.voiceOpen); break;
        case 'delete':
        case 'backspace':
          store.deleteSelected();
          break;
        case 'enter':
          if (store.activeTool === 'box' && store.pendingBox) {
            engineRef.current?.finalizePendingBox();
          } else if (store.activeTool === 'draw' && store.activeStrokePoints.length >= 2) {
            engineRef.current?.commitActiveStroke(store.drawSubMode === 'closed_profile');
          }
          break;
        case 'escape':
          store.setPendingBox(null);
          store.setActiveStrokePoints([]);
          store.setMeasurementDraftPoints([]);
          store.setSettingsOpen(false);
          store.setHelpOpen(false);
          store.setVoiceOpen(false);
          store.setActiveTool('select');
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleToggleCamera = useCallback(async () => {
    const cam = cameraRef.current;
    const trk = trackerRef.current;
    if (!cam || !trk) return;

    if (cam.getStatus() === 'ready') {
      cam.stop();
      trk.reset();
      gestureRef.current?.reset();
      // B21: Clear hand cursor, grab state, and two-hand state when stopping camera.
      engineRef.current?.clearHandState();
      setTrackingStatus('idle');
      setShowPip(false);
      setGestureHud((prev) => ({
        ...prev,
        activeLabel: 'Idle',
        handsCount: 0,
        leftGesture: '—',
        rightGesture: '—',
        leftDwell: 0,
        rightDwell: 0,
        leftPinchRatio: null,
        rightPinchRatio: null,
      }));
      return;
    }

    const res = CAMERA_RESOLUTIONS[resolutionIdx] ?? CAMERA_RESOLUTIONS[1];
    setShowPip(true);
    const ok = await cam.start({
      deviceId: activeDeviceId || undefined,
      width: res.width,
      height: res.height,
      mirror,
    });
    if (!ok) {
      useSceneStore.getState().pushToast('Camera unavailable — mouse & keyboard remain active.', 'warn');
      return;
    }
    const loaded = await trk.load();
    if (loaded) {
      useSceneStore.getState().pushToast('Local hand tracking active. Bring both hands into frame.', 'ok');
    } else {
      useSceneStore.getState().pushToast('Could not initialize MediaPipe tracker.', 'err');
    }
  }, [activeDeviceId, mirror, resolutionIdx]);

  const handleChangeDevice = useCallback(async (id: string) => {
    setActiveDeviceId(id);
    await cameraRef.current?.updateConfig({ deviceId: id || undefined });
  }, []);

  const handleChangeResolution = useCallback(async (idx: number) => {
    setResolutionIdx(idx);
    const res = CAMERA_RESOLUTIONS[idx] ?? CAMERA_RESOLUTIONS[1];
    await cameraRef.current?.updateConfig({ width: res.width, height: res.height });
  }, []);

  const handleToggleMirror = useCallback(() => {
    setMirror((m) => {
      const next = !m;
      void cameraRef.current?.updateConfig({ mirror: next });
      return next;
    });
  }, []);

  return (
    <div className="app-shell">
      <TopBar cameraStatus={cameraStatus} onToggleCamera={() => void handleToggleCamera()} />

      <main className="workspace-stage">
        <ToolRail />

        <div className="viewport-host" ref={viewportRef}>
          <canvas ref={handOverlayRef} className="hand-overlay-canvas" aria-hidden="true" />

          {/* Screen-space projected measurement & preview labels */}
          <div className="labels-layer" aria-hidden="true">
            {labels.map((lbl) => (
              <div
                key={lbl.id}
                className={`proj-label proj-label--${lbl.kind}`}
                style={{ transform: `translate(${Math.round(lbl.x)}px, ${Math.round(lbl.y)}px) translate(-50%, -50%)` }}
              >
                {lbl.text}
              </div>
            ))}
          </div>
        </div>

        <InspectorPanel
          gestureReadout={gestureHud}
          devices={devices}
          activeDeviceId={activeDeviceId}
          resolutionIdx={resolutionIdx}
          mirror={mirror}
          onChangeDevice={(id) => void handleChangeDevice(id)}
          onChangeResolution={(idx) => void handleChangeResolution(idx)}
          onToggleMirror={handleToggleMirror}
        />

        <VoiceModal />
        <SettingsModal />
      </main>

      <BottomDock
        cameraStatus={cameraStatus}
        trackingStatus={trackingStatus}
        cameraMessage={cameraMessage}
        activeGestureLabel={gestureHud.activeLabel}
        gestureAccepted={gestureHud.accepted}
        handsDetected={gestureHud.handsCount}
        pipCanvasRef={pipCanvasRef}
        showPip={showPip}
        onTogglePip={() => setShowPip((v) => !v)}
        onCommitBox={() => engineRef.current?.finalizePendingBox()}
        onCommitStroke={(ext) => engineRef.current?.commitActiveStroke(ext)}
      />

      {toasts.length > 0 && (
        <div className="toast-stack" role="region" aria-label="Notifications">
          {toasts.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`toast toast--${t.tone}`}
              onClick={() => dismissToast(t.id)}
            >
              {t.text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
