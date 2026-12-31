# Third-Party Notices

JARVIS Spatial Studio incorporates techniques and adapted helpers from the following open-source projects and research:

## open-source-hands (MIT License)
- Repository: https://github.com/abouchedidxcode/open-source-hands
- Copyright (c) 2026 abouchedidxcode
- Adapted concepts/utilities: 3D joint-bend curl feature extraction, geometric-mean × worst-rule pose scoring with specificity tie-breaking, clear-winner hysteresis, and Gesture Lab / synthetic hand pose testing patterns (`src/gestures/poseFeatures.ts`, `src/gestures/gestureEngine.ts`, `src/gestures/syntheticClips.ts`).
- Licensed under the MIT License.

## 1€ Filter (Casiez et al., CHI 2012)
- Paper: Casiez, Roussel, Vogel — "1€ Filter: A Simple Speed-based Low-pass Filter for Noisy Input in Interactive Systems", CHI 2012.
- Reference: https://hal-lara.archives-ouvertes.fr/CRISTAL-MINT/hal-00670496v1
- Used in `src/tracking/oneEuroFilter.ts` for adaptive landmark and metric pinch-distance smoothing.

## MediaPipe Hand Landmarker (Apache-2.0 License)
- Documentation: https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker/web_js
- Runs 100% locally in the browser via `@mediapipe/tasks-vision` WASM + `hand_landmarker.task`.
