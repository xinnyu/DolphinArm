const path = require('path');
const protocol = require('../../miniprogram/utils/arm-protocol');
const ble = require('../../miniprogram/utils/ble-service');

class VirtualDolphinArm {
  constructor(options = {}) {
    this.deviceId = options.deviceId || 'mini-arm-001';
    this.name = options.name || ble.DEVICE_NAME;
    this.rssi = options.rssi != null ? options.rssi : -54;
    this.writeDelayMs = options.writeDelayMs != null ? options.writeDelayMs : 0;
    this.properties = Object.assign({
      read: true,
      write: true,
      writeDefault: true,
      writeNoResponse: true,
      notify: true
    }, options.properties);

    this.state = {
      rotation: 90,
      bAxis: 0,
      cAxis: 180,
      gripper: 0,
      linearAxis: 0,
      velX: 0,
      velY: 0,
      velZ: 0
    };
    this.receivedFrames = [];
    this.connected = false;
  }

  receiveFrame(bytes, writeType) {
    const frame = Array.from(bytes);
    const parsed = protocol.parseCommand(frame);
    this.receivedFrames.push({ bytes: frame, hex: protocol.formatHex(frame), writeType, parsed });
    if (!parsed) return;
    if (parsed.type === 'servo') {
      this.state.rotation = parsed.rotation;
      this.state.bAxis = parsed.bAxis;
      this.state.cAxis = parsed.cAxis;
      this.state.gripper = parsed.gripper;
    } else if (parsed.type === 'move') {
      this.state.velX = parsed.x;
      this.state.velY = parsed.y;
      this.state.velZ = parsed.z;
    } else if (parsed.type === 'linear') {
      this.state.linearAxis = parsed.linearAxis;
    } else if (parsed.type === 'gripper') {
      this.state.gripper = parsed.gripper;
    }
  }
}

function parseQuery(url) {
  const [route, queryStr] = url.split('?');
  const options = {};
  if (queryStr) {
    for (const pair of queryStr.split('&')) {
      if (!pair) continue;
      const [k, v = ''] = pair.split('=');
      options[decodeURIComponent(k)] = decodeURIComponent(v);
    }
  }
  return { route: route.replace(/^\//, ''), options };
}

function createMockCanvasContext() {
  const drawCalls = [];
  const fn = (name) => (...args) => { drawCalls.push([name, args]); };
  return {
    drawCalls,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: fn('save'),
    restore: fn('restore'),
    rect: fn('rect'),
    clip: fn('clip'),
    scale: fn('scale'),
    clearRect: fn('clearRect'),
    fillRect: fn('fillRect'),
    strokeRect: fn('strokeRect'),
    beginPath: fn('beginPath'),
    moveTo: fn('moveTo'),
    lineTo: fn('lineTo'),
    arc: fn('arc'),
    stroke: fn('stroke'),
    fill: fn('fill'),
    fillText: fn('fillText')
  };
}

function createMiniProgramRuntime(options = {}) {
  const miniRoot = path.resolve(__dirname, '../../miniprogram');
  const arm = options.arm || new VirtualDolphinArm();
  const extraDevices = options.extraDevices || [
    { deviceId: 'dev-unknown', name: 'UnknownZero', RSSI: 0 },
    { deviceId: 'dev-speaker', name: 'BT-Speaker', RSSI: -48 }
  ];

  const state = {
    bluetoothAvailable: options.bluetoothAvailable !== false,
    permissionDenied: Boolean(options.permissionDenied),
    connectTimeout: Boolean(options.connectTimeout),
    discovering: false,
    handlers: {},
    toasts: [],
    modals: [],
    openSettings: [],
    loadings: [],
    vibrations: [],
    navigations: [],
    pageStack: [],
    canvasDraws: 0
  };

  function resetBleSingleton() {
    const svc = ble.service;
    clearInterval(svc.countdownTimer);
    svc.countdownTimer = null;
    svc.listeners = [];
    svc.devices = [];
    svc.deviceId = '';
    svc.deviceName = '';
    svc.connectedRssi = 0;
    svc.lastDevice = null;
    svc.serviceId = '';
    svc.characteristicId = '';
    svc.characteristicProperties = {};
    svc.status = 'idle';
    svc.remainingSeconds = ble.SEARCH_SECONDS;
    svc.discovering = false;
    svc.connected = false;
    svc.ready = false;
    svc.discoveryHandlerReady = false;
    svc.stateHandlerReady = false;
    svc.valueHandlerReady = false;
    svc.lastTxHex = '--';
    svc.lastTxAt = 0;
    svc.txCount = 0;
    svc.lastRxHex = '--';
    svc.rxCount = 0;
    svc.lastError = '';
    svc.queue = require('../../miniprogram/utils/write-queue').createWriteQueue(
      { write: (bytes, writeOptions) => svc.writeRaw(bytes, writeOptions) },
      { timeoutMs: 300, noResponseDelayMs: 0 }
    );
  }

  const pageConfigs = {};

  function loadPageConfig(route) {
    if (pageConfigs[route]) return pageConfigs[route];
    const filePath = path.join(miniRoot, `${route}.js`);
    delete require.cache[require.resolve(filePath)];
    let captured = null;
    global.Page = (cfg) => {
      captured = cfg;
    };
    require(filePath);
    pageConfigs[route] = captured;
    return captured;
  }

  function instantiatePage(route, queryOptions) {
    const cfg = loadPageConfig(route);
    const instance = Object.create(null);
    for (const [key, val] of Object.entries(cfg)) {
      if (key === 'data') {
        instance.data = JSON.parse(JSON.stringify(val));
      } else if (typeof val === 'function') {
        instance[key] = val.bind(instance);
      } else {
        instance[key] = val;
      }
    }
    instance.route = route;
    instance.setData = (patch, cb) => {
      Object.assign(instance.data, patch);
      if (typeof cb === 'function') cb();
    };
    instance.__query = queryOptions || {};
    return instance;
  }

  function mountPage(url, mode) {
    const { route, options: query } = parseQuery(url);
    state.navigations.push({ mode, url, route, query });

    if (mode === 'redirectTo') {
      const prev = state.pageStack.pop();
      if (prev && typeof prev.onUnload === 'function') prev.onUnload();
    } else if (mode === 'navigateTo') {
      const prev = state.pageStack[state.pageStack.length - 1];
      if (prev && typeof prev.onHide === 'function') prev.onHide();
    }

    const page = instantiatePage(route, query);
    state.pageStack.push(page);
    if (typeof page.onLoad === 'function') page.onLoad(query);
    if (state.pageStack[state.pageStack.length - 1] === page) {
      if (typeof page.onShow === 'function') page.onShow();
    }
    if (state.pageStack[state.pageStack.length - 1] === page) {
      if (typeof page.onReady === 'function') page.onReady();
    }
    return page;
  }

  function navigateBack() {
    if (state.pageStack.length <= 1) return;
    const leaving = state.pageStack.pop();
    if (leaving && typeof leaving.onUnload === 'function') leaving.onUnload();
    const top = state.pageStack[state.pageStack.length - 1];
    if (top && typeof top.onShow === 'function') top.onShow();
  }

  const wxMock = {
    getWindowInfo() {
      return { pixelRatio: 2, screenWidth: 375, screenHeight: 812 };
    },
    getSystemInfoSync() {
      return { pixelRatio: 2, screenWidth: 375, screenHeight: 812 };
    },
    createSelectorQuery() {
      let selected = '';
      const query = {
        in() { return query; },
        select(selector) { selected = selector; return query; },
        fields() { return query; },
        exec(cb) {
          if (selected === '#armCanvas') {
            const ctx = createMockCanvasContext();
            const originalClear = ctx.clearRect;
            ctx.clearRect = (...args) => {
              state.canvasDraws += 1;
              return originalClear(...args);
            };
            cb([{
              width: 340,
              height: 112,
              node: {
                width: 0,
                height: 0,
                getContext() { return ctx; }
              }
            }]);
            return;
          }
          cb([null]);
        }
      };
      return query;
    },
    showToast(opts) {
      state.toasts.push(opts);
    },
    showModal(opts) {
      state.modals.push(opts);
      if (options.autoConfirmModal && opts && typeof opts.success === 'function') {
        opts.success({ confirm: true, cancel: false });
      }
    },
    openSetting(opts) {
      state.openSettings.push(opts);
      if (options.openSettingAuth && opts && typeof opts.success === 'function') {
        if (options.openSettingAuth['scope.bluetooth']) {
          state.permissionDenied = false;
        }
        opts.success({ authSetting: Object.assign({}, options.openSettingAuth) });
      }
    },
    showLoading(opts) {
      state.loadings.push({ type: 'show', title: opts && opts.title });
    },
    hideLoading(opts) {
      state.loadings.push({ type: 'hide', noConflict: Boolean(opts && opts.noConflict) });
    },
    vibrateShort(opts) {
      state.vibrations.push(opts || {});
    },
    redirectTo({ url }) {
      mountPage(url, 'redirectTo');
    },
    navigateTo({ url }) {
      mountPage(url, 'navigateTo');
    },
    navigateBack() {
      navigateBack();
    },
    openBluetoothAdapter(opts) {
      if (state.permissionDenied) {
        opts.fail({ errMsg: 'openBluetoothAdapter:fail authorize deny' });
        return;
      }
      if (!state.bluetoothAvailable) {
        opts.fail({ errCode: 10001, errMsg: 'openBluetoothAdapter:fail:not available' });
        return;
      }
      opts.success({});
    },
    onBluetoothAdapterStateChange(cb) {
      state.handlers.adapterState = cb;
    },
    onBLEConnectionStateChange(cb) {
      state.handlers.connectionState = cb;
    },
    onBluetoothDeviceFound(cb) {
      state.handlers.deviceFound = cb;
    },
    onBLECharacteristicValueChange(cb) {
      state.handlers.valueChange = cb;
    },
    startBluetoothDevicesDiscovery(opts) {
      if (!state.bluetoothAvailable) {
        opts.fail({ errCode: 10001, errMsg: 'startBluetoothDevicesDiscovery:fail' });
        return;
      }
      state.discovering = true;
      opts.success({});
    },
    stopBluetoothDevicesDiscovery(opts) {
      state.discovering = false;
      if (opts && opts.success) opts.success({});
    },
    createBLEConnection(opts) {
      if (!state.bluetoothAvailable) {
        opts.fail({ errCode: 10001, errMsg: 'createBLEConnection:fail' });
        return;
      }
      if (state.connectTimeout) {
        opts.fail({ errCode: 10012, errMsg: 'createBLEConnection:fail operate time out' });
        return;
      }
      if (opts.deviceId !== arm.deviceId) {
        opts.fail({ errCode: 10002, errMsg: 'createBLEConnection:fail no device' });
        return;
      }
      arm.connected = true;
      opts.success({});
    },
    closeBLEConnection(opts) {
      if (opts && opts.deviceId === arm.deviceId) {
        arm.connected = false;
      }
      if (opts && opts.success) opts.success({});
    },
    getBLEDeviceServices(opts) {
      if (!arm.connected || opts.deviceId !== arm.deviceId) {
        opts.fail({ errCode: 10006, errMsg: 'no connection' });
        return;
      }
      opts.success({
        services: [{ uuid: ble.SERVICE_ID.toUpperCase(), isPrimary: true }]
      });
    },
    getBLEDeviceCharacteristics(opts) {
      if (!arm.connected || opts.deviceId !== arm.deviceId) {
        opts.fail({ errCode: 10006, errMsg: 'no connection' });
        return;
      }
      opts.success({
        characteristics: [{
          uuid: ble.CHARACTERISTIC_ID.toUpperCase(),
          properties: Object.assign({}, arm.properties)
        }]
      });
    },
    notifyBLECharacteristicValueChange(opts) {
      if (opts && opts.success) opts.success({});
    },
    readBLECharacteristicValue(opts) {
      if (opts && opts.success) opts.success({});
    },
    writeBLECharacteristicValue(opts) {
      if (!arm.connected || !state.bluetoothAvailable) {
        opts.fail({ errCode: 10006, errMsg: 'writeBLECharacteristicValue:fail no connection' });
        return;
      }
      const bytes = Array.from(new Uint8Array(opts.value));
      const complete = () => {
        if (!arm.connected || !state.bluetoothAvailable) {
          opts.fail({ errCode: 10006, errMsg: 'writeBLECharacteristicValue:fail disconnected' });
          return;
        }
        arm.receiveFrame(bytes, opts.writeType);
        opts.success({});
      };
      if (arm.writeDelayMs > 0) {
        setTimeout(complete, arm.writeDelayMs);
      } else {
        complete();
      }
    }
  };

  global.wx = wxMock;
  global.App = () => {};
  resetBleSingleton();

  return {
    arm,
    state,
    wx: wxMock,
    bleService: ble.service,
    launch(url = '/pages/search/search') {
      return mountPage(url, 'launch');
    },
    currentPage() {
      return state.pageStack[state.pageStack.length - 1];
    },
    emitDiscoveredDevices(customList) {
      const devices = customList || extraDevices.concat([{
        deviceId: arm.deviceId,
        name: arm.name,
        RSSI: arm.rssi
      }]);
      if (state.handlers.deviceFound) {
        state.handlers.deviceFound({ devices });
      }
    },
    simulateDisconnect() {
      arm.connected = false;
      if (state.handlers.connectionState) {
        state.handlers.connectionState({ deviceId: arm.deviceId, connected: false });
      }
    },
    simulateBluetoothOff() {
      state.bluetoothAvailable = false;
      arm.connected = false;
      if (state.handlers.adapterState) {
        state.handlers.adapterState({ available: false, discovering: false });
      }
    },
    cleanup() {
      while (state.pageStack.length > 0) {
        const page = state.pageStack.pop();
        if (page && typeof page.onUnload === 'function') page.onUnload();
      }
      resetBleSingleton();
    }
  };
}

module.exports = {
  VirtualDolphinArm,
  createMiniProgramRuntime
};
