const HEADER = [0xa5, 0xa5];

const COMMAND_TYPES = {
  SERVO: 0x01,
  MOVE: 0x02,
  LINEAR: 0x03,
  GRIPPER: 0x04
};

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

const MOVE_VECTORS = {
  up: { x: 0, y: 1, z: 0 },
  down: { x: 0, y: -1, z: 0 },
  left: { x: -1, y: 0, z: 0 },
  right: { x: 1, y: 0, z: 0 },
  forward: { x: 0, y: 0, z: 1 },
  backward: { x: 0, y: 0, z: -1 },
  stop: { x: 0, y: 0, z: 0 }
};

function clamp(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function clampByName(name, value) {
  const range = RANGES[name];
  if (!range) {
    throw new Error(`未知控制轴: ${name}`);
  }
  return clamp(value, range[0], range[1]);
}

function toInt8Byte(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  const signed = clampByName('moveAxis', number);
  return signed < 0 ? 256 + signed : signed;
}

function fromInt8Byte(byte) {
  const normalized = Number(byte) & 0xff;
  return normalized >= 128 ? normalized - 256 : normalized;
}

function buildServoCommand(values) {
  const source = values || {};
  return HEADER.concat([
    COMMAND_TYPES.SERVO,
    clampByName('rotation', source.rotation),
    clampByName('bAxis', source.bAxis),
    clampByName('cAxis', source.cAxis),
    clampByName('gripper', source.gripper),
    0
  ]);
}

function buildMoveCommand(values) {
  const source = values || {};
  return HEADER.concat([
    COMMAND_TYPES.MOVE,
    toInt8Byte(source.x),
    toInt8Byte(source.y),
    toInt8Byte(source.z)
  ]);
}

function buildLinearAxisCommand(value) {
  const location = clampByName('linearAxis', value);
  return HEADER.concat([
    COMMAND_TYPES.LINEAR,
    Math.floor(location / 256),
    location % 256
  ]);
}

function buildGripperCommand(value) {
  return HEADER.concat([
    COMMAND_TYPES.GRIPPER,
    clampByName('gripper', value)
  ]);
}

function formatHex(bytes) {
  if (!bytes || !bytes.length) return '--';
  const parts = [];
  for (let index = 0; index < bytes.length; index += 1) {
    const value = Number(bytes[index]) & 0xff;
    parts.push(value.toString(16).toUpperCase().padStart(2, '0'));
  }
  return parts.join(' ');
}

function parseCommand(bytes) {
  if (!bytes || bytes.length < 4) return null;
  if (bytes[0] !== HEADER[0] || bytes[1] !== HEADER[1]) return null;
  const type = bytes[2];
  if (type === COMMAND_TYPES.SERVO && bytes.length === 8) {
    return {
      type: 'servo',
      rotation: bytes[3],
      bAxis: bytes[4],
      cAxis: bytes[5],
      gripper: bytes[6],
      reserved: bytes[7]
    };
  }
  if (type === COMMAND_TYPES.MOVE && bytes.length === 6) {
    return {
      type: 'move',
      x: fromInt8Byte(bytes[3]),
      y: fromInt8Byte(bytes[4]),
      z: fromInt8Byte(bytes[5])
    };
  }
  if (type === COMMAND_TYPES.LINEAR && bytes.length === 5) {
    return {
      type: 'linear',
      linearAxis: bytes[3] * 256 + bytes[4]
    };
  }
  if (type === COMMAND_TYPES.GRIPPER && bytes.length === 4) {
    return {
      type: 'gripper',
      gripper: bytes[3]
    };
  }
  return null;
}

/**
 * Pure 2D geometric projection for the console telemetry viewport.
 * Visualizes current servo/linear joint angles without altering hardware bytes.
 */
function estimateArmPose(values) {
  const rotation = clampByName('rotation', values && values.rotation != null ? values.rotation : PRESETS.origin.rotation);
  const bAxis = clampByName('bAxis', values && values.bAxis != null ? values.bAxis : PRESETS.origin.bAxis);
  const cAxis = clampByName('cAxis', values && values.cAxis != null ? values.cAxis : PRESETS.origin.cAxis);
  const gripper = clampByName('gripper', values && values.gripper != null ? values.gripper : PRESETS.origin.gripper);
  const linearAxis = clampByName('linearAxis', values && values.linearAxis != null ? values.linearAxis : PRESETS.origin.linearAxis);

  const l1 = 1.0;
  const l2 = 0.85;
  // bAxis: 0° upright -> 80° pitched forward
  const shoulderRad = ((bAxis * 0.85) * Math.PI) / 180;
  const elbowX = Math.sin(shoulderRad) * l1;
  const elbowY = Math.cos(shoulderRad) * l1;

  // cAxis: 180° folded -> 55° extended outward, keeping tip above rail deck
  const forearmSpreadDeg = (180 - cAxis) * 0.62;
  const forearmRad = ((bAxis * 0.5 + forearmSpreadDeg) * Math.PI) / 180;
  const tipX = elbowX + Math.sin(forearmRad) * l2;
  const tipY = Math.max(0.18, elbowY + Math.cos(forearmRad) * l2);

  return {
    rotation,
    bAxis,
    cAxis,
    gripper,
    linearAxis,
    linearRatio: linearAxis / RANGES.linearAxis[1],
    gripperRatio: gripper / RANGES.gripper[1],
    yawRad: ((rotation - 90) * Math.PI) / 180,
    shoulder: { x: 0, y: 0 },
    elbow: { x: elbowX, y: elbowY },
    tip: { x: tipX, y: tipY }
  };
}

function matchPreset(values) {
  if (!values) return '';
  const keys = ['origin', 'action1', 'action2', 'action3'];
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    const preset = PRESETS[key];
    const sameServos = (
      clampByName('rotation', values.rotation) === preset.rotation &&
      clampByName('bAxis', values.bAxis) === preset.bAxis &&
      clampByName('cAxis', values.cAxis) === preset.cAxis &&
      clampByName('gripper', values.gripper) === preset.gripper
    );
    if (!sameServos) continue;
    if (key === 'origin') {
      if (clampByName('linearAxis', values.linearAxis) === preset.linearAxis) {
        return key;
      }
      continue;
    }
    return key;
  }
  return '';
}

module.exports = {
  HEADER,
  COMMAND_TYPES,
  PRESETS,
  RANGES,
  MOVE_VECTORS,
  clamp,
  clampByName,
  toInt8Byte,
  fromInt8Byte,
  buildServoCommand,
  buildMoveCommand,
  buildLinearAxisCommand,
  buildGripperCommand,
  formatHex,
  parseCommand,
  estimateArmPose,
  matchPreset
};
