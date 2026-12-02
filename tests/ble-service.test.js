const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DolphinBleService,
  DEVICE_NAME,
  SERVICE_ID,
  CHARACTERISTIC_ID,
  estimateDistance,
  estimateSignalBars,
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
            writeDefault: true,
            writeNoResponse: true,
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

test('uses WeChat standard writeDefault/writeNoResponse properties and falls back gracefully on single-mode characteristics', async () => {
  // Standard WeChat properties
  assert.equal(resolveWriteType(false, { write: true, writeDefault: true, writeNoResponse: true }), 'writeNoResponse');
  assert.equal(resolveWriteType(true, { write: true, writeDefault: true, writeNoResponse: true }), 'write');
  assert.equal(resolveWriteType(false, { write: true, writeDefault: true, writeNoResponse: false }), 'write');
  assert.equal(resolveWriteType(true, { write: true, writeDefault: false, writeNoResponse: true }), 'writeNoResponse');
  assert.equal(resolveWriteType(true, { write: false, writeNoResponse: true }), 'writeNoResponse');
  // Legacy fallback compatibility
  assert.equal(resolveWriteType(false, { write: true, writeWithoutResponse: true }), 'writeNoResponse');

  // Dual-mode standard WeChat characteristic: 0x01/0x02 -> write, 0x03/0x04 -> writeNoResponse
  global.wx = createWxMock();
  const dualService = new DolphinBleService({ queueConfig: { noResponseDelayMs: 0 } });
  await dualService.connect({ deviceId: 'arm', name: DEVICE_NAME });
  await dualService.sendServo({ rotation: 90, bAxis: 10, cAxis: 120, gripper: 5 });
  await dualService.sendLinearAxis(500);
  await dualService.sendGripper(20);
  const dualWrites = global.wx.calls.filter((c) => c[0] === 'writeBLECharacteristicValue');
  assert.equal(dualWrites.length, 3);
  assert.equal(dualWrites[0][4], 'write');
  assert.equal(dualWrites[1][4], 'writeNoResponse');
  assert.equal(dualWrites[2][4], 'writeNoResponse');

  // Single-mode writeDefault-only characteristic -> 0x04 falls back to write
  global.wx = createWxMock({
    getBLEDeviceCharacteristics(options) {
      options.success({
        characteristics: [{
          uuid: CHARACTERISTIC_ID,
          properties: { write: true, writeDefault: true, writeNoResponse: false, notify: false }
        }]
      });
    }
  });
  const writeOnlyService = new DolphinBleService({ queueConfig: { noResponseDelayMs: 0 } });
  await writeOnlyService.connect({ deviceId: 'arm', name: DEVICE_NAME });
  await writeOnlyService.sendGripper(20);

  const writes = global.wx.calls.filter((c) => c[0] === 'writeBLECharacteristicValue');
  assert.equal(writes.length, 1);
  assert.equal(writes[0][4], 'write');
  assert.deepEqual(writes[0][5], [0xa5, 0xa5, 0x04, 20]);

  // Single-mode writeNoResponse-only characteristic -> 0x01 falls back to writeNoResponse (avoids 10007)
  global.wx = createWxMock({
    getBLEDeviceCharacteristics(options) {
      options.success({
        characteristics: [{
          uuid: CHARACTERISTIC_ID,
          properties: { write: true, writeDefault: false, writeNoResponse: true, notify: false }
        }]
      });
    }
  });
  const noRespOnlyService = new DolphinBleService({ queueConfig: { noResponseDelayMs: 0 } });
  await noRespOnlyService.connect({ deviceId: 'arm', name: DEVICE_NAME });
  await noRespOnlyService.sendServo({ rotation: 90, bAxis: 0, cAxis: 180, gripper: 0 });
  const noRespWrites = global.wx.calls.filter((c) => c[0] === 'writeBLECharacteristicValue');
  assert.equal(noRespWrites.length, 1);
  assert.equal(noRespWrites[0][4], 'writeNoResponse');
});

test('treats non-negative RSSI (including iOS RSSI=127) as unknown distance and 0 bars', async () => {
  assert.equal(estimateDistance(0), -1);
  assert.equal(estimateDistance(127), -1);
  assert.equal(estimateSignalBars(0), 0);
  assert.equal(estimateSignalBars(127), 0);

  global.wx = createWxMock();
  const service = new DolphinBleService({ queueConfig: { noResponseDelayMs: 0 } });
  await service.startSearch();
  global.wx.handlers.deviceFound({
    devices: [
      { deviceId: 'ios-unknown', name: 'Unknown127', RSSI: 127 },
      { deviceId: 'near', name: 'NearNode', RSSI: -52 }
    ]
  });
  service.stopSearch();

  assert.deepEqual(service.devices.map((d) => d.deviceId), ['near', 'ios-unknown']);
  assert.equal(service.devices[1].distanceText, '--');
  assert.equal(service.devices[1].rssiText, '--');
  assert.equal(service.devices[1].signalBars, 0);
});

test('writeRaw error 10006 reconciles disconnected state and sendBackToOrigin handles rejection cleanly', async () => {
  global.wx = createWxMock({
    writeBLECharacteristicValue(options) {
      options.fail({ errCode: 10006, errMsg: 'writeBLECharacteristicValue:fail no connection' });
    }
  });
  const service = new DolphinBleService({ queueConfig: { noResponseDelayMs: 0 } });
  await service.connect({ deviceId: 'arm', name: DEVICE_NAME });

  let unhandled = false;
  const onUnhandled = () => { unhandled = true; };
  process.once('unhandledRejection', onUnhandled);
  try {
    await assert.rejects(() => service.sendBackToOrigin(), /已断开/);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(service.connected, false);
    assert.equal(service.status, 'disconnected');
    assert.equal(unhandled, false);
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
  }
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
