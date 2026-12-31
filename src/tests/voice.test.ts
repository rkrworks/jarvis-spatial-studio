import { describe, expect, it } from 'vitest';
import { parseVoiceCommand, validateSafeCommand } from '../voice/commandParser';

describe('Voice command parser', () => {
  it('parses every core prompt example command accurately', () => {
    expect(parseVoiceCommand('Create a cube.')).toEqual({ type: 'create_primitive', primitive: 'box' });
    expect(parseVoiceCommand('Set its width to 20 centimetres.')).toEqual({
      type: 'set_dimension',
      dimension: 'width',
      value: 20,
      unit: 'cm',
    });
    expect(parseVoiceCommand('Rotate it 45 degrees.')).toEqual({
      type: 'rotate_object',
      degrees: 45,
      axis: 'y',
      relative: true,
    });
    expect(parseVoiceCommand('Duplicate the selected object.')).toEqual({ type: 'duplicate_selected' });
    expect(parseVoiceCommand('Measure the distance between these points.')).toEqual({
      type: 'measure_mode',
      tool: 'measure_distance',
    });
    expect(parseVoiceCommand('Show the volume.')).toEqual({ type: 'show_volume' });
    expect(parseVoiceCommand('Make this symmetrical.')).toEqual({ type: 'mirror_selected', axis: 'x' });
    expect(parseVoiceCommand('Undo that.')).toEqual({ type: 'undo' });
  });

  it('rejects unsafe or malformed commands in validateSafeCommand', () => {
    expect(validateSafeCommand(null)).toBeNull();
    expect(validateSafeCommand({ type: 'eval_js', code: 'alert(1)' })).toBeNull();
    expect(validateSafeCommand({ type: 'create_primitive', primitive: 'exec_shell' })).toBeNull();
    expect(validateSafeCommand({ type: 'set_dimension', dimension: 'width', value: -5 })).toBeNull();
    expect(validateSafeCommand({ type: 'rotate_object', degrees: 99999 })).toBeNull();
    expect(validateSafeCommand({ type: 'set_dimension', dimension: 'height', value: 15, unit: 'mm' })).toEqual({
      type: 'set_dimension',
      dimension: 'height',
      value: 15,
      unit: 'mm',
    });
  });
});
