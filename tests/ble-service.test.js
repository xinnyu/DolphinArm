const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DolphinBleService,
  DEVICE_NAME,
  SERVICE_ID,
  CHARACTERISTIC_ID,
  resolveWriteType,
  formatBleError
} = require('../miniprogram/utils/ble-service');

function createWxMock(overrides = {}) {
  const calls = [];
  const handlers = {};
  const wx = {
    calls,
    handlers,
    openBluetoothAdapter(options) {
      calls.push(['openBluetoothAdapter']);
      options.success({});
    },
    onBluetoothDeviceFound(handler) {
      handlers.deviceFound = handler;
    },
    onBluetoothAdapterStateChange(handler) {
      handlers.adapterState = handler;
    },
    onBLEConnectionStateChange(handler) {
      handlers.connectionState = handler;
    },
    onBLECharacteristicValueChange(handler) {
      handlers.valueChange = handler;
    },
    startBluetoothDevicesDiscovery(options) {
      calls.push(['startBluetoothDevicesDiscovery', options.allowDuplicatesKey]);
      options.success({});
    },
    stopBluetoothDevicesDiscovery(options) {
      calls.push(['stopBluetoothDevicesDiscovery']);
      if (options && options.success) options.success({});
    },
    createBLEConnection(options) {
      calls.push(['createBLEConnection', options.deviceId, options.timeout]);
      options.success({});
    },
    closeBLEConnection(options) {
      calls.push(['closeBLEConnection', options.deviceId]);
      if (options && options.success) options.success({});
    },
    getBLEDeviceServices(options) {
      calls.push(['getBLEDeviceServices', options.deviceId]);
      options.success({
        services: [{ uuid: SERVICE_ID.toUpperCase() }]
      });
    },
    getBLEDeviceCharacteristics(options) {
      calls.push(['getBLEDeviceCharacteristics', options.deviceId, options.serviceId]);
      options.success({
        characteristics: [{
          uuid: CHARACTERISTIC_ID.toUpperCase(),
          properties: {
            read: true,
            write: true,
            writeWithoutResponse: true,
            notify: true
          }
        }]
      });
    },
    readBLECharacteristicValue(options) {
      calls.push(['readBLECharacteristicValue', options.deviceId, options.characteristicId]);
      if (options && options.success) options.success({});
    },
    notifyBLECharacteristicValueChange(options) {
      calls.push([
        'notifyBLECharacteristicValueChange',
        options.deviceId,
        options.serviceId,
        options.characteristicId,
        options.state
      ]);
      if (options.success) options.success({});
    },
    writeBLECharacteristicValue(options) {
      calls.push([
        'writeBLECharacteristicValue',
        options.deviceId,
        options.serviceId,
        options.characteristicId,
        options.writeType,
        Array.from(new Uint8Array(options.value))
      ]);
      options.success({});
    }
  };

  return Object.assign(wx, overrides);
}

test('search sorts Mini-Arm first, nearest devices next, and unknown-distance (RSSI=0) devices last', async () => {
  global.wx = createWxMock();
  const service = new DolphinBleService({ queueConfig: { noResponseDelayMs: 0 } });

  await service.startSearch();
  global.wx.handlers.deviceFound({
    devices: [
      { deviceId: 'unknown', name: 'Zero RSSI', RSSI: 0 },
      { deviceId: 'far', name: 'Far Device', RSSI: -85 },
      { deviceId: 'near', name: 'Near Device', RSSI: -45 },
      { deviceId: 'arm', name: DEVICE_NAME, RSSI: -80 }
    ]
  });
  service.stopSearch();

  assert.deepEqual(service.devices.map((item) => item.deviceId), [
    'arm',
    'near',
    'far',
    'unknown'
  ]);
  assert.equal(service.devices[0].isTarget, true);
  assert.equal(service.devices[3].distanceText, '--');
});

test('connect resolves service/characteristic case-insensitively, enables notify, reads value, and captures RX', async () => {
  global.wx = createWxMock();
  const service = new DolphinBleService({ queueConfig: { noResponseDelayMs: 0 } });

  await service.connect({ deviceId: 'arm', name: DEVICE_NAME, RSSI: -52 });

  assert.equal(service.connected, true);
  assert.equal(service.status, 'connected');
  assert.equal(service.serviceId, SERVICE_ID.toUpperCase());
  assert.equal(service.characteristicId, CHARACTERISTIC_ID.toUpperCase());
  assert.equal(global.wx.calls.some((call) => call[0] === 'notifyBLECharacteristicValueChange'), true);
  assert.equal(global.wx.calls.some((call) => call[0] === 'readBLECharacteristicValue'), true);

  // Inbound notification
  global.wx.handlers.valueChange({
    deviceId: 'arm',
    characteristicId: CHARACTERISTIC_ID,
    value: new Uint8Array([0xa5, 0xa5, 0x00, 0x01]).buffer
  });
  assert.equal(service.rxCount, 1);
  assert.equal(service.lastRxHex, 'A5 A5 00 01');
});

test('connect rejects non-target devices before creating BLE connection', async () => {
  global.wx = createWxMock();
  const service = new DolphinBleService();

  await assert.rejects(
    () => service.connect({ deviceId: 'other', name: 'Other Device' }),
    /Mini-Arm/
  );

  assert.equal(global.wx.calls.some((call) => call[0] === 'createBLEConnection'), false);
});

test('connect timeout sets status to timedOut and closes dangling connection', async () => {
  global.wx = createWxMock({
    createBLEConnection(options) {
      options.fail({ errCode: 10012, errMsg: 'createBLEConnection:fail operate time out' });
    }
  });
  const service = new DolphinBleService();

  await assert.rejects(
    () => service.connect({ deviceId: 'arm', name: DEVICE_NAME }),
    /超时/
  );
  assert.equal(service.status, 'timedOut');
  assert.equal(service.connected, false);
  assert.equal(global.wx.calls.some((call) => call[0] === 'closeBLEConnection'), true);
});

test('falls back writeType gracefully when hardware characteristic only exposes one write mode', async () => {
  assert.equal(resolveWriteType(false, { write: true, writeWithoutResponse: false }), 'write');
  assert.equal(resolveWriteType(true, { write: false, writeWithoutResponse: true }), 'writeNoResponse');
  assert.equal(resolveWriteType(false, { write: true, writeWithoutResponse: true }), 'writeNoResponse');
  assert.equal(resolveWriteType(true, { write: true, writeWithoutResponse: true }), 'write');

  global.wx = createWxMock({
    getBLEDeviceCharacteristics(options) {
      options.success({
        characteristics: [{
          uuid: CHARACTERISTIC_ID,
          properties: { write: true, writeWithoutResponse: false, notify: false }
        }]
      });
    }
  });
  const service = new DolphinBleService({ queueConfig: { noResponseDelayMs: 0 } });
  await service.connect({ deviceId: 'arm', name: DEVICE_NAME });
  await service.sendGripper(20);

  const writes = global.wx.calls.filter((c) => c[0] === 'writeBLECharacteristicValue');
  assert.equal(writes.length, 1);
  assert.equal(writes[0][4], 'write');
  assert.deepEqual(writes[0][5], [0xa5, 0xa5, 0x04, 20]);
});

test('disconnect event clears pending queue and reconnect restores previous Mini-Arm device', async () => {
  global.wx = createWxMock();
  const service = new DolphinBleService({ queueConfig: { noResponseDelayMs: 0 } });
  await service.connect({ deviceId: 'arm', name: DEVICE_NAME, RSSI: -60 });

  // Simulate unexpected disconnect
  global.wx.handlers.connectionState({ deviceId: 'arm', connected: false });
  assert.equal(service.connected, false);
  assert.equal(service.status, 'disconnected');
  assert.equal(service.getState().canReconnect, true);

  await assert.rejects(() => service.sendGripper(10), /请先连接机械臂/);

  // Reconnect using remembered device
  await service.reconnect();
  assert.equal(service.connected, true);
  assert.equal(service.status, 'connected');
});

test('maps WeChat BLE error codes and permission denials to actionable Chinese messages', () => {
  assert.match(formatBleError({ errCode: 10001 }), /开启手机蓝牙/);
  assert.match(formatBleError({ errCode: 10012 }), /超时/);
  assert.match(formatBleError({ errMsg: 'openBluetoothAdapter:fail authorize deny' }), /蓝牙权限/);
});
