const protocol = require('./arm-protocol');
const { createWriteQueue } = require('./write-queue');

const DEVICE_NAME = 'Mini-Arm';
const SERVICE_ID = '4fafc201-1fb5-459e-8fcc-c5c9c331914b';
const CHARACTERISTIC_ID = 'beb5483e-36e1-4688-b7f5-ea07361b26a8';
const SEARCH_SECONDS = 5;
const CONNECT_TIMEOUT_MS = 8000;
const TX_POWER = -59;

const BLE_ERROR_MESSAGES = {
  10000: '蓝牙适配器未初始化',
  10001: '请先开启手机蓝牙',
  10002: '未找到指定蓝牙设备',
  10003: '蓝牙连接失败，请重试',
  10004: '未找到机械臂蓝牙服务',
  10005: '未找到机械臂特征值',
  10006: '当前蓝牙连接已断开',
  10007: '设备特征不支持该写入模式',
  10008: '系统蓝牙异常，请重试',
  10009: '当前系统不支持 BLE 蓝牙',
  10012: '连接超时，请靠近设备重试',
  10013: '设备信息无效'
};

function callWx(method, options) {
  return new Promise((resolve, reject) => {
    if (typeof wx === 'undefined' || typeof wx[method] !== 'function') {
      reject(new Error(`当前环境不支持 wx.${method}`));
      return;
    }
    wx[method](Object.assign({}, options, {
      success: resolve,
      fail: reject
    }));
  });
}

function safeCallWx(method, options) {
  if (typeof wx === 'undefined' || typeof wx[method] !== 'function') return;
  wx[method](Object.assign({
    success() {},
    fail() {}
  }, options));
}

function formatBleError(error, fallback) {
  if (!error) return fallback || '蓝牙操作失败';
  if (error instanceof Error && error.message) return error.message;
  const errCode = Number(error.errCode);
  if (Number.isFinite(errCode) && BLE_ERROR_MESSAGES[errCode]) {
    return BLE_ERROR_MESSAGES[errCode];
  }
  const rawMsg = String(error.errMsg || error.message || '');
  if (/auth deny|authorize|permission/i.test(rawMsg)) {
    return '请授予微信蓝牙权限';
  }
  if (/time\s*out/i.test(rawMsg)) {
    return BLE_ERROR_MESSAGES[10012];
  }
  if (/not available|powered off/i.test(rawMsg)) {
    return BLE_ERROR_MESSAGES[10001];
  }
  return rawMsg || fallback || '蓝牙操作失败';
}

function isPermissionError(error) {
  if (!error) return false;
  if (error.isPermissionError) return true;
  const rawMsg = String(error.errMsg || error.message || '');
  return /auth deny|authorize|permission|蓝牙权限/i.test(rawMsg);
}

function isTimeoutError(error) {
  if (!error) return false;
  if (Number(error.errCode) === 10012) return true;
  const rawMsg = String(error.errMsg || error.message || '');
  return /time\s*out/i.test(rawMsg);
}

function normalizeUuid(uuid) {
  return String(uuid || '').toLowerCase();
}

function getDeviceName(device) {
  if (!device) return '';
  return device.name || device.localName || '';
}

function estimateDistance(rssi, txPower) {
  const numericRssi = Number(rssi);
  if (!Number.isFinite(numericRssi) || numericRssi >= 0) return -1;
  const ratio = numericRssi / (txPower != null ? txPower : TX_POWER);
  if (ratio < 1) return Math.pow(ratio, 10);
  return 0.89976 * Math.pow(ratio, 7.7095) + 0.111;
}

function estimateSignalBars(rssi) {
  const value = Number(rssi);
  if (!Number.isFinite(value) || value >= 0) return 0;
  if (value >= -58) return 4;
  if (value >= -70) return 3;
  if (value >= -82) return 2;
  return 1;
}

function bytesToBuffer(bytes) {
  return new Uint8Array(bytes).buffer;
}

function bufferToBytes(buffer) {
  if (!buffer) return [];
  if (Array.isArray(buffer)) return buffer.slice();
  if (buffer instanceof ArrayBuffer) return Array.from(new Uint8Array(buffer));
  if (ArrayBuffer.isView(buffer)) {
    return Array.from(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength));
  }
  return [];
}

function resolveWriteType(requestedWithResponse, properties) {
  const props = properties || {};
  const canWriteNoResponse = Boolean(props.writeNoResponse || props.writeWithoutResponse);
  const canWrite = props.writeDefault != null ? Boolean(props.writeDefault) : (props.write !== false);

  if (requestedWithResponse === false) {
    if (canWriteNoResponse) return 'writeNoResponse';
    if (canWrite) return 'write';
    return 'writeNoResponse';
  }
  if (canWrite) return 'write';
  if (canWriteNoResponse) return 'writeNoResponse';
  return 'write';
}

class DolphinBleService {
  constructor(options) {
    this.listeners = [];
    this.devices = [];
    this.deviceId = '';
    this.deviceName = '';
    this.connectedRssi = 0;
    this.lastDevice = null;
    this.serviceId = '';
    this.characteristicId = '';
    this.characteristicProperties = {};
    this.status = 'idle';
    this.remainingSeconds = SEARCH_SECONDS;
    this.discovering = false;
    this.connected = false;
    this.ready = false;
    this.countdownTimer = null;
    this.discoveryHandlerReady = false;
    this.stateHandlerReady = false;
    this.valueHandlerReady = false;
    this.lastTxHex = '--';
    this.lastTxAt = 0;
    this.txCount = 0;
    this.lastRxHex = '--';
    this.rxCount = 0;
    this.lastError = '';
    const queueConfig = options && options.queueConfig ? options.queueConfig : undefined;
    this.queue = createWriteQueue({
      write: (bytes, writeOptions) => this.writeRaw(bytes, writeOptions)
    }, queueConfig);
  }

  subscribe(listener) {
    this.listeners.push(listener);
    listener(this.getState());
    return () => {
      this.listeners = this.listeners.filter((item) => item !== listener);
    };
  }

  getState() {
    return {
      devices: this.devices.slice(),
      status: this.status,
      remainingSeconds: this.remainingSeconds,
      discovering: this.discovering,
      connected: this.connected,
      deviceId: this.deviceId,
      deviceName: this.deviceName,
      connectedRssi: this.connectedRssi,
      canReconnect: Boolean(this.lastDevice && !this.connected),
      lastTxHex: this.lastTxHex,
      lastTxAt: this.lastTxAt,
      txCount: this.txCount,
      lastRxHex: this.lastRxHex,
      rxCount: this.rxCount,
      lastError: this.lastError
    };
  }

  emit() {
    const state = this.getState();
    this.listeners.slice().forEach((listener) => listener(state));
  }

  setStatus(status) {
    this.status = status;
    this.emit();
  }

  async ensureAdapter() {
    if (this.ready) return;
    try {
      await callWx('openBluetoothAdapter');
      this.ready = true;
      this.lastError = '';
      this.bindStateHandlers();
    } catch (error) {
      this.ready = false;
      const message = formatBleError(error, '蓝牙不可用');
      this.lastError = message;
      this.status = 'failed';
      this.emit();
      const wrapped = new Error(message);
      if (isPermissionError(error)) wrapped.isPermissionError = true;
      throw wrapped;
    }
  }

  bindStateHandlers() {
    if (this.stateHandlerReady) return;
    this.stateHandlerReady = true;
    if (typeof wx.onBluetoothAdapterStateChange === 'function') {
      wx.onBluetoothAdapterStateChange((state) => {
        if (!state || state.available) return;
        this.ready = false;
        this.handleUnexpectedDisconnect('手机蓝牙已关闭', 'failed');
      });
    }
    if (typeof wx.onBLEConnectionStateChange === 'function') {
      wx.onBLEConnectionStateChange((state) => {
        if (state && state.deviceId === this.deviceId && !state.connected && this.connected) {
          this.handleUnexpectedDisconnect('机械臂蓝牙连接已断开', 'disconnected');
        }
      });
    }
  }

  bindValueChangeHandler() {
    if (this.valueHandlerReady) return;
    this.valueHandlerReady = true;
    if (typeof wx.onBLECharacteristicValueChange === 'function') {
      wx.onBLECharacteristicValueChange((result) => {
        if (!result || result.deviceId !== this.deviceId) return;
        if (normalizeUuid(result.characteristicId) !== CHARACTERISTIC_ID) return;
        const bytes = bufferToBytes(result.value);
        this.lastRxHex = protocol.formatHex(bytes);
        this.rxCount += 1;
        this.emit();
      });
    }
  }

  handleUnexpectedDisconnect(message, nextStatus) {
    clearInterval(this.countdownTimer);
    this.countdownTimer = null;
    this.discovering = false;
    this.connected = false;
    this.serviceId = '';
    this.characteristicId = '';
    this.characteristicProperties = {};
    this.lastError = message;
    this.queue.clearPending(message);
    this.status = nextStatus || 'disconnected';
    this.emit();
  }

  bindDiscoveryHandler() {
    if (this.discoveryHandlerReady) return;
    this.discoveryHandlerReady = true;
    wx.onBluetoothDeviceFound((result) => {
      const found = (result && result.devices) || [];
      let changed = false;
      found.forEach((device) => {
        if (this.upsertDevice(device)) changed = true;
      });
      if (changed) this.emit();
    });
  }

  upsertDevice(device) {
    const name = getDeviceName(device);
    if (!name || !device.deviceId) return false;
    const rssi = Number(device.RSSI || 0);
    const distance = estimateDistance(rssi);
    const normalized = Object.assign({}, device, {
      RSSI: rssi,
      displayName: name,
      distance,
      distanceText: distance < 0 ? '--' : `${distance.toFixed(2)} m`,
      rssiText: !Number.isFinite(rssi) || rssi >= 0 ? '--' : `${rssi} dBm`,
      signalBars: estimateSignalBars(rssi),
      isTarget: name === DEVICE_NAME
    });
    const index = this.devices.findIndex((item) => item.deviceId === normalized.deviceId);
    if (index >= 0) {
      this.devices[index] = Object.assign({}, this.devices[index], normalized);
    } else {
      this.devices.push(normalized);
    }
    this.devices.sort((left, right) => {
      if (left.isTarget !== right.isTarget) return left.isTarget ? -1 : 1;
      const leftDist = left.distance < 0 ? Number.POSITIVE_INFINITY : left.distance;
      const rightDist = right.distance < 0 ? Number.POSITIVE_INFINITY : right.distance;
      if (leftDist !== rightDist) return leftDist - rightDist;
      return String(left.deviceId).localeCompare(String(right.deviceId));
    });
    return true;
  }

  async startSearch() {
    await this.ensureAdapter();
    this.bindDiscoveryHandler();
    if (this.discovering) return;
    this.devices = [];
    this.remainingSeconds = SEARCH_SECONDS;
    this.discovering = true;
    this.lastError = '';
    this.setStatus('searching');
    try {
      await callWx('startBluetoothDevicesDiscovery', {
        allowDuplicatesKey: false
      });
      this.startCountdown();
    } catch (error) {
      this.discovering = false;
      const message = formatBleError(error, '无法启动蓝牙扫描');
      this.lastError = message;
      this.status = 'failed';
      this.emit();
      const wrapped = new Error(message);
      if (isPermissionError(error)) wrapped.isPermissionError = true;
      throw wrapped;
    }
  }

  startCountdown() {
    clearInterval(this.countdownTimer);
    this.countdownTimer = setInterval(() => {
      this.remainingSeconds -= 1;
      if (this.remainingSeconds <= 0) {
        this.remainingSeconds = 0;
        this.stopSearch();
      } else {
        this.emit();
      }
    }, 1000);
  }

  stopSearch() {
    clearInterval(this.countdownTimer);
    this.countdownTimer = null;
    if (this.discovering) {
      safeCallWx('stopBluetoothDevicesDiscovery', {});
    }
    this.discovering = false;
    if (!this.connected && this.status === 'searching') {
      this.status = 'idle';
    }
    this.emit();
  }

  async connect(device) {
    const name = getDeviceName(device);
    if (name !== DEVICE_NAME) {
      throw new Error(`请选择设备名称为 ${DEVICE_NAME} 的设备`);
    }
    await this.ensureAdapter();
    this.stopSearch();
    this.queue.clearPending('重新连接机械臂');
    this.deviceId = device.deviceId;
    this.deviceName = name;
    this.connectedRssi = Number(device.RSSI || 0);
    this.lastDevice = {
      deviceId: device.deviceId,
      name,
      RSSI: this.connectedRssi
    };
    this.serviceId = '';
    this.characteristicId = '';
    this.characteristicProperties = {};
    this.connected = false;
    this.lastError = '';
    this.setStatus('connecting');
    try {
      await callWx('createBLEConnection', {
        deviceId: this.deviceId,
        timeout: CONNECT_TIMEOUT_MS
      });
      await this.resolveCharacteristic();
      this.connected = true;
      this.setStatus('connected');
    } catch (error) {
      const timedOut = isTimeoutError(error);
      const message = formatBleError(error, timedOut ? '连接超时' : '连接失败');
      this.connected = false;
      this.serviceId = '';
      this.characteristicId = '';
      this.characteristicProperties = {};
      this.lastError = message;
      this.status = timedOut ? 'timedOut' : 'failed';
      this.emit();
      safeCallWx('closeBLEConnection', { deviceId: this.deviceId });
      throw new Error(message);
    }
  }

  async reconnect() {
    if (!this.lastDevice) {
      throw new Error('没有可重连的历史设备');
    }
    return this.connect(this.lastDevice);
  }

  async disconnect() {
    this.stopSearch();
    this.queue.clearPending('已主动断开连接');
    const targetId = this.deviceId;
    this.connected = false;
    this.serviceId = '';
    this.characteristicId = '';
    this.characteristicProperties = {};
    this.status = 'disconnected';
    this.emit();
    if (targetId) {
      safeCallWx('closeBLEConnection', { deviceId: targetId });
    }
  }

  async resolveCharacteristic() {
    const serviceResult = await callWx('getBLEDeviceServices', {
      deviceId: this.deviceId
    });
    const service = (serviceResult.services || []).find((item) => {
      return normalizeUuid(item.uuid) === SERVICE_ID;
    });
    if (!service) {
      throw new Error('未找到机械臂蓝牙服务');
    }
    this.serviceId = service.uuid;

    const characteristicResult = await callWx('getBLEDeviceCharacteristics', {
      deviceId: this.deviceId,
      serviceId: this.serviceId
    });
    const characteristic = (characteristicResult.characteristics || []).find((item) => {
      return normalizeUuid(item.uuid) === CHARACTERISTIC_ID;
    });
    if (!characteristic) {
      throw new Error('未找到机械臂写入特征');
    }
    this.characteristicId = characteristic.uuid;
    this.characteristicProperties = Object.assign({}, characteristic.properties);

    if (this.characteristicProperties.notify || this.characteristicProperties.indicate) {
      this.bindValueChangeHandler();
      try {
        await callWx('notifyBLECharacteristicValueChange', {
          deviceId: this.deviceId,
          serviceId: this.serviceId,
          characteristicId: this.characteristicId,
          state: true
        });
      } catch (_notifyError) {
        // Notify enable failure should not block outbound arm control commands.
      }
    }

    if (this.characteristicProperties.read && typeof wx.readBLECharacteristicValue === 'function') {
      safeCallWx('readBLECharacteristicValue', {
        deviceId: this.deviceId,
        serviceId: this.serviceId,
        characteristicId: this.characteristicId
      });
    }
  }

  async writeRaw(bytes, options) {
    if (!this.connected || !this.deviceId || !this.characteristicId) {
      throw new Error('请先连接机械臂');
    }
    const writeType = resolveWriteType(
      options && options.withResponse,
      this.characteristicProperties
    );
    try {
      await callWx('writeBLECharacteristicValue', {
        deviceId: this.deviceId,
        serviceId: this.serviceId,
        characteristicId: this.characteristicId,
        value: bytesToBuffer(bytes),
        writeType
      });
      this.lastTxHex = protocol.formatHex(bytes);
      this.lastTxAt = Date.now();
      this.txCount += 1;
      this.lastError = '';
      this.emit();
    } catch (error) {
      const message = formatBleError(error, '指令发送失败');
      if (Number(error && error.errCode) === 10006) {
        this.handleUnexpectedDisconnect(message, 'disconnected');
      } else {
        this.lastError = message;
        this.emit();
      }
      throw new Error(message);
    }
  }

  sendServo(values, options) {
    return this.queue.write(
      protocol.buildServoCommand(values),
      Object.assign({ withResponse: true, coalesceKey: 'servo' }, options)
    );
  }

  sendMove(values, options) {
    const vector = values || protocol.MOVE_VECTORS.stop;
    const isStop = (
      protocol.toInt8Byte(vector.x) === 0 &&
      protocol.toInt8Byte(vector.y) === 0 &&
      protocol.toInt8Byte(vector.z) === 0
    );
    return this.queue.writeContinuous(
      protocol.buildMoveCommand(vector),
      Object.assign({
        withResponse: true,
        coalesceKey: 'continuous-move',
        urgent: isStop,
        dropCoalesced: isStop
      }, options)
    );
  }

  sendLinearAxis(value, options) {
    return this.queue.write(
      protocol.buildLinearAxisCommand(value),
      Object.assign({ withResponse: false, coalesceKey: 'linear' }, options)
    );
  }

  sendGripper(value, options) {
    return this.queue.write(
      protocol.buildGripperCommand(value),
      Object.assign({ withResponse: false, coalesceKey: 'gripper' }, options)
    );
  }

  async sendBackToOrigin() {
    this.queue.resetContinuous();
    const servoPromise = this.queue.write(
      protocol.buildServoCommand(protocol.PRESETS.origin),
      { withResponse: true, urgent: true, dropCoalesced: true }
    );
    const linearPromise = this.queue.write(
      protocol.buildLinearAxisCommand(protocol.PRESETS.origin.linearAxis),
      { withResponse: false, urgent: true }
    );
    await Promise.all([servoPromise, linearPromise]);
  }

  sendTeachReset() {
    this.queue.resetContinuous();
    return this.queue.write(
      protocol.buildServoCommand(protocol.PRESETS.teachingReset),
      { withResponse: true, urgent: true, dropCoalesced: true }
    );
  }

  sendEmergencyStop() {
    this.queue.clearPending('已触发急停');
    return this.queue.writeContinuous(
      protocol.buildMoveCommand(protocol.MOVE_VECTORS.stop),
      { withResponse: true, urgent: true, dropCoalesced: true, force: true }
    );
  }

  resetContinuousMove() {
    this.queue.resetContinuous();
  }
}

module.exports = {
  service: new DolphinBleService(),
  DolphinBleService,
  DEVICE_NAME,
  SERVICE_ID,
  CHARACTERISTIC_ID,
  SEARCH_SECONDS,
  CONNECT_TIMEOUT_MS,
  TX_POWER,
  estimateDistance,
  estimateSignalBars,
  resolveWriteType,
  formatBleError,
  isPermissionError
};
