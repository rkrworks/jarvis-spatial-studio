import type { UnitKind } from '../types/spatial';

/** Scene base unit is 1.0 = 1 scene unit (nominal meter in uncalibrated space). */
const METERS_TO_UNIT: Record<UnitKind, number> = {
  m: 1,
  cm: 100,
  mm: 1000,
  in: 39.37007874015748,
};

const UNIT_DECIMALS: Record<UnitKind, number> = {
  m: 3,
  cm: 2,
  mm: 1,
  in: 2,
};

const UNIT_LABELS: Record<UnitKind, string> = {
  m: 'm',
  cm: 'cm',
  mm: 'mm',
  in: 'in',
};

export const ALL_UNITS: readonly UnitKind[] = ['mm', 'cm', 'm', 'in'];

export function metersToUnit(meters: number, unit: UnitKind, calibrationFactor = 1): number {
  return meters * calibrationFactor * METERS_TO_UNIT[unit];
}

export function unitToMeters(value: number, unit: UnitKind, calibrationFactor = 1): number {
  const safeFactor = calibrationFactor > 0 ? calibrationFactor : 1;
  return value / (safeFactor * METERS_TO_UNIT[unit]);
}

export function areaToUnit(sqMeters: number, unit: UnitKind, calibrationFactor = 1): number {
  const lin = calibrationFactor * METERS_TO_UNIT[unit];
  return sqMeters * lin * lin;
}

export function volumeToUnit(cuMeters: number, unit: UnitKind, calibrationFactor = 1): number {
  const lin = calibrationFactor * METERS_TO_UNIT[unit];
  return cuMeters * lin * lin * lin;
}

export function formatLength(
  meters: number,
  unit: UnitKind,
  calibrationFactor = 1,
  calibrated = false,
): string {
  const val = metersToUnit(meters, unit, calibrationFactor);
  const dec = UNIT_DECIMALS[unit];
  const suffix = calibrated ? UNIT_LABELS[unit] : `${UNIT_LABELS[unit]}*`;
  return `${val.toFixed(dec)} ${suffix}`;
}

export function formatArea(
  sqMeters: number,
  unit: UnitKind,
  calibrationFactor = 1,
  calibrated = false,
): string {
  const val = areaToUnit(sqMeters, unit, calibrationFactor);
  const dec = unit === 'mm' ? 1 : 2;
  const suffix = calibrated ? `${UNIT_LABELS[unit]}²` : `${UNIT_LABELS[unit]}²*`;
  return `${val.toFixed(dec)} ${suffix}`;
}

export function formatVolume(
  cuMeters: number,
  unit: UnitKind,
  calibrationFactor = 1,
  calibrated = false,
): string {
  const val = volumeToUnit(cuMeters, unit, calibrationFactor);
  const dec = unit === 'm' ? 4 : unit === 'mm' ? 1 : 2;
  const suffix = calibrated ? `${UNIT_LABELS[unit]}³` : `${UNIT_LABELS[unit]}³*`;
  return `${val.toFixed(dec)} ${suffix}`;
}

export function formatAngle(degrees: number): string {
  return `${degrees.toFixed(1)}°`;
}

export function unitLabel(unit: UnitKind): string {
  return UNIT_LABELS[unit];
}

export function parseUnitName(raw: string): UnitKind | null {
  const s = raw.toLowerCase().trim();
  if (s === 'mm' || s === 'millimeter' || s === 'millimeters' || s === 'millimetre' || s === 'millimetres') return 'mm';
  if (s === 'cm' || s === 'centimeter' || s === 'centimeters' || s === 'centimetre' || s === 'centimetres') return 'cm';
  if (s === 'm' || s === 'meter' || s === 'meters' || s === 'metre' || s === 'metres') return 'm';
  if (s === 'in' || s === 'inch' || s === 'inches' || s === '"') return 'in';
  return null;
}
