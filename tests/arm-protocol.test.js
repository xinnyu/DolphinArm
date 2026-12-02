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
  assert.deepEqual(protocol.buildLinearAxisCommand(256), [
    0xa5, 0xa5, 0x03, 1, 0
  ]);
  assert.deepEqual(protocol.buildLinearAxisCommand(255), [
    0xa5, 0xa5, 0x03, 0, 255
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
  assert.deepEqual(protocol.PRESETS.action1, {
    rotation: 130,
    bAxis: 50,
    cAxis: 75,
    gripper: 0
  });
  assert.deepEqual(protocol.PRESETS.action2, {
    rotation: 100,
    bAxis: 60,
    cAxis: 65,
    gripper: 15
  });
  assert.deepEqual(protocol.PRESETS.action3, {
    rotation: 50,
    bAxis: 50,
    cAxis: 70,
    gripper: 35
  });
});

test('clamps out-of-range and non-finite inputs safely', () => {
  assert.deepEqual(protocol.buildServoCommand({
    rotation: 999,
    bAxis: -1,
    cAxis: 12,
    gripper: 99
  }), [0xa5, 0xa5, 0x01, 180, 0, 55, 37, 0]);
  assert.deepEqual(protocol.buildServoCommand({
    rotation: Number.NaN,
    bAxis: Number.POSITIVE_INFINITY,
    cAxis: undefined,
    gripper: null
  }), [0xa5, 0xa5, 0x01, 0, 0, 55, 0, 0]);
  assert.deepEqual(protocol.buildLinearAxisCommand(-10), [0xa5, 0xa5, 0x03, 0, 0]);
  assert.deepEqual(protocol.buildLinearAxisCommand(9999), [0xa5, 0xa5, 0x03, 5, 220]);
  assert.deepEqual(protocol.buildMoveCommand({ x: -8, y: 9, z: Number.NaN }), [0xa5, 0xa5, 0x02, 255, 1, 0]);
});

test('round-trips every command type through parseCommand and formatHex', () => {
  const servo = protocol.buildServoCommand(protocol.PRESETS.action2);
  assert.deepEqual(protocol.parseCommand(servo), {
    type: 'servo',
    rotation: 100,
    bAxis: 60,
    cAxis: 65,
    gripper: 15,
    reserved: 0
  });
  assert.equal(protocol.formatHex(servo), 'A5 A5 01 64 3C 41 0F 00');

  const move = protocol.buildMoveCommand({ x: -1, y: 0, z: 1 });
  assert.deepEqual(protocol.parseCommand(move), {
    type: 'move',
    x: -1,
    y: 0,
    z: 1
  });

  const linear = protocol.buildLinearAxisCommand(1234);
  assert.deepEqual(protocol.parseCommand(linear), {
    type: 'linear',
    linearAxis: 1234
  });

  const gripper = protocol.buildGripperCommand(22);
  assert.deepEqual(protocol.parseCommand(gripper), {
    type: 'gripper',
    gripper: 22
  });

  assert.equal(protocol.parseCommand([0x00, 0x01, 0x02, 0x03]), null);
  assert.equal(protocol.formatHex([]), '--');
});

test('matches presets accurately and computes finite 2D arm pose projection', () => {
  assert.equal(protocol.matchPreset(protocol.PRESETS.origin), 'origin');
  assert.equal(protocol.matchPreset(Object.assign({}, protocol.PRESETS.origin, { linearAxis: 50 })), '');
  assert.equal(protocol.matchPreset(Object.assign({}, protocol.PRESETS.action1, { linearAxis: 500 })), 'action1');

  const pose = protocol.estimateArmPose(protocol.PRESETS.action3);
  assert.equal(Number.isFinite(pose.elbow.x), true);
  assert.equal(Number.isFinite(pose.elbow.y), true);
  assert.equal(Number.isFinite(pose.tip.x), true);
  assert.equal(Number.isFinite(pose.tip.y), true);
  assert.ok(pose.gripperRatio > 0.9 && pose.gripperRatio <= 1);
});
