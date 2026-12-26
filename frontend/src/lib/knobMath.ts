export const KNOB_MIN_ANGLE = -135;
export const KNOB_MAX_ANGLE = 135;
export const KNOB_SWEEP_DEG = KNOB_MAX_ANGLE - KNOB_MIN_ANGLE;

export function clampKnobValue(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function snapKnobValue(value: number, min: number, max: number, step: number): number {
  const clamped = clampKnobValue(value, min, max);
  if (step <= 0) return clamped;
  const steps = Math.round((clamped - min) / step);
  const precision = Math.max(0, Math.ceil(-Math.log10(step)) + 1);
  return clampKnobValue(Number((min + steps * step).toFixed(precision)), min, max);
}

export function knobValueToRatio(value: number, min: number, max: number): number {
  if (max <= min) return 0;
  return clampKnobValue((value - min) / (max - min), 0, 1);
}

export function knobValueToAngle(value: number, min: number, max: number): number {
  return KNOB_MIN_ANGLE + knobValueToRatio(value, min, max) * KNOB_SWEEP_DEG;
}
