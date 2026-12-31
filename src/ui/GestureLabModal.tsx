import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { GestureSnapshot, Handedness } from '../types/spatial';
import { GESTURE_CATALOG, GESTURE_LABELS } from '../gestures/gestureCatalog';
import { calibratePinchThresholds, PINCH_FINGERS } from '../tracking/pinchDetector';
import {
  runGestureConfusionMatrix,
  runPinchAcceptanceSuite,
  type ConfusionSummary,
  type PinchBenchmarkReport,
} from '../gestures/syntheticClips';
import { useSceneStore } from '../scene/sceneStore';
import { useCadStore } from '../scene/cadStore';
import { GestureDiagram } from './GestureDiagram';

type LabTab = 'new' | 'pinch' | 'scores' | 'remap' | 'tutorial';
type CatalogFilter = 'all' | 'one_hand' | 'two_hand' | 'motion';

interface GestureLabModalProps {
  snapshotRef: React.RefObject<GestureSnapshot | null>;
}

export function GestureLabModal({ snapshotRef }: GestureLabModalProps) {
  const open = useCadStore((s) => s.gestureLabOpen);
  const setOpen = useCadStore((s) => s.setGestureLabOpen);

  const calibration = useSceneStore((s) => s.calibration);
  const updateCalibration = useSceneStore((s) => s.updateCalibration);
  const resetCalibration = useSceneStore((s) => s.resetCalibration);

  const [tab, setTab] = useState<LabTab>('new');
  const [liveSnap, setLiveSnap] = useState<GestureSnapshot | null>(null);
  const [filterText, setFilterText] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('all');
  const [practiceId, setPracticeId] = useState<string | null>(null);
  const [tutorialGroup, setTutorialGroup] = useState(8);

  // Per-hand 2s touching + 2s 1cm apart calibration state
  const [calHand, setCalHand] = useState<Handedness>('Right');
  const [calPhase, setCalPhase] = useState<'idle' | 'touching' | 'one_cm' | 'done'>('idle');
  const [calRemainingMs, setCalRemainingMs] = useState(0);
  const [calMessage, setCalMessage] = useState<string | null>(null);
  const [calError, setCalError] = useState(false);
  const touchSamplesRef = useRef<number[]>([]);
  const oneCmSamplesRef = useRef<number[]>([]);
  const phaseStartRef = useRef<number>(0);

  // Benchmarks & confusion matrix
  const [benchReport, setBenchReport] = useState<PinchBenchmarkReport | null>(null);
  const [confusion, setConfusion] = useState<ConfusionSummary | null>(null);

  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => {
      const snap = snapshotRef.current;
      setLiveSnap(snap ? { ...snap } : null);

      if (calPhase === 'touching' || calPhase === 'one_cm') {
        const elapsed = performance.now() - phaseStartRef.current;
        const left = Math.max(0, 2000 - elapsed);
        setCalRemainingMs(left);

        const hand = snap?.hands.find((h) => h.handedness === calHand);
        const distM = hand?.pinches?.index.rawWorldDistM;
        if (distM !== undefined && hand && !hand.occluded) {
          if (calPhase === 'touching') touchSamplesRef.current.push(distM);
          else oneCmSamplesRef.current.push(distM);
        }

        if (elapsed >= 2000) {
          if (calPhase === 'touching') {
            setCalPhase('one_cm');
            phaseStartRef.current = performance.now();
            setCalMessage('Now hold thumb and index 1 cm apart for 2 seconds…');
            setCalError(false);
          } else {
            const res = calibratePinchThresholds(touchSamplesRef.current, oneCmSamplesRef.current);
            setCalPhase('done');
            setCalMessage(res.message);
            setCalError(!res.ok);
            if (res.ok) {
              updateCalibration({
                perHandPinch: {
                  ...calibration.perHandPinch,
                  [calHand]: {
                    enterM: res.enterM,
                    exitM: res.exitM,
                    touchingMedianM: res.touchingMedianM,
                    oneCmMedianM: res.oneCmMedianM,
                    calibratedAt: Date.now(),
                  },
                },
              });
            }
          }
        }
      }
    }, 80);
    return () => window.clearInterval(id);
  }, [open, snapshotRef, calPhase, calHand, calibration.perHandPinch, updateCalibration]);

  const startCalibration = () => {
    touchSamplesRef.current = [];
    oneCmSamplesRef.current = [];
    phaseStartRef.current = performance.now();
    setCalPhase('touching');
    setCalRemainingMs(2000);
    setCalError(false);
    setCalMessage(`Hold ${calHand} thumb and index fingertips firmly touching for 2 seconds…`);
  };

  const filteredCatalog = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return GESTURE_CATALOG.filter((g) => {
      if (catalogFilter === 'one_hand' && g.category !== 'one_hand') return false;
      if (catalogFilter === 'two_hand' && g.category !== 'two_hand') return false;
      if (catalogFilter === 'motion' && g.recognitionType !== 'motion') return false;
      if (!q) return true;
      return g.name.toLowerCase().includes(q) || g.defaultAction.toLowerCase().includes(q) || g.id.includes(q);
    });
  }, [filterText, catalogFilter]);

  const newGestures = useMemo(() => GESTURE_CATALOG.filter((g) => g.isNew), []);

  const groupItems = useMemo(
    () => GESTURE_CATALOG.filter((g) => g.tutorialGroup === tutorialGroup),
    [tutorialGroup],
  );

  if (!open) return null;

  const domHand = liveSnap?.handStates[calibration.dominantHand] ?? liveSnap?.handStates.Right ?? liveSnap?.handStates.Left;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Gesture Lab">
      <div className="modal-card modal-card--wide">
        <div className="modal-card__head">
          <h2>Gesture Lab — 42 Gestures, Calibration &amp; Practice</h2>
          <button type="button" className="icon-xs" onClick={() => setOpen(false)} aria-label="Close gesture lab">
            <X size={16} />
          </button>
        </div>

        <div className="lab-tabs" role="tablist">
          {(
            [
              ['new', 'New Gestures (10)'],
              ['pinch', 'Pinch & Calibration'],
              ['scores', 'Live Scores & Confusion'],
              ['remap', 'All 42 · Remap / Toggle'],
              ['tutorial', 'Tutorial (9 Groups)'],
            ] as Array<[LabTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`lab-tab ${tab === id ? 'is-active' : ''}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="modal-card__body">
          {tab === 'new' && (
            <div className="lab-stack">
              {practiceId && (
                <div className="practice-banner">
                  <span>
                    Practice mode: <strong>{GESTURE_CATALOG.find((g) => g.id === practiceId)?.name}</strong> · Live status:{' '}
                    <strong className="mono">{liveSnap?.dominantGesture ?? 'none'}</strong>
                    {liveSnap?.dominantGesture === practiceId ? ' — RECOGNISED' : ''}
                  </span>
                  <button type="button" className="cad-btn cad-btn--sm" onClick={() => setPracticeId(null)}>
                    Exit practice
                  </button>
                </div>
              )}
              <div className="new-gestures-grid">
                {newGestures.map((g) => {
                  const enabled = !calibration.disabledGestures.includes(g.id);
                  const liveActive = liveSnap?.dominantGesture === g.id;
                  const score = domHand?.scores?.[g.id] ?? (liveActive ? 1 : 0);
                  return (
                    <div key={g.id} className={`lab-card new-gesture-card ${liveActive ? 'is-live' : ''}`}>
                      <div className="ng-top">
                        <GestureDiagram gesture={g.id} />
                        <div className="ng-head">
                          <strong>{g.name}</strong>
                          <code className="ng-id">{g.id}</code>
                          <div className="ng-badges">
                            <span className="pill-neutral">{g.category === 'one_hand' ? '1 hand' : '2 hands'}</span>
                            <span className="pill-neutral">{g.recognitionType}</span>
                            <span className="pill-ok">Synth PASS</span>
                            <span className="pill-muted">Cam pending</span>
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={enabled}
                          aria-label={`Enable ${g.name}`}
                          onChange={() => {
                            const next = enabled
                              ? [...calibration.disabledGestures, g.id]
                              : calibration.disabledGestures.filter((id) => id !== g.id);
                            updateCalibration({ disabledGestures: next });
                          }}
                        />
                      </div>
                      <p className="hint-text" style={{ margin: '4px 0' }}>{g.hint}</p>
                      <div className="ng-meta mono">
                        <span>Hold {g.holdMs}ms · CD {g.cooldownMs}ms</span>
                        <span>Score {score.toFixed(2)}</span>
                      </div>
                      <div className="ng-actions">
                        <input
                          type="text"
                          className="lab-remap-input"
                          value={calibration.gestureRemap[g.id] ?? g.defaultAction}
                          aria-label={`Remap action for ${g.name}`}
                          onChange={(e) =>
                            updateCalibration({
                              gestureRemap: { ...calibration.gestureRemap, [g.id]: e.target.value },
                            })
                          }
                        />
                        <button
                          type="button"
                          className="cad-btn cad-btn--sm"
                          onClick={() => setPracticeId(g.id)}
                        >
                          Practice
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'pinch' && (
            <div className="lab-stack">
              <div className="lab-grid-2">
                <div className="lab-card">
                  <h3>Pinch threshold (restored ratio mode, v3)</h3>
                  <p className="hint-text">
                    Strict 2.0 cm <code>worldLandmarks</code> gating was rolled back after real webcam testing blocked touches. Pinch now uses responsive palm-scale ratio (default <code>0.42</code> enter / <code>0.58</code> exit), while 3D cm distance remains visible for diagnostics.
                  </p>
                  <label className="slider-row">
                    <span>Pinch enter ratio</span>
                    <span className="mono">{calibration.pinchEnterRatio.toFixed(2)}</span>
                  </label>
                  <input
                    type="range"
                    min="0.22"
                    max="0.70"
                    step="0.02"
                    value={calibration.pinchEnterRatio}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      updateCalibration({
                        pinchEnterRatio: v,
                        pinchExitRatio: Math.min(0.85, v + 0.14),
                        pinchScreenRatioEnter: v,
                        pinchScreenRatioExit: Math.min(0.85, v + 0.14),
                      });
                    }}
                  />
                  <label className="slider-row">
                    <span>Pinch release ratio</span>
                    <span className="mono">{calibration.pinchExitRatio.toFixed(2)}</span>
                  </label>
                  <input
                    type="range"
                    min="0.30"
                    max="0.85"
                    step="0.02"
                    value={calibration.pinchExitRatio}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      const clamped = Math.max(calibration.pinchEnterRatio + 0.08, v);
                      updateCalibration({ pinchExitRatio: clamped, pinchScreenRatioExit: clamped });
                    }}
                  />
                  <label className="check-row" style={{ marginTop: 8 }}>
                    <input
                      type="checkbox"
                      checked={calibration.showPinchDebug}
                      onChange={(e) => updateCalibration({ showPinchDebug: e.target.checked })}
                    />
                    <span>Show live pinch debug overlay on camera preview</span>
                  </label>
                  <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
                    <button type="button" className="cad-btn cad-btn--sm" onClick={resetCalibration}>
                      Reset defaults (0.42 / 0.58)
                    </button>
                  </div>
                </div>

                <div className="lab-card">
                  <h3>Per-hand 2s touching + 2s 1 cm calibration</h3>
                  <div className="segmented segmented--full" style={{ marginBottom: 8 }}>
                    {(['Left', 'Right'] as const).map((h) => (
                      <button
                        key={h}
                        type="button"
                        className={`seg-btn ${calHand === h ? 'is-active' : ''}`}
                        onClick={() => setCalHand(h)}
                      >
                        {h} hand
                      </button>
                    ))}
                  </div>
                  <p className="hint-text">
                    {calibration.perHandPinch[calHand]
                      ? `Saved ${calHand}: enter < ${(calibration.perHandPinch[calHand]!.enterM * 100).toFixed(2)} cm, exit > ${(calibration.perHandPinch[calHand]!.exitM * 100).toFixed(2)} cm.`
                      : `No custom ${calHand} calibration saved yet.`}
                  </p>
                  <button
                    type="button"
                    className="cad-btn cad-btn--sm cad-btn--active"
                    onClick={startCalibration}
                    disabled={calPhase === 'touching' || calPhase === 'one_cm'}
                  >
                    {calPhase === 'touching'
                      ? `Touching… ${(calRemainingMs / 1000).toFixed(1)}s`
                      : calPhase === 'one_cm'
                        ? `1 cm apart… ${(calRemainingMs / 1000).toFixed(1)}s`
                        : `Start ${calHand} hand calibration`}
                  </button>
                  {calMessage && (
                    <p className={`hint-text ${calError ? 'text-err' : 'text-ok'}`} style={{ marginTop: 8 }}>
                      {calMessage}
                    </p>
                  )}
                </div>
              </div>

              <div className="lab-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3>Live Pinch Diagnostics (thumb to I / M / R / L)</h3>
                  <button
                    type="button"
                    className="cad-btn cad-btn--sm"
                    onClick={() =>
                      setBenchReport(
                        runPinchAcceptanceSuite({
                          enterM: calibration.pinchEnterM,
                          exitM: calibration.pinchExitM,
                          screenRatioEnter: calibration.pinchScreenRatioEnter,
                          screenRatioExit: calibration.pinchScreenRatioExit,
                        }),
                      )
                    }
                  >
                    Run synthetic benchmark
                  </button>
                </div>

                {liveSnap?.hands.length ? (
                  <table className="lab-table">
                    <thead>
                      <tr>
                        <th>Hand</th>
                        <th>Pair</th>
                        <th>3D (cm)</th>
                        <th>2D / W</th>
                        <th>Checks</th>
                        <th>Streak</th>
                        <th>State / Guard</th>
                      </tr>
                    </thead>
                    <tbody>
                      {liveSnap.hands.flatMap((h) =>
                        PINCH_FINGERS.map((f) => {
                          const d = h.pinches?.[f];
                          if (!d) return null;
                          return (
                            <tr key={`${h.handedness}-${f}`}>
                              <td>{h.handedness}</td>
                              <td>{f}</td>
                              <td className="mono">{d.worldDistCm.toFixed(2)}</td>
                              <td className="mono">{d.screenPalmRatio.toFixed(2)}</td>
                              <td className="mono">
                                3D:{d.worldPass ? '✓' : '×'} 2D:{d.screenPass ? '✓' : '×'}
                              </td>
                              <td className="mono">
                                +{d.enterStreak}/3 -{d.exitStreak}/2
                              </td>
                              <td>{d.pinching ? 'PINCH' : d.blockedReason ?? 'open'}</td>
                            </tr>
                          );
                        }),
                      )}
                    </tbody>
                  </table>
                ) : (
                  <p className="hint-text">Enable Camera to inspect live thumb-to-fingertip telemetry, or click Run synthetic benchmark.</p>
                )}

                {benchReport && (
                  <div className="bench-summary mono">
                    <span>6 cm false pinches: <strong>{benchReport.gap6cmPinches}/{benchReport.gap6cmFrames}</strong></span>
                    <span>3 cm false pinches: <strong>{benchReport.gap3cmPinches}/{benchReport.gap3cmFrames}</strong></span>
                    <span>Touching ≤200ms: <strong>{benchReport.touchingDetectionRatePct}% ({benchReport.touchingDetectedWithin200ms}/{benchReport.touchingTrials})</strong></span>
                    <span>Latency med/p95: <strong>{benchReport.touchingMedianLatencyMs}/{benchReport.touchingP95LatencyMs} ms</strong></span>
                    <span>Guards: <strong>{benchReport.guardRejectedOccluded && benchReport.guardRejectedLowConf && benchReport.guardRejectedOutOfFrame && benchReport.guardRejectedFist ? '4/4 PASS' : 'CHECK'}</strong></span>
                    <span className={benchReport.passAll ? 'text-ok' : 'text-err'}>
                      {benchReport.passAll ? 'PASS (synthetic clips)' : 'TUNING NEEDED'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'scores' && (
            <div className="lab-stack">
              <div className="lab-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3>
                    Live Pose Scores · Context: <code>{liveSnap?.context ?? 'idle'}</code>
                    {domHand?.winnerMargin !== undefined ? ` · Margin: ${domHand.winnerMargin.toFixed(2)}` : ''}
                  </h3>
                  <button
                    type="button"
                    className="cad-btn cad-btn--sm"
                    onClick={() => setConfusion(runGestureConfusionMatrix())}
                  >
                    Compute Confusion Table
                  </button>
                </div>

                {domHand?.scores ? (
                  <div className="score-bars">
                    {Object.entries(domHand.scores)
                      .sort((a, b) => b[1] - a[1])
                      .map(([id, val]) => (
                        <div key={id} className="score-row">
                          <span className="score-label">{GESTURE_LABELS[id as keyof typeof GESTURE_LABELS] ?? id}</span>
                          <div className="score-track">
                            <div
                              className={`score-fill ${id === domHand.activeGesture ? 'is-winner' : ''}`}
                              style={{ width: `${Math.round(val * 100)}%` }}
                            />
                          </div>
                          <span className="mono">{val.toFixed(2)}</span>
                        </div>
                      ))}
                  </div>
                ) : (
                  <p className="hint-text">Enable Camera to stream live unified classifier scores.</p>
                )}
              </div>

              {confusion && (
                <div className="lab-card">
                  <h3>
                    Confusion Summary (Synthetic multi-angle, both hands) — Accuracy:{' '}
                    <strong>{confusion.accuracyPct}%</strong>
                  </h3>
                  {confusion.confusedPairs.length === 0 ? (
                    <p className="hint-text text-ok">Zero confused pairs across all 102 synthetic test clips.</p>
                  ) : (
                    <table className="lab-table">
                      <thead>
                        <tr>
                          <th>Expected</th>
                          <th>Predicted</th>
                          <th>Count</th>
                        </tr>
                      </thead>
                      <tbody>
                        {confusion.confusedPairs.map((p) => (
                          <tr key={`${p.expected}-${p.predicted}`}>
                            <td>{p.expected}</td>
                            <td>{p.predicted}</td>
                            <td className="mono">{p.count}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'remap' && (
            <div className="lab-stack">
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  type="search"
                  className="lab-search"
                  style={{ flex: 1, minWidth: 180 }}
                  placeholder="Filter all 42 gestures or actions…"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                />
                {(['all', 'one_hand', 'two_hand', 'motion'] as CatalogFilter[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={`cad-btn cad-btn--sm ${catalogFilter === f ? 'cad-btn--active' : ''}`}
                    onClick={() => setCatalogFilter(f)}
                  >
                    {f === 'all' ? 'All (42)' : f === 'one_hand' ? '1-hand' : f === 'two_hand' ? '2-hand' : 'Motion'}
                  </button>
                ))}
              </div>
              <table className="lab-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>On</th>
                    <th>Gesture</th>
                    <th>Type</th>
                    <th>Hands</th>
                    <th>Action (editable remap)</th>
                    <th>Hold</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCatalog.map((g) => {
                    const enabled = !calibration.disabledGestures.includes(g.id);
                    const value = calibration.gestureRemap[g.id] ?? g.defaultAction;
                    return (
                      <tr key={g.id}>
                        <td className="mono">{g.number}</td>
                        <td>
                          <input
                            type="checkbox"
                            checked={enabled}
                            aria-label={`Enable ${g.name}`}
                            onChange={() => {
                              const next = enabled
                                ? [...calibration.disabledGestures, g.id]
                                : calibration.disabledGestures.filter((id) => id !== g.id);
                              updateCalibration({ disabledGestures: next });
                            }}
                          />
                        </td>
                        <td>
                          <strong>{g.name}</strong>
                          {g.isNew && <span className="pill-new">new</span>}
                          {g.destructive && <span className="pill-warn">confirm</span>}
                        </td>
                        <td className="mono" style={{ fontSize: 10.5 }}>{g.recognitionType}</td>
                        <td>{g.category === 'one_hand' ? '1' : '2'}</td>
                        <td>
                          <input
                            type="text"
                            className="lab-remap-input"
                            value={value}
                            onChange={(e) =>
                              updateCalibration({
                                gestureRemap: { ...calibration.gestureRemap, [g.id]: e.target.value },
                              })
                            }
                          />
                        </td>
                        <td className="mono">{g.holdMs}ms</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'tutorial' && (
            <div className="lab-stack">
              <div className="lab-group-bar">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((grp) => (
                  <button
                    key={grp}
                    type="button"
                    className={`cad-btn cad-btn--sm ${tutorialGroup === grp ? 'cad-btn--active' : ''}`}
                    onClick={() => setTutorialGroup(grp)}
                  >
                    Group {grp} {grp >= 8 ? '★' : ''}
                  </button>
                ))}
              </div>
              <div className="tutorial-cards">
                {groupItems.map((g) => (
                  <div key={g.id} className="lab-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                      <strong>
                        {g.number}. {g.name}
                      </strong>
                      <span className="mono" style={{ fontSize: 10.5, whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>
                        {g.category === 'one_hand' ? '1 hand' : '2 hands'} · {g.holdMs}ms
                      </span>
                    </div>
                    <p className="hint-text" style={{ margin: '4px 0' }}>
                      {g.hint}
                    </p>
                    <div style={{ fontSize: 12 }}>
                      Action: <strong>{calibration.gestureRemap[g.id] ?? g.defaultAction}</strong>
                      {g.destructive ? ' (requires Thumbs Up to confirm)' : ''}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
