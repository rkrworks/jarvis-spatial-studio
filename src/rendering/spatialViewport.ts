/**
 * Backwards-compatible facade re-exporting the split viewport modules (F4).
 * See: viewportEngine.ts, viewportPicking.ts, viewportOverlays.ts, tools.ts.
 */
export { SpatialViewportEngine, type ProjectedLabel } from './viewportEngine';
export { ViewportPicker } from './viewportPicking';
export { ViewportOverlays } from './viewportOverlays';
export {
  createToolRegistry,
  commitStrokeToStore,
  finalizePendingBoxInStore,
  type ToolController,
  type ToolContext,
  type ToolInputEvent,
  type InputSource,
} from './tools';
