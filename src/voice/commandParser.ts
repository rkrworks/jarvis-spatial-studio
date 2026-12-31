import type { PrimitiveKind, SafeAppCommand, UnitKind } from '../types/spatial';
import { parseUnitName } from '../geometry/units';

const PRIMITIVE_SYNONYMS: ReadonlyArray<[RegExp, PrimitiveKind]> = [
  [/\b(cube|box|rectangular prism|block|prism)\b/i, 'box'],
  [/\b(sphere|ball|orb)\b/i, 'sphere'],
  [/\b(cylinder|pipe|tube|pillar)\b/i, 'cylinder'],
  [/\b(cone)\b/i, 'cone'],
  [/\b(pyramid)\b/i, 'pyramid'],
  [/\b(torus|donut|ring)\b/i, 'torus'],
  [/\b(plane|flat|floor|sheet)\b/i, 'plane'],
  [/\b(polygon|hexagon|hex|pentagon|octagon)\b/i, 'polygon'],
  [/\b(extrusion|extruded shape|bracket)\b/i, 'extrusion'],
];

const ONES: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const NUMBER_WORD_TOKEN = new Set([
  ...Object.keys(ONES),
  ...Object.keys(TENS),
  'hundred',
  'thousand',
]);

/** B9: Proper compound English number-word parser (e.g. "forty five" -> 45, "one hundred twenty" -> 120). */
function parseWordSequence(tokens: string[]): number | null {
  let total = 0;
  let current = 0;
  let sawAny = false;
  for (const raw of tokens) {
    const t = raw.toLowerCase();
    if (t === 'and') continue;
    if (t in ONES) {
      current += ONES[t];
      sawAny = true;
    } else if (t in TENS) {
      current += TENS[t];
      sawAny = true;
    } else if (t === 'hundred') {
      current = (current === 0 ? 1 : current) * 100;
      sawAny = true;
    } else if (t === 'thousand') {
      total += (current === 0 ? 1 : current) * 1000;
      current = 0;
      sawAny = true;
    } else {
      break;
    }
  }
  return sawAny ? total + current : null;
}

function normalizeNumbers(text: string): string {
  const parts = text.toLowerCase().trim().replace(/-/g, ' ').split(/\s+/);
  const out: string[] = [];
  let i = 0;
  while (i < parts.length) {
    const tok = parts[i].replace(/[^a-z]/g, '');
    if (NUMBER_WORD_TOKEN.has(tok)) {
      const seq: string[] = [];
      while (i < parts.length) {
        const cleanTok = parts[i].replace(/[^a-z]/g, '');
        const punct = parts[i].slice(cleanTok.length);
        if (NUMBER_WORD_TOKEN.has(cleanTok) || (cleanTok === 'and' && seq.length > 0 && i + 1 < parts.length && NUMBER_WORD_TOKEN.has(parts[i + 1].replace(/[^a-z]/g, '')))) {
          seq.push(cleanTok);
          i++;
          if (punct) {
            const val = parseWordSequence(seq);
            out.push(`${val ?? seq.join(' ')}${punct}`);
            seq.length = 0;
            break;
          }
        } else {
          break;
        }
      }
      if (seq.length > 0) {
        const val = parseWordSequence(seq);
        out.push(val !== null ? String(val) : seq.join(' '));
      }
    } else {
      out.push(parts[i]);
      i++;
    }
  }
  return out.join(' ');
}

/**
 * Deterministic natural-language parser mapping spoken or typed instructions
 * into a closed, validated SafeAppCommand union.
 */
export function parseVoiceCommand(rawText: string, defaultUnit: UnitKind = 'cm'): SafeAppCommand | null {
  const cleaned = normalizeNumbers(rawText).replace(/[.,!?]+$/g, '').trim();
  if (!cleaned) return null;

  // Undo / Redo
  if (/\b(undo)\b/.test(cleaned)) {
    return { type: 'undo' };
  }
  if (/\b(redo)\b/.test(cleaned)) {
    return { type: 'redo' };
  }

  // Save
  if (/\b(save)( the)?( scene| workspace| project)?\b/.test(cleaned)) {
    return { type: 'save_scene' };
  }

  // Duplicate
  if (/\b(duplicate|clone|copy)\b/.test(cleaned)) {
    return { type: 'duplicate_selected' };
  }

  // Delete / Remove
  if (/\b(delete|remove)\b/.test(cleaned) && !/\bmeasurement/.test(cleaned)) {
    return { type: 'delete_selected' };
  }

  // Clear measurements
  if (/\b(clear|remove|delete)\s+(all\s+)?measurements?\b/.test(cleaned)) {
    return { type: 'clear_measurements' };
  }

  // Show volume / metrics
  if (/\b(show|what(?:'s| is)|calculate|compute)\s+(the\s+)?(volume|area|metrics|dimensions|size)\b/.test(cleaned)) {
    return { type: 'show_volume' };
  }

  // Measure distance / angle
  if (/\bmeasure\b/.test(cleaned)) {
    if (/\bangle\b/.test(cleaned)) {
      return { type: 'set_tool', tool: 'measure_angle' };
    }
    return { type: 'measure_mode', tool: 'measure_distance' };
  }

  // Symmetry / mirror
  if (/\b(symmetrical|symmetric|mirror|flip)\b/.test(cleaned)) {
    const axisMatch = cleaned.match(/\b(x|y|z)\b/);
    const axis = (axisMatch?.[1] as 'x' | 'y' | 'z') ?? 'x';
    return { type: 'mirror_selected', axis };
  }

  // Subdivide
  if (/\b(subdivide|smooth mesh|more detail)\b/.test(cleaned)) {
    return { type: 'subdivide_selected' };
  }

  // Focus selected
  if (/\b(focus|frame|center camera)\b/.test(cleaned)) {
    return { type: 'focus_selected' };
  }

  // Select all
  if (/\bselect all\b/.test(cleaned)) {
    return { type: 'select_all' };
  }

  // Workspace mode
  if (/\b(engineering|precision)\s+mode\b/.test(cleaned)) {
    return { type: 'set_mode', mode: 'engineering' };
  }
  if (/\b(creative)\s+mode\b/.test(cleaned)) {
    return { type: 'set_mode', mode: 'creative' };
  }

  // Unit switch
  const unitSwitch = cleaned.match(/\b(?:switch|set|change)\s+(?:the\s+)?units?\s+to\s+(mm|cm|m|in|millimeters?|centimeters?|metres?|meters?|inches?|millimetres?|centimetres?)\b/);
  if (unitSwitch) {
    const u = parseUnitName(unitSwitch[1]);
    if (u) return { type: 'set_unit', unit: u };
  }

  // Drawing mode
  if (/\b(start drawing|draw mode|sketch mode|virtual pen)\b/.test(cleaned)) {
    return { type: 'set_tool', tool: 'draw' };
  }

  // Create primitive
  if (/\b(create|add|make|spawn|new|build)\b/.test(cleaned)) {
    for (const [regex, primitive] of PRIMITIVE_SYNONYMS) {
      if (regex.test(cleaned)) {
        return { type: 'create_primitive', primitive };
      }
    }
  }

  // Set dimension: "set its width to 20 centimetres"
  const dimMatch = cleaned.match(
    /\b(width|height|depth|radius|diameter|tall|wide|deep)\s+(?:to|of|=)?\s*(-?\d+(?:\.\d+)?)\s*(mm|cm|m|in|millimeters?|centimeters?|millimetres?|centimetres?|meters?|metres?|inches?)?\b/,
  );
  if (dimMatch) {
    const rawDim = dimMatch[1];
    const dimension =
      rawDim === 'wide' ? 'width' : rawDim === 'tall' ? 'height' : rawDim === 'deep' ? 'depth' : (rawDim as 'width' | 'height' | 'depth' | 'radius' | 'diameter');
    const value = Number(dimMatch[2]);
    const unit = dimMatch[3] ? parseUnitName(dimMatch[3]) ?? defaultUnit : defaultUnit;
    if (Number.isFinite(value) && value > 0) {
      return { type: 'set_dimension', dimension, value, unit };
    }
  }

  // Rotate: "rotate it 45 degrees [around x/y/z]"
  const rotMatch = cleaned.match(/\brotate(?:\s+\w+)*?\s+(-?\d+(?:\.\d+)?)\s*(?:deg|degrees?)?(?:\s+(?:on|around|about)\s+(?:the\s+)?(x|y|z)(?:\s+axis)?)?\b/);
  if (rotMatch) {
    const degrees = Number(rotMatch[1]);
    const axis = (rotMatch[2] as 'x' | 'y' | 'z') ?? 'y';
    if (Number.isFinite(degrees)) {
      return { type: 'rotate_object', degrees, axis, relative: true };
    }
  }

  // Scale: "scale it to 2" / "scale by 150 percent" / "double size" / "half size"
  if (/\bdouble\b.*\bsize\b/.test(cleaned)) {
    return { type: 'scale_object', value: 2, relative: true };
  }
  if (/\bhalf\b.*\bsize\b/.test(cleaned)) {
    return { type: 'scale_object', value: 0.5, relative: true };
  }
  const scaleMatch = cleaned.match(/\bscale(?:\s+\w+)*?\s+(to|by)?\s*(\d+(?:\.\d+)?)\s*(%|percent)?\b/);
  if (scaleMatch) {
    const prep = scaleMatch[1];
    const raw = Number(scaleMatch[2]);
    const isPercent = Boolean(scaleMatch[3]);
    const val = isPercent ? raw / 100 : raw;
    // B10: "scale by X" or "scale by X%" multiplies current scale; "scale to X" sets absolute scale.
    const relative = prep === 'by' || (isPercent && prep !== 'to');
    if (Number.isFinite(val) && val > 0.05 && val < 20) {
      return { type: 'scale_object', value: val, relative };
    }
  }

  // Move: "move up 20 cm"
  const moveMatch = cleaned.match(
    /\b(?:move|shift|translate)(?:\s+\w+)*?\s+(up|down|left|right|forward|back|backward)(?:\s+(?:by\s+)?(\d+(?:\.\d+)?)\s*(mm|cm|m|in|millimeters?|centimeters?|millimetres?|centimetres?|meters?|metres?|inches?)?)?\b/,
  );
  if (moveMatch) {
    const dir = moveMatch[1];
    const amt = moveMatch[2] ? Number(moveMatch[2]) : 25;
    const unit = moveMatch[3] ? parseUnitName(moveMatch[3]) ?? defaultUnit : defaultUnit;
    const vec: [number, number, number] =
      dir === 'up'
        ? [0, amt, 0]
        : dir === 'down'
          ? [0, -amt, 0]
          : dir === 'left'
            ? [-amt, 0, 0]
            : dir === 'right'
              ? [amt, 0, 0]
              : dir === 'forward'
                ? [0, 0, -amt]
                : [0, 0, amt];
    return { type: 'set_position', vector: vec, unit, relative: true };
  }

  // Standalone primitive name (e.g., "box tool", "extrusion tool" -> "extrude" B11)
  for (const [regex, primitive] of PRIMITIVE_SYNONYMS) {
    if (regex.test(cleaned) && /\btool\b/.test(cleaned)) {
      const toolId = primitive === 'extrusion' ? 'extrude' : primitive;
      return { type: 'set_tool', tool: toolId as SafeAppCommand['tool'] };
    }
  }

  return null;
}

const ALLOWED_COMMAND_TYPES = new Set<SafeAppCommand['type']>([
  'create_primitive',
  'set_dimension',
  'set_position',
  'rotate_object',
  'scale_object',
  'duplicate_selected',
  'delete_selected',
  'mirror_selected',
  'subdivide_selected',
  'measure_mode',
  'show_volume',
  'set_tool',
  'set_unit',
  'set_mode',
  'undo',
  'redo',
  'focus_selected',
  'select_all',
  'clear_measurements',
  'save_scene',
]);

const ALLOWED_PRIMITIVES = new Set<PrimitiveKind>([
  'box', 'sphere', 'cylinder', 'cone', 'pyramid', 'torus', 'plane', 'polygon', 'extrusion',
]);

/** Strictly validate any external/AI-produced object before execution. */
export function validateSafeCommand(raw: unknown): SafeAppCommand | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.type !== 'string' || !ALLOWED_COMMAND_TYPES.has(obj.type as SafeAppCommand['type'])) {
    return null;
  }
  const type = obj.type as SafeAppCommand['type'];
  const cmd: SafeAppCommand = { type };

  if (type === 'create_primitive') {
    if (typeof obj.primitive !== 'string' || !ALLOWED_PRIMITIVES.has(obj.primitive as PrimitiveKind)) {
      return null;
    }
    cmd.primitive = obj.primitive as PrimitiveKind;
  }

  if (type === 'set_dimension') {
    const dims = ['width', 'height', 'depth', 'radius', 'diameter'];
    if (typeof obj.dimension !== 'string' || !dims.includes(obj.dimension)) return null;
    if (typeof obj.value !== 'number' || !Number.isFinite(obj.value) || obj.value <= 0 || obj.value > 5000) return null;
    cmd.dimension = obj.dimension as SafeAppCommand['dimension'];
    cmd.value = obj.value;
    if (typeof obj.unit === 'string') {
      const u = parseUnitName(obj.unit);
      if (u) cmd.unit = u;
    }
  }

  if (type === 'rotate_object') {
    if (typeof obj.degrees !== 'number' || !Number.isFinite(obj.degrees) || Math.abs(obj.degrees) > 720) return null;
    cmd.degrees = obj.degrees;
    cmd.axis = obj.axis === 'x' || obj.axis === 'y' || obj.axis === 'z' ? obj.axis : 'y';
    cmd.relative = typeof obj.relative === 'boolean' ? obj.relative : true;
  }

  if (type === 'scale_object') {
    if (typeof obj.value !== 'number' || !Number.isFinite(obj.value) || obj.value <= 0.05 || obj.value > 20) return null;
    cmd.value = obj.value;
    cmd.relative = Boolean(obj.relative);
  }

  if (type === 'mirror_selected') {
    cmd.axis = obj.axis === 'x' || obj.axis === 'y' || obj.axis === 'z' ? obj.axis : 'x';
  }

  if (type === 'set_unit') {
    const u = typeof obj.unit === 'string' ? parseUnitName(obj.unit) : null;
    if (!u) return null;
    cmd.unit = u;
  }

  if (type === 'set_mode') {
    if (obj.mode !== 'creative' && obj.mode !== 'engineering') return null;
    cmd.mode = obj.mode;
  }

  if (type === 'set_position') {
    if (!Array.isArray(obj.vector) || obj.vector.length !== 3) return null;
    if (!obj.vector.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 10000)) return null;
    cmd.vector = [obj.vector[0], obj.vector[1], obj.vector[2]];
    cmd.relative = Boolean(obj.relative);
    if (typeof obj.unit === 'string') {
      const u = parseUnitName(obj.unit);
      if (u) cmd.unit = u;
    }
  }

  return cmd;
}
