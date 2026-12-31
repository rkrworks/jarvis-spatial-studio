import type { SafeAppCommand } from '../types/spatial';
import { validateSafeCommand } from './commandParser';

const SYSTEM_INSTRUCTION = `You translate short 3D CAD voice/text instructions into ONE JSON object matching this exact schema. Return ONLY raw JSON, no markdown, no code fences, no explanations.
Allowed "type" values:
- create_primitive (primitive: box|sphere|cylinder|cone|pyramid|torus|plane|polygon|extrusion)
- set_dimension (dimension: width|height|depth|radius|diameter, value: number>0, unit: mm|cm|m|in)
- rotate_object (axis: x|y|z, degrees: number, relative: boolean)
- scale_object (value: number, relative: boolean)
- set_position (vector: [x,y,z], unit: mm|cm|m|in, relative: boolean)
- duplicate_selected
- delete_selected
- mirror_selected (axis: x|y|z)
- subdivide_selected
- measure_mode
- show_volume
- set_unit (unit: mm|cm|m|in)
- set_mode (mode: creative|engineering)
- undo
- redo
- focus_selected
- select_all
- clear_measurements
- save_scene
If the prompt cannot be mapped safely, return {"type":"invalid"}.`;

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

/**
 * Optional Gemini text-only command interpreter (B29).
 * Uses `gemini-3.8-flash` (configurable) and passes key via `x-goog-api-key` header.
 * Never transmits webcam frames; never executes arbitrary code.
 * Output is strictly validated against validateSafeCommand().
 */
export async function interpretCommandWithGemini(
  text: string,
  apiKey: string,
  model = DEFAULT_GEMINI_MODEL,
): Promise<SafeAppCommand | null> {
  const key = apiKey.trim();
  if (!key) return null;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': key,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 160,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`Gemini request failed (${response.status}).`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  if (!rawText) return null;

  try {
    const parsed: unknown = JSON.parse(rawText);
    return validateSafeCommand(parsed);
  } catch {
    return null;
  }
}
