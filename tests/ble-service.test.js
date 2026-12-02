const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DolphinBleService,
  DEVICE_NAME,
  SERVICE_ID,
  CHARACTERISTIC_ID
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

test('search opens bluetooth adapter and sorts Mini-Arm before other devices', async () => {
  global.wx = createWxMock();
  const service = new DolphinBleService();

  await service.startSearch();
  global.wx.handlers.deviceFound({
    devices: [
      { deviceId: 'other', name: 'Other Device', RSSI: -40 },
      { deviceId: 'arm', name: DEVICE_NAME, RSSI: -80 }
    ]
  });
  service.stopSearch();

  assert.deepEqual(global.wx.calls.slice(0, 2), [
    ['openBluetoothAdapter'],
    ['startBluetoothDevicesDiscovery', false]
  ]);
  assert.equal(service.devices[0].displayName, DEVICE_NAME);
  assert.equal(service.devices[0].isTarget, true);
});

test('connect resolves the configured service and characteristic case-insensitively', async () => {
  global.wx = createWxMock();
  const service = new DolphinBleService();

  await service.connect({ deviceId: 'arm', name: DEVICE_NAME });

  assert.equal(service.connected, true);
  assert.equal(service.serviceId, SERVICE_ID.toUpperCase());
  assert.equal(service.characteristicId, CHARACTERISTIC_ID.toUpperCase());
  assert.deepEqual(global.wx.calls.filter((call) => call[0] === 'createBLEConnection'), [
    ['createBLEConnection', 'arm', 8000]
  ]);
  assert.equal(global.wx.calls.some((call) => call[0] === 'notifyBLECharacteristicValueChange'), true);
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

test('write methods send expected bytes and write types to wx', async () => {
  global.wx = createWxMock();
  const service = new DolphinBleService();
  service.connected = true;
  service.deviceId = 'arm';
  service.serviceId = SERVICE_ID;
  service.characteristicId = CHARACTERISTIC_ID;

  await service.sendServo({
    rotation: 130,
    bAxis: 50,
    cAxis: 75,
    gripper: 15
  });
  await service.sendGripper(37);

  assert.deepEqual(global.wx.calls.filter((call) => call[0] === 'writeBLECharacteristicValue'), [
    ['writeBLECharacteristicValue', 'arm', SERVICE_ID, CHARACTERISTIC_ID, 'write', [0xa5, 0xa5, 0x01, 130, 50, 75, 15, 0]],
    ['writeBLECharacteristicValue', 'arm', SERVICE_ID, CHARACTERISTIC_ID, 'writeNoResponse', [0xa5, 0xa5, 0x04, 37]]
  ]);
});
