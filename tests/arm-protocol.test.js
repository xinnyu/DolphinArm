const test = require('node:test');
const assert = require('node:assert/strict');

const protocol = require('../miniprogram/utils/arm-protocol');

test('builds servo command bytes for manual arm control', () => {
  assert.deepEqual(protocol.buildServoCommand({
    rotation: 130,
    bAxis: 50,
    cAxis: 75,
    gripper: 15
  }), [0xa5, 0xa5, 0x01, 130, 50, 75, 15, 0]);
});

test('builds teaching movement bytes with signed axis conversion', () => {
  assert.deepEqual(protocol.buildMoveCommand({ x: -1, y: 1, z: 0 }), [
    0xa5, 0xa5, 0x02, 255, 1, 0
  ]);
});

test('builds linear axis command using high and low bytes', () => {
  assert.deepEqual(protocol.buildLinearAxisCommand(1500), [
    0xa5, 0xa5, 0x03, 5, 220
  ]);
});

test('builds gripper command bytes', () => {
  assert.deepEqual(protocol.buildGripperCommand(37), [0xa5, 0xa5, 0x04, 37]);
});

test('preserves source app presets and reset positions', () => {
  assert.deepEqual(protocol.PRESETS.origin, {
    rotation: 90,
    bAxis: 0,
    cAxis: 180,
    gripper: 0,
    linearAxis: 0
  });
  assert.deepEqual(protocol.PRESETS.teachingReset, {
    rotation: 90,
    bAxis: 40,
    cAxis: 130,
    gripper: 0,
    linearAxis: 0
  });
  assert.deepEqual(protocol.PRESETS.action3, {
    rotation: 50,
    bAxis: 50,
    cAxis: 70,
    gripper: 35
  });
});

test('clamps commands to the same control ranges as the iOS app', () => {
  assert.deepEqual(protocol.buildServoCommand({
    rotation: 999,
    bAxis: -1,
    cAxis: 12,
    gripper: 99
  }), [0xa5, 0xa5, 0x01, 180, 0, 55, 37, 0]);
  assert.deepEqual(protocol.buildLinearAxisCommand(-10), [0xa5, 0xa5, 0x03, 0, 0]);
});
