import test from "node:test";
import assert from "node:assert/strict";
import {
  clampKnobValue,
  knobValueToAngle,
  knobValueToRatio,
  snapKnobValue,
} from "../src/lib/knobMath";
import { clampListenerVolume, DEFAULT_LISTENER_VOLUME, formatGainReadout } from "../src/lib/preferences";

test("rotary knob clamps and maps values symmetrically across -135..+135 deg", () => {
  assert.equal(clampKnobValue(-5, 0, 1), 0);
  assert.equal(clampKnobValue(2.5, 0, 1), 1);
  assert.equal(clampKnobValue(Number.NaN, 2, 200), 2);

  assert.equal(knobValueToRatio(0.5, 0, 1), 0.5);
  assert.equal(knobValueToAngle(0, 0, 1), -135);
  assert.equal(knobValueToAngle(0.5, 0, 1), 0);
  assert.equal(knobValueToAngle(1, 0, 1), 135);
});

test("rotary knob snaps cleanly to step increments", () => {
  assert.equal(snapKnobValue(0.844, 0, 1, 0.02), 0.84);
  assert.equal(snapKnobValue(41, 2, 200, 2), 42);
  assert.equal(snapKnobValue(1, 2, 200, 2), 2);
});

test("listener volume preference clamp and dB readout match hardware expectations", () => {
  assert.equal(clampListenerVolume(1.5), 1);
  assert.equal(clampListenerVolume(-0.2), 0);
  assert.equal(clampListenerVolume(Number.NaN), DEFAULT_LISTENER_VOLUME);

  assert.deepEqual(formatGainReadout(0), { percentLabel: "0%", dbLabel: "-INF dB" });
  assert.deepEqual(formatGainReadout(1), { percentLabel: "100%", dbLabel: "+0.0 dB" });
  assert.equal(formatGainReadout(0.5).percentLabel, "50%");
  assert.ok(formatGainReadout(0.5).dbLabel.startsWith("-6.0"));
});
