const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const test = require('node:test');
const assert = require('node:assert/strict');

const protocol = require('../miniprogram/utils/arm-protocol');
const ble = require('../miniprogram/utils/ble-service');

const rootDir = path.resolve(__dirname, '..');
const iosDir = path.join(rootDir, 'DolphinArm');

function readIos(relPath) {
  return fs.readFileSync(path.join(iosDir, relPath), 'utf8');
}

test('matches BLE UUIDs, device name, and scan timeout declared in BTSearchManager.swift', () => {
  const btSource = readIos('Bluetooth/BTSearchManager.swift');
  assert.match(btSource, new RegExp(`serviceUUID = CBUUID\\(string: "${ble.SERVICE_ID}"\\)`));
  assert.match(btSource, new RegExp(`characteristicUUID = CBUUID\\(string: "${ble.CHARACTERISTIC_ID}"\\)`));
  assert.match(btSource, new RegExp(`deviceName = "${ble.DEVICE_NAME}"`));
  assert.match(btSource, new RegExp(`searchSeconds = ${ble.SEARCH_SECONDS}\\b`));
});

test('matches axis ranges, presets, and command framing declared in MechanicalArmView.swift', () => {
  const armSource = readIos('MechanicalArmView.swift');

  assert.match(armSource, /title:\s*"旋转".*range:\s*0\.\.\.180/);
  assert.match(armSource, /title:\s*"B轴".*range:\s*0\.\.\.80/);
  assert.match(armSource, /title:\s*"C轴".*range:\s*55\.\.\.180/);
  assert.match(armSource, /title:\s*"夹爪".*range:\s*0\.\.\.37/);
  assert.match(armSource, /title:\s*"直线轴".*range:\s*0\.\.\.1500/);

  assert.deepEqual(protocol.RANGES.rotation, [0, 180]);
  assert.deepEqual(protocol.RANGES.bAxis, [0, 80]);
  assert.deepEqual(protocol.RANGES.cAxis, [55, 180]);
  assert.deepEqual(protocol.RANGES.gripper, [0, 37]);
  assert.deepEqual(protocol.RANGES.linearAxis, [0, 1500]);

  // Verify backToOrigin triggers both servo and linear axis commands in iOS
  assert.match(armSource, /func backToOrigin\(\)[\s\S]*?rotationValue = 90[\s\S]*?bAxisValue = 0[\s\S]*?cAxisValue = 180[\s\S]*?gripperValue = 0[\s\S]*?linearAxisValue = 0[\s\S]*?sendMoveCmd\(\)[\s\S]*?sendLineModuleCmd\(\)/);

  // Verify action1 / action2 / action3 exact values
  assert.match(armSource, /func action1\(\)[\s\S]*?rotationValue = 130[\s\S]*?bAxisValue = 50[\s\S]*?cAxisValue = 75[\s\S]*?gripperValue = 0/);
  assert.match(armSource, /func action2\(\)[\s\S]*?rotationValue = 100[\s\S]*?bAxisValue = 60[\s\S]*?cAxisValue = 65[\s\S]*?gripperValue = 15/);
  assert.match(armSource, /func action3\(\)[\s\S]*?rotationValue = 50[\s\S]*?bAxisValue = 50[\s\S]*?cAxisValue = 70[\s\S]*?gripperValue = 35/);

  // Verify write types in iOS: servo uses sendDatas (withResponse), linear uses sendDatasWithoutResponse
  assert.match(armSource, /func sendMoveCmd\(\)[\s\S]*?\[0xA5, 0xA5, 0x01\][\s\S]*?sendDatas\(\[data\]\)/);
  assert.match(armSource, /func sendLineModuleCmd\(\)[\s\S]*?\[0xA5, 0xA5, 0x03, UInt8\(hlocation\), UInt8\(llocation\)\][\s\S]*?sendDatasWithoutResponse\(\[data\]\)/);
});

test('matches teaching mode reset (commit 133c185), directions, and gripper framing in ArmFreeControlView.swift', () => {
  const teachSource = readIos('ArmFreeControlView.swift');

  // Auto-reset on appear passing isAuto = true (commit 133c185 fix)
  assert.match(teachSource, /func sendResetCmd\(_ isAuto: Bool = false\)[\s\S]*?\[0xA5, 0xA5, 0x01, 90, 40, 130, 0, 0\]/);
  assert.match(teachSource, /\.onAppear\(perform:\s*\{\s*viewModel\.sendResetCmd\(true\)\s*\}\)/);

  // Move vector mapping and 0x02 framing
  assert.match(teachSource, /case \.up:\s*moveY = 1/);
  assert.match(teachSource, /case \.down:\s*moveY = -1/);
  assert.match(teachSource, /case \.left:\s*moveX = -1/);
  assert.match(teachSource, /case \.right:\s*moveX = 1/);
  assert.match(teachSource, /case \.forward:\s*moveZ = 1/);
  assert.match(teachSource, /case \.backward:\s*moveZ = -1/);
  assert.match(teachSource, /\[0xA5, 0xA5, 0x02\][\s\S]*?UInt8\(bitPattern: moveX\)[\s\S]*?UInt8\(bitPattern: moveY\)[\s\S]*?UInt8\(bitPattern: moveZ\)/);

  // Gripper 0x04 uses sendDatasWithoutResponse
  assert.match(teachSource, /func sendGripperCmd\(\)[\s\S]*?\[0xA5, 0xA5, 0x04\][\s\S]*?sendDatasWithoutResponse\(\[data\]\)/);

  // Cross-check JS constants
  assert.deepEqual(protocol.buildServoCommand(protocol.PRESETS.teachingReset), [0xa5, 0xa5, 0x01, 90, 40, 130, 0, 0]);
  assert.deepEqual(protocol.buildMoveCommand(protocol.MOVE_VECTORS.up), [0xa5, 0xa5, 0x02, 0, 1, 0]);
  assert.deepEqual(protocol.buildMoveCommand(protocol.MOVE_VECTORS.down), [0xa5, 0xa5, 0x02, 0, 255, 0]);
  assert.deepEqual(protocol.buildMoveCommand(protocol.MOVE_VECTORS.left), [0xa5, 0xa5, 0x02, 255, 0, 0]);
  assert.deepEqual(protocol.buildMoveCommand(protocol.MOVE_VECTORS.right), [0xa5, 0xa5, 0x02, 1, 0, 0]);
  assert.deepEqual(protocol.buildMoveCommand(protocol.MOVE_VECTORS.forward), [0xa5, 0xa5, 0x02, 0, 0, 1]);
  assert.deepEqual(protocol.buildMoveCommand(protocol.MOVE_VECTORS.backward), [0xa5, 0xa5, 0x02, 0, 0, 255]);
  assert.deepEqual(protocol.buildMoveCommand(protocol.MOVE_VECTORS.stop), [0xa5, 0xa5, 0x02, 0, 0, 0]);
});

test('byte-for-byte and float-precision parity against live Swift oracle output', () => {
  const oraclePath = path.join(rootDir, 'scripts', 'ios-golden-oracle.swift');
  const stdout = execFileSync('swift', [oraclePath], { encoding: 'utf8' });
  const golden = JSON.parse(stdout);

  for (const item of golden.servo) {
    assert.deepEqual(
      protocol.buildServoCommand(item.input),
      item.bytes,
      `servo mismatch for ${item.name}`
    );
  }

  for (const item of golden.move) {
    assert.deepEqual(
      protocol.buildMoveCommand(item.input),
      item.bytes,
      `move mismatch for ${item.name}`
    );
  }

  for (const item of golden.linear) {
    assert.deepEqual(
      protocol.buildLinearAxisCommand(item.value),
      item.bytes,
      `linear mismatch for ${item.value}`
    );
  }

  for (const item of golden.gripper) {
    assert.deepEqual(
      protocol.buildGripperCommand(item.value),
      item.bytes,
      `gripper mismatch for ${item.value}`
    );
  }

  for (const item of golden.distance) {
    const actual = ble.estimateDistance(item.rssi);
    assert.ok(
      Math.abs(actual - item.distance) < 1e-12,
      `distance mismatch for RSSI=${item.rssi}: expected ${item.distance}, got ${actual}`
    );
  }
});
