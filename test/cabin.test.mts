import assert from 'node:assert/strict';
import test from 'node:test';
import { eyeState, summarizeCabin, type CabinFace } from '../src/shared/cabin.ts';

const face = (change: Partial<CabinFace> = {}): CabinFace => ({
  x: 240, y: 200, size: 150, leftEye: 0.9, rightEye: 0.85, yaw: 0, roll: 0, ...change,
});
const closedStill = face({ leftEye: 0.05, rightEye: 0.1 });

test('eyes: open if one eye is clearly open, closed only if both are clearly closed', () => {
  assert.equal(eyeState(face()), 'open');
  assert.equal(eyeState(closedStill), 'closed');
  assert.equal(eyeState(face({ leftEye: 0.1, rightEye: 0.4 })), 'unknown');
  assert.equal(eyeState(face({ leftEye: null, rightEye: undefined })), 'unknown');
});

test('closed eyes and no movement on every frame: occupant unresponsive', () => {
  const result = summarizeCabin({ width: 480, frames: [[closedStill], [closedStill], [closedStill], [closedStill], [closedStill]] }, 1);
  assert.deepEqual(result, { occupants: 1, eyesOpen: false, moving: false, unresponsive: true, observedAt: 1 });
});

test('eyes open: responsive, even if still', () => {
  const result = summarizeCabin({ width: 480, frames: [[face()], [face()], [face()]] });
  assert.equal(result.eyesOpen, true);
  assert.equal(result.unresponsive, false);
});

test('closed eyes but the head moves: not unresponsive', () => {
  const moved = { ...closedStill, x: 320 };
  const turned = { ...closedStill, yaw: 25 };
  assert.equal(summarizeCabin({ width: 480, frames: [[closedStill], [moved], [closedStill]] }).unresponsive, false);
  assert.equal(summarizeCabin({ width: 480, frames: [[closedStill], [turned], [closedStill]] }).unresponsive, false);
});

test('opening the eyes once counts as a reaction', () => {
  const result = summarizeCabin({ width: 480, frames: [[closedStill], [closedStill], [face()], [closedStill]] });
  assert.equal(result.moving, true);
  assert.equal(result.unresponsive, false);
});

test('no face visible: nothing is concluded, the alert is not shortened', () => {
  const result = summarizeCabin({ width: 480, frames: [[], [], [], []] });
  assert.deepEqual(result.occupants, 0);
  assert.equal(result.eyesOpen, undefined);
  assert.equal(result.unresponsive, false);
});

test('two occupants: the closest face (the driver) decides, both are counted', () => {
  const passenger = face({ x: 60, size: 80 });
  const result = summarizeCabin({ width: 480, frames: [[closedStill, passenger], [closedStill, passenger], [closedStill, passenger]] });
  assert.equal(result.occupants, 2);
  assert.equal(result.unresponsive, true);
});
