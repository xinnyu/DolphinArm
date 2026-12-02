const protocol = require('./arm-protocol');
const { createWriteQueue } = require('./write-queue');

const DEVICE_NAME = 'Mini-Arm';
const SERVICE_ID = '4fafc201-1fb5-459e-8fcc-c5c9c331914b';
const CHARACTERISTIC_ID = 'beb5483e-36e1-4688-b7f5-ea07361b26a8';
const SEARCH_SECONDS = 5;

function callWx(method, options) {
  return new Promise((resolve, reject) => {
    wx[method](Object.assign({}, options, {
      success: resolve,
      fail: reject
    }));
  });
}

function normalizeUuid(uuid) {
  return String(uuid || '').toLowerCase();
}

function getDeviceName(device) {
  return device.name || device.localName || '';
}

function estimateDistance(rssi, txPower) {
  if (!rssi) return -1;
  const ratio = rssi / (txPower || -59);
  if (ratio < 1) return Math.pow(ratio, 10);
  return 0.89976 * Math.pow(ratio, 7.7095) + 0.111;
}

function bytesToBuffer(bytes) {
  return new Uint8Array(bytes).buffer;
}

class DolphinBleService {
  constructor() {
    this.listeners = [];
    this.devices = [];
    this.deviceId = '';
    this.serviceId = '';
    this.characteristicId = '';
    this.status = 'idle';
    this.remainingSeconds = SEARCH_SECONDS;
    this.discovering = false;
    this.connected = false;
    this.ready = false;
    this.countdownTimer = null;
    this.discoveryHandlerReady = false;
    this.stateHandlerReady = false;
    this.queue = createWriteQueue({
      write: (bytes, options) => this.writeRaw(bytes, options)
    });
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
      devices: this.devices,
      status: this.status,
      remainingSeconds: this.remainingSeconds,
      discovering: this.discovering,
      connected: this.connected,
      deviceId: this.deviceId
    };
  }

  emit() {
    const state = this.getState();
    this.listeners.forEach((listener) => listener(state));
  }

  setStatus(status) {
    this.status = status;
    this.emit();
  }

  async ensureAdapter() {
    if (this.ready) return;
    await callWx('openBluetoothAdapter');
    this.ready = true;
    this.bindStateHandlers();
  }

  bindStateHandlers() {
    if (this.stateHandlerReady) return;
    this.stateHandlerReady = true;
    wx.onBluetoothAdapterStateChange((state) => {
      if (!state.available) {
        this.ready = false;
        this.connected = false;
        this.discovering = false;
        this.status = 'failed';
        this.emit();
      }
    });
    wx.onBLEConnectionStateChange((state) => {
      if (state.deviceId === this.deviceId && !state.connected) {
        this.connected = false;
        this.status = 'failed';
        this.emit();
      }
    });
  }

  bindDiscoveryHandler() {
    if (this.discoveryHandlerReady) return;
    this.discoveryHandlerReady = true;
    wx.onBluetoothDeviceFound((result) => {
      const found = result.devices || [];
      found.forEach((device) => this.upsertDevice(device));
      this.emit();
    });
  }

  upsertDevice(device) {
    const name = getDeviceName(device);
    if (!name) return;
    const distance = estimateDistance(Number(device.RSSI || 0));
    const normalized = Object.assign({}, device, {
      displayName: name,
      distance,
      distanceText: distance < 0 ? '--' : `${distance.toFixed(2)} m`,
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
      return left.distance - right.distance;
    });
  }

  async startSearch() {
    await this.ensureAdapter();
    this.bindDiscoveryHandler();
    if (this.discovering) return;
    this.devices = [];
    this.remainingSeconds = SEARCH_SECONDS;
    this.discovering = true;
    this.setStatus('searching');
    await callWx('startBluetoothDevicesDiscovery', {
      allowDuplicatesKey: false
    });
    this.startCountdown();
  }

  startCountdown() {
    clearInterval(this.countdownTimer);
    this.countdownTimer = setInterval(() => {
      this.remainingSeconds -= 1;
      if (this.remainingSeconds <= 0) {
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
      wx.stopBluetoothDevicesDiscovery({});
    }
    this.discovering = false;
    if (!this.connected) this.status = 'idle';
    this.emit();
  }

  async connect(device) {
    if (getDeviceName(device) !== DEVICE_NAME) {
      throw new Error(`请选择设备名称为 ${DEVICE_NAME} 的设备`);
    }
    await this.ensureAdapter();
    this.stopSearch();
    this.deviceId = device.deviceId;
    this.serviceId = '';
    this.characteristicId = '';
    this.connected = false;
    this.setStatus('connecting');
    try {
      await callWx('createBLEConnection', {
        deviceId: this.deviceId,
        timeout: 8000
      });
      await this.resolveCharacteristic();
      this.connected = true;
      this.setStatus('connected');
    } catch (error) {
      this.connected = false;
      this.status = 'failed';
      this.emit();
      wx.closeBLEConnection({ deviceId: this.deviceId });
      throw error;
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
    if (characteristic.properties && characteristic.properties.notify) {
      wx.notifyBLECharacteristicValueChange({
        deviceId: this.deviceId,
        serviceId: this.serviceId,
        characteristicId: this.characteristicId,
        state: true
      });
    }
  }

  async writeRaw(bytes, options) {
    if (!this.connected || !this.deviceId || !this.characteristicId) {
      throw new Error('请先连接机械臂');
    }
    await callWx('writeBLECharacteristicValue', {
      deviceId: this.deviceId,
      serviceId: this.serviceId,
      characteristicId: this.characteristicId,
      value: bytesToBuffer(bytes),
      writeType: options && options.withResponse === false ? 'writeNoResponse' : 'write'
    });
  }

  sendServo(values) {
    return this.queue.write(protocol.buildServoCommand(values), { withResponse: true });
  }

  sendMove(values) {
    return this.queue.writeContinuous(protocol.buildMoveCommand(values), { withResponse: true });
  }

  sendLinearAxis(value) {
    return this.queue.write(protocol.buildLinearAxisCommand(value), { withResponse: false });
  }

  sendGripper(value) {
    return this.queue.write(protocol.buildGripperCommand(value), { withResponse: false });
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
  estimateDistance
};
