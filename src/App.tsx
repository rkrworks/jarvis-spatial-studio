import { useCallback, useEffect, useRef, useState } from 'react';
import { CameraManager } from './camera/cameraManager';
import { HandTracker } from './tracking/handTracker';
import { GestureEngine } from './gestures/gestureEngine';
import { applyContinuousGestureControls, executeGestureEvent } from './gestures/gestureActionExecutor';
import { SpatialViewportEngine, type BoxSelectRect, type ProjectedLabel } from './rendering/viewportEngine';
import { drawHandSkeletonOverlay } from './rendering/handOverlay';
import { CAMERA_RESOLUTIONS, type CameraStatus, type GestureSnapshot, type TrackingStatus } from './types/spatial';
import { useSceneStore } from './scene/sceneStore';
import { useCadStore } from './scene/cadStore';
import { CadTopBar } from './ui/CadTopBar';
import { ModelTreePanel } from './ui/ModelTreePanel';
import { PropertiesPanel } from './ui/PropertiesPanel';
import { TimelineBar } from './ui/TimelineBar';
import { ViewCube } from './ui/ViewCube';
import { FloatingToolStrip } from './ui/FloatingToolStrip';
import { SketchOverlayCanvas } from './ui/SketchOverlayCanvas';
import { MovableCameraPip } from './ui/MovableCameraPip';
import { VoiceModal } from './ui/VoiceModal';
import { SettingsModal } from './ui/SettingsModal';
import { GestureLabModal } from './ui/GestureLabModal';
import { LiveCameraWorkspace } from './ui/LiveCameraWorkspace';
import { useCameraModeStore } from './cameraMode/cameraModeStore';

const GUIDANCE_BY_TOOL: Record<string, string> = {
  select: 'Click a body to select · Shift+drag to box-select · Wheel zooms to cursor · Double-click sets orbit pivot.',
  translate: 'Drag XYZ arrows to move · Press Escape to finish.',
  rotate: 'Drag rotation rings · Press Escape to finish.',
  scale: 'Drag scale handles · Press Escape to finish.',
  box: 'Click Corner 1, move for base, click, move up for height, click to finish.',
  draw: 'Drag on the drawing plane to sketch a 3D stroke.',
  measure_distance: 'Click two points in the viewport to measure exact distance.',
  measure_angle: 'Click three points (start, vertex, end) to measure angle.',
  edit_mesh: 'Click a feature edge or face handle to adjust geometry.',
};

function snapshotCheckDragging(_engine: SpatialViewportEngine | null): boolean {
  const st = useSceneStore.getState();
  return Boolean(st.pendingBox || st.activeStrokePoints.length > 0);
}

export function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SpatialViewportEngine | null>(null);
  const handOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const pipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraRef = useRef<CameraManager | null>(null);
  const trackerRef = useRef<HandTracker | null>(null);
  const gestureRef = useRef<GestureEngine | null>(null);
  const latestSnapshotRef = useRef<GestureSnapshot | null>(null);
  const lastDispatchedEventIdRef = useRef<number>(0);

  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [trackingStatus, setTrackingStatus] = useState<TrackingStatus>('idle');
  const [handsCount, setHandsCount] = useState(0);
  const [showPip, setShowPip] = useState(false);
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);
  const [boxRect, setBoxRect] = useState<BoxSelectRect | null>(null);

  const showPipRef = useRef(showPip);
  showPipRef.current = showPip;

  const toasts = useSceneStore((s) => s.toasts);
  const dismissToast = useSceneStore((s) => s.dismissToast);
  const calibration = useSceneStore((s) => s.calibration);
  const activeTool = useSceneStore((s) => s.activeTool);
  const saveStatus = useSceneStore((s) => s.saveStatus);
  const saveToStorage = useSceneStore((s) => s.saveToStorage);

  const kernelBusy = useCadStore((s) => s.kernelBusy);
  const kernelMessage = useCadStore((s) => s.kernelMessage);
  const kernelPercent = useCadStore((s) => s.kernelPercent);
  const cancelKernel = useCadStore((s) => s.cancelKernel);
  const leftPanelW = useCadStore((s) => s.leftPanelW);
  const rightPanelW = useCadStore((s) => s.rightPanelW);
  const leftOpen = useCadStore((s) => s.leftOpen);
  const rightOpen = useCadStore((s) => s.rightOpen);
  const setPanelSize = useCadStore((s) => s.setPanelSize);
  const sketchActive = useCadStore((s) => s.sketchActive);
  const appMode = useCameraModeStore((s) => s.appMode);
  const setAppMode = useCameraModeStore((s) => s.setAppMode);
  const cameraZoomPct = useCadStore((s) => s.cameraZoomPct);
  const sectionView = useCadStore((s) => s.sectionView);
  const isolateSnapshot = useSceneStore((s) => s.isolateSnapshot);
  const explodedAssemblies = useSceneStore((s) => s.explodedAssemblies);
  const explodeFactor = useSceneStore((s) => s.explodeFactor);
  const showGrid = useSceneStore((s) => s.showGrid);
  const hasExploded = Object.keys(explodedAssemblies).length > 0;

  useEffect(() => {
    trackerRef.current?.setCalibration(calibration);
    gestureRef.current?.setCalibration(calibration);
  }, [calibration]);

  // Hydrate from IndexedDB on boot & flush unsaved changes on beforeunload (B25)
  useEffect(() => {
    void useSceneStore.getState().hydrateFromIDB();
    const onBeforeUnload = () => {
      if (useSceneStore.getState().saveStatus === 'dirty') {
        void useSceneStore.getState().saveToStorage();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  useEffect(() => {
    if (saveStatus !== 'dirty') return;
    const t = setTimeout(() => {
      void saveToStorage();
    }, 900);
    return () => clearTimeout(t);
  }, [saveStatus, saveToStorage]);

  // Initialize Three.js viewport + local MediaPipe hand tracker
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const engine = new SpatialViewportEngine(container, setLabels, setBoxRect);
    engineRef.current = engine;

    const gestureEngine = new GestureEngine(useSceneStore.getState().calibration);
    gestureRef.current = gestureEngine;

    const tracker = new HandTracker((status) => setTrackingStatus(status));
    trackerRef.current = tracker;

    const camera = new CameraManager({
      onStatus: (status) => setCameraStatus(status),
    });
    cameraRef.current = camera;

    const syncOverlaySize = () => {
      const c = handOverlayRef.current;
      if (!c) return;
      c.width = container.clientWidth;
      c.height = container.clientHeight;
    };
    syncOverlaySize();
    const ro = new ResizeObserver(syncOverlaySize);
    ro.observe(container);

    let rafId = 0;
    let lastHud = 0;
    let trackCount = 0;
    let trackWin = performance.now();

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      engine.tickFpsCounter(now);

      const cam = cameraRef.current;
      const trk = trackerRef.current;
      const gst = gestureRef.current;
      const video = cam?.getVideoElement();

      if (cam?.getStatus() === 'ready' && trk && gst && video && video.readyState >= 2) {
        const hands = trk.detect(video, now, true);
        trackCount++;
        if (now - trackWin >= 500) {
          engine.setTrackingMetrics(Math.round((trackCount * 1000) / (now - trackWin)), trk.getLastDetectMs());
          trackCount = 0;
          trackWin = now;
        }
        const calNow = useSceneStore.getState().calibration;
        const cadNow = useCadStore.getState();
        const stNow = useSceneStore.getState();
        const gestureCtx = cadNow.sketchActive
          ? 'sketching'
          : snapshotCheckDragging(engineRef.current)
            ? 'dragging'
            : stNow.activeTool === 'measure_distance' || stNow.activeTool === 'measure_angle'
              ? 'measuring'
              : Object.keys(stNow.explodedAssemblies).length > 0
                ? 'assembly_explode'
                : cadNow.sectionView.enabled
                  ? 'section_view'
                  : 'idle';
        const snapshot = gst.update(hands, now, gestureCtx);
        latestSnapshotRef.current = snapshot;
        engine.applyGestureSnapshot(snapshot);
        applyContinuousGestureControls(snapshot, engineRef.current);

        // Single centralized executor for all 42 gestures (zero scattered switch blocks in App.tsx)
        if (
          snapshot.lastEvent &&
          snapshot.lastEvent.accepted &&
          !snapshot.lastEvent.pendingConfirm &&
          snapshot.lastEvent.id !== lastDispatchedEventIdRef.current
        ) {
          lastDispatchedEventIdRef.current = snapshot.lastEvent.id;
          executeGestureEvent(snapshot.lastEvent, engineRef.current);
        }

        const octx = handOverlayRef.current?.getContext('2d');
        if (octx && handOverlayRef.current) {
          drawHandSkeletonOverlay(octx, handOverlayRef.current.width, handOverlayRef.current.height, snapshot, {
            showVideo: false,
            showLabels: true,
            showPinchDebug: false,
            subtle: true,
          });
        }

        if (showPipRef.current && pipCanvasRef.current) {
          const pctx = pipCanvasRef.current.getContext('2d');
          if (pctx) {
            drawHandSkeletonOverlay(pctx, pipCanvasRef.current.width, pipCanvasRef.current.height, snapshot, {
              video,
              mirror: true,
              showVideo: true,
              showLabels: true,
              showPinchDebug: calNow.showPinchDebug,
            });
          }
        }

        if (now - lastHud > 120) {
          lastHud = now;
          setHandsCount(snapshot.hands.length);
        }
      } else if (handOverlayRef.current) {
        handOverlayRef.current.getContext('2d')?.clearRect(0, 0, handOverlayRef.current.width, handOverlayRef.current.height);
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

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;

      const store = useSceneStore.getState();
      const cad = useCadStore.getState();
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
        void store.saveToStorage();
        return;
      }

      switch (ev.key.toLowerCase()) {
        case '1': cad.requestView('top'); break;
        case '2': cad.requestView('front'); break;
        case '3': cad.requestView('right'); break;
        case '4': cad.requestView('iso'); break;
        case 'q': store.setActiveTool('select'); break;
        case 'g': store.setActiveTool('translate'); break;
        case 'r': store.setActiveTool('rotate'); break;
        case 's': store.setActiveTool('scale'); break;
        case 'b': store.setActiveTool('box'); break;
        case 'd': store.setActiveTool('draw'); break;
        case 'm': store.setActiveTool('measure_distance'); break;
        case 'a': store.setActiveTool('measure_angle'); break;
        case 'x': cad.setSectionView({ enabled: !cad.sectionView.enabled }); break;
        case 'f': store.requestFocusSelected(); break;
        case 'v': store.setVoiceOpen(!store.voiceOpen); break;
        case 'delete':
        case 'backspace':
          store.deleteSelected();
          break;
        case 'escape':
          store.setPendingBox(null);
          store.setActiveStrokePoints([]);
          store.setMeasurementDraftPoints([]);
          store.setVoiceOpen(false);
          store.setSettingsOpen(false);
          store.setHelpOpen(false);
          cad.setSketchActive(false);
          if (cad.ribbonTab === 'sketch') cad.setRibbonTab('solid');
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
      engineRef.current?.clearHandState();
      setTrackingStatus('idle');
      setHandsCount(0);
      setShowPip(false);
      return;
    }

    const res = CAMERA_RESOLUTIONS[1]; // 640×480 balanced
    setShowPip(true);
    const ok = await cam.start({ width: res.width, height: res.height, mirror: true });
    if (!ok) {
      useSceneStore.getState().pushToast('Camera unavailable — mouse & keyboard remain active.', 'warn');
      return;
    }
    await trk.load();
  }, []);

  const handleStartLiveCamera = useCallback(async (deviceId?: string, width = 640, height = 480) => {
    const cam = cameraRef.current;
    const trk = trackerRef.current;
    if (!cam || !trk) return;
    const ok = await cam.start({ deviceId, width, height, mirror: useCameraModeStore.getState().mirror });
    if (!ok) {
      useSceneStore.getState().pushToast('Camera unavailable — return to CAD or retry.', 'warn');
      return;
    }
    await trk.load();
  }, []);

  const handleExitLiveCamera = useCallback(() => {
    const cam = cameraRef.current;
    const trk = trackerRef.current;
    cam?.stop();
    trk?.reset();
    gestureRef.current?.reset();
    engineRef.current?.clearHandState();
    setTrackingStatus('idle');
    setHandsCount(0);
    setShowPip(false);
    setAppMode('cad');
  }, [setAppMode]);

  // Resizable panel drag handlers
  const startResize = (side: 'left' | 'right', startX: number) => {
    const startW = side === 'left' ? leftPanelW : rightPanelW;
    const onMove = (ev: PointerEvent) => {
      const delta = side === 'left' ? ev.clientX - startX : startX - ev.clientX;
      setPanelSize(side, startW + delta);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div className="cad-shell">
      <CadTopBar cameraStatus={cameraStatus} onToggleCamera={() => void handleToggleCamera()} />

      <main className="cad-body">
        <ModelTreePanel />
        {leftOpen && (
          <div
            className="cad-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize model tree"
            onPointerDown={(e) => startResize('left', e.clientX)}
          />
        )}

        <div className="cad-viewport" ref={viewportRef}>
          <div className="guidance-banner">
            {sketchActive
              ? 'Sketch mode: click points to draw · Finish & Extrude adds a real B-Rep solid to the timeline.'
              : GUIDANCE_BY_TOOL[activeTool] ?? 'Ready.'}
          </div>

          <ViewCube />

          {/* Compact unobtrusive CAD HUD state pills for active spatial gestures */}
          <div className="cad-hud-pills" role="status" aria-live="polite">
            {cameraZoomPct !== 100 && (
              <span className="cad-hud-pill tabular">Zoom {cameraZoomPct}%</span>
            )}
            {hasExploded && (
              <button
                type="button"
                className="cad-hud-pill cad-hud-pill--btn tabular"
                onClick={() => useSceneStore.getState().reassembleAssembly()}
              >
                Exploded {explodeFactor.toFixed(1)}× · Reassemble
              </button>
            )}
            {isolateSnapshot && (
              <button
                type="button"
                className="cad-hud-pill cad-hud-pill--accent"
                onClick={() => useSceneStore.getState().showAllObjects()}
              >
                Isolate mode · Show all
              </button>
            )}
            {sectionView.enabled && (
              <span className="cad-hud-pill tabular">
                Section {sectionView.axis.toUpperCase()} · {sectionView.offset.toFixed(2)} m
              </span>
            )}
            {!showGrid && (
              <button
                type="button"
                className="cad-hud-pill cad-hud-pill--btn"
                onClick={() => useSceneStore.getState().toggleGridVisibility()}
              >
                Grid off
              </button>
            )}
          </div>

          <canvas ref={handOverlayRef} className="hand-overlay-canvas" aria-hidden="true" />
          <SketchOverlayCanvas />

          {boxRect && (
            <div
              className={`box-select-rect ${boxRect.crossing ? 'is-crossing' : ''}`}
              style={{
                left: boxRect.left,
                top: boxRect.top,
                width: boxRect.width,
                height: boxRect.height,
              }}
            />
          )}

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

          <FloatingToolStrip />
        </div>

        {rightOpen && (
          <div
            className="cad-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize properties panel"
            onPointerDown={(e) => startResize('right', e.clientX)}
          />
        )}
        <PropertiesPanel />

        <VoiceModal />
        <SettingsModal />
        <GestureLabModal snapshotRef={latestSnapshotRef} />
      </main>

      {appMode === 'live_camera' && (
        <LiveCameraWorkspace
          cameraRef={cameraRef}
          trackerRef={trackerRef}
          gestureRef={gestureRef}
          cameraStatus={cameraStatus}
          trackingStatus={trackingStatus}
          onStartCamera={handleStartLiveCamera}
          onStopAndExit={handleExitLiveCamera}
        />
      )}

      <TimelineBar
        cameraStatus={cameraStatus}
        trackingStatus={trackingStatus}
        handsCount={handsCount}
      />

      <MovableCameraPip
        visible={showPip}
        cameraStatus={cameraStatus}
        trackingStatus={trackingStatus}
        handsCount={handsCount}
        pipCanvasRef={pipCanvasRef}
        onClose={() => setShowPip(false)}
      />

      {kernelBusy && (
        <div className="kernel-progress" role="status" aria-live="polite">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{kernelMessage || 'Building CAD solid…'}</span>
            <button type="button" className="cad-btn cad-btn--sm" onClick={cancelKernel}>Cancel</button>
          </div>
          <div className="kp-bar">
            <div className="kp-fill" style={{ width: `${kernelPercent}%` }} />
          </div>
        </div>
      )}

      {toasts.length > 0 && (
        <div className="toast-stack" role="region" aria-label="Notifications">
          {toasts.map((t) => (
            <button key={t.id} type="button" className={`toast toast--${t.tone}`} onClick={() => dismissToast(t.id)}>
              {t.text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
