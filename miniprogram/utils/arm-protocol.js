const HEADER = [0xa5, 0xa5];

const RANGES = {
  rotation: [0, 180],
  bAxis: [0, 80],
  cAxis: [55, 180],
  gripper: [0, 37],
  linearAxis: [0, 1500],
  moveAxis: [-1, 1]
};

const PRESETS = {
  origin: {
    rotation: 90,
    bAxis: 0,
    cAxis: 180,
    gripper: 0,
    linearAxis: 0
  },
  teachingReset: {
    rotation: 90,
    bAxis: 40,
    cAxis: 130,
    gripper: 0,
    linearAxis: 0
  },
  action1: {
    rotation: 130,
    bAxis: 50,
    cAxis: 75,
    gripper: 0
  },
  action2: {
    rotation: 100,
    bAxis: 60,
    cAxis: 65,
    gripper: 15
  },
  action3: {
    rotation: 50,
    bAxis: 50,
    cAxis: 70,
    gripper: 35
  }
};

function clamp(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function clampByName(name, value) {
  const range = RANGES[name];
  return clamp(value, range[0], range[1]);
}

function toInt8Byte(value) {
  const signed = clampByName('moveAxis', value);
  return signed < 0 ? 256 + signed : signed;
}

function buildServoCommand(values) {
  return HEADER.concat([
    0x01,
    clampByName('rotation', values.rotation),
    clampByName('bAxis', values.bAxis),
    clampByName('cAxis', values.cAxis),
    clampByName('gripper', values.gripper),
    0
  ]);
}

function buildMoveCommand(values) {
  return HEADER.concat([
    0x02,
    toInt8Byte(values.x),
    toInt8Byte(values.y),
    toInt8Byte(values.z)
  ]);
}

function buildLinearAxisCommand(value) {
  const location = clampByName('linearAxis', value);
  return HEADER.concat([0x03, Math.floor(location / 256), location % 256]);
}

function buildGripperCommand(value) {
  return HEADER.concat([0x04, clampByName('gripper', value)]);
}

module.exports = {
  HEADER,
  PRESETS,
  RANGES,
  clamp,
  clampByName,
  buildServoCommand,
  buildMoveCommand,
  buildLinearAxisCommand,
  buildGripperCommand
};
