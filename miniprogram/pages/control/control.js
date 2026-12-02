const protocol = require('../../utils/arm-protocol');
const { service, DEVICE_NAME } = require('../../utils/ble-service');
const { createTapSequence } = require('../../utils/tap-sequence');
const { drawArmViewport } = require('../../utils/arm-canvas');

const CONTROL_DEFS = [
  { key: 'rotation', code: 'J1 ROT', title: '旋转', min: 0, max: 180, unit: '°', step: 1, fineStep: 1 },
  { key: 'bAxis', code: 'J2 ARM-B', title: 'B轴', min: 0, max: 80, unit: '°', step: 1, fineStep: 1 },
  { key: 'cAxis', code: 'J3 ARM-C', title: 'C轴', min: 55, max: 180, unit: '°', step: 1, fineStep: 1 },
  { key: 'gripper', code: 'J4 GRIP', title: '夹爪', min: 0, max: 37, unit: '°', step: 1, fineStep: 1 },
  { key: 'linearAxis', code: 'LIN-X', title: '直线轴', min: 0, max: 1500, unit: '', step: 1, fineStep: 10 }
];

const PRESET_CARDS = [
  { key: 'action1', title: '动作 1', summary: 'R130 B50 · C75 G0' },
  { key: 'action2', title: '动作 2', summary: 'R100 B60 · C65 G15' },
  { key: 'action3', title: '动作 3', summary: 'R50 B50 · C70 G35' }
];

function buildControls(values) {
  return CONTROL_DEFS.map((item) => Object.assign({}, item, {
    value: values[item.key]
  }));
}

function getPixelRatio() {
  if (typeof wx !== 'undefined' && typeof wx.getWindowInfo === 'function') {
    const info = wx.getWindowInfo();
    if (info && info.pixelRatio) return info.pixelRatio;
  }
  if (typeof wx !== 'undefined' && typeof wx.getSystemInfoSync === 'function') {
    const info = wx.getSystemInfoSync();
    if (info && info.pixelRatio) return info.pixelRatio;
  }
  return 2;
}

Page({
  data: {
    values: Object.assign({}, protocol.PRESETS.origin),
    controls: buildControls(protocol.PRESETS.origin),
    presets: PRESET_CARDS,
    activePreset: 'origin',
    connected: false,
    debugMode: false,
    canReconnect: false,
    reconnecting: false,
    deviceName: DEVICE_NAME,
    statusTone: 'warn',
    statusLabel: '离线预览',
    lastTxHex: '--',
    canvasReady: false
  },

  onLoad(options) {
    this.debugMode = Boolean(options && options.debug === '1');
    this.wasConnected = service.connected;
    this.isActive = true;
    this.needsCanvasRedraw = false;
    this.iconTapSequence = createTapSequence(3, 650, () => {
      wx.redirectTo({ url: '/pages/search/search' });
    });

    if (!service.connected && !this.debugMode) {
      wx.redirectTo({ url: '/pages/search/search' });
      return;
    }

    this.unsubscribe = service.subscribe((state) => {
      const lostConnection = this.wasConnected && !state.connected;
      this.wasConnected = state.connected;
      if (state.connected && this.debugMode) {
        this.debugMode = false;
      }

      let statusTone = 'warn';
      let statusLabel = '离线预览模式';
      if (state.connected) {
        statusTone = 'online';
        statusLabel = `已连接 · ${state.deviceName || DEVICE_NAME}`;
      } else if (state.status === 'connecting') {
        statusTone = 'warn';
        statusLabel = '正在重连...';
      } else if (state.status === 'disconnected' || state.status === 'failed' || state.status === 'timedOut') {
        statusTone = 'danger';
        statusLabel = state.lastError || '蓝牙已断开';
      }

      this.setData({
        connected: state.connected,
        debugMode: this.debugMode,
        canReconnect: state.canReconnect,
        deviceName: state.deviceName || DEVICE_NAME,
        statusTone,
        statusLabel,
        lastTxHex: state.lastTxHex || '--'
      });

      if (this.isActive) {
        this.renderCanvas(this.data.values, state.connected);
      } else {
        this.needsCanvasRedraw = true;
      }

      if (lostConnection && this.isActive) {
        wx.showToast({ title: '机械臂连接已断开', icon: 'none' });
      }
    });
  },

  onShow() {
    this.isActive = true;
    if (this.needsCanvasRedraw) {
      this.needsCanvasRedraw = false;
      this.renderCanvas(this.data.values, this.data.connected);
    }
  },

  onHide() {
    this.isActive = false;
  },

  onReady() {
    this.initCanvas();
  },

  onUnload() {
    this.isActive = false;
    clearTimeout(this.previewTimer);
    if (this.iconTapSequence) this.iconTapSequence.reset();
    if (this.unsubscribe) this.unsubscribe();
  },

  initCanvas() {
    if (typeof wx === 'undefined' || typeof wx.createSelectorQuery !== 'function') return;
    const query = wx.createSelectorQuery().in(this);
    query
      .select('#armCanvas')
      .fields({ node: true, size: true })
      .exec((res) => {
        const entry = res && res[0];
        if (!entry || !entry.node || !entry.width || !entry.height) return;
        const canvas = entry.node;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const dpr = getPixelRatio();
        canvas.width = Math.round(entry.width * dpr);
        canvas.height = Math.round(entry.height * dpr);
        ctx.scale(dpr, dpr);
        this.canvasCtx = ctx;
        this.canvasWidth = entry.width;
        this.canvasHeight = entry.height;
        this.setData({ canvasReady: true });
        this.renderCanvas(this.data.values, this.data.connected);
      });
  },

  renderCanvas(values, connected) {
    if (!this.canvasCtx) return;
    drawArmViewport(
      this.canvasCtx,
      this.canvasWidth,
      this.canvasHeight,
      values || this.data.values,
      { connected: connected != null ? connected : this.data.connected }
    );
  },

  vibrate(kind) {
    if (typeof wx !== 'undefined' && typeof wx.vibrateShort === 'function') {
      wx.vibrateShort({ type: kind || 'medium' });
    }
  },

  applyValuesToView(nextValues) {
    this.setData({
      values: nextValues,
      controls: buildControls(nextValues),
      activePreset: protocol.matchPreset(nextValues)
    });
    this.renderCanvas(nextValues, this.data.connected);
  },

  setControlValue(key, value) {
    const nextValues = Object.assign({}, this.data.values, {
      [key]: protocol.clampByName(key, value)
    });
    this.applyValuesToView(nextValues);
    return nextValues;
  },

  previewSlider(event) {
    const key = event.currentTarget.dataset.key;
    const value = protocol.clampByName(key, event.detail.value);
    const currentValues = this.pendingValues || this.data.values;
    if (currentValues[key] === value) return;
    this.vibrate('light');
    this.pendingValues = Object.assign({}, currentValues, {
      [key]: value
    });
    if (this.previewTimer) return;
    this.previewTimer = setTimeout(() => {
      const nextValues = this.pendingValues;
      this.pendingValues = null;
      this.previewTimer = null;
      if (nextValues) this.applyValuesToView(nextValues);
    }, 32);
  },

  async commitSlider(event) {
    clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.pendingValues = null;
    const key = event.currentTarget.dataset.key;
    const nextValues = this.setControlValue(key, event.detail.value);
    await this.dispatchAxisCommand(key, nextValues);
  },

  async stepControl(event) {
    clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.pendingValues = null;
    const key = event.currentTarget.dataset.key;
    const delta = Number(event.currentTarget.dataset.delta || 0);
    if (!key || !delta) return;
    const nextValue = protocol.clampByName(key, Number(this.data.values[key]) + delta);
    if (nextValue === this.data.values[key]) return;
    const nextValues = this.setControlValue(key, nextValue);
    await this.dispatchAxisCommand(key, nextValues);
  },

  async dispatchAxisCommand(key, nextValues) {
    this.vibrate('medium');
    if (!service.connected && this.debugMode) {
      const frame = key === 'linearAxis'
        ? protocol.buildLinearAxisCommand(nextValues.linearAxis)
        : protocol.buildServoCommand(nextValues);
      this.setData({ lastTxHex: protocol.formatHex(frame) });
      return;
    }
    try {
      if (key === 'linearAxis') {
        await service.sendLinearAxis(nextValues.linearAxis);
      } else {
        await service.sendServo(nextValues);
      }
      wx.showToast({ title: '发送成功', icon: 'success', duration: 750 });
    } catch (error) {
      wx.showToast({ title: error.message || '发送失败', icon: 'none' });
    }
  },

  async backToOrigin() {
    clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.pendingValues = null;
    const nextValues = Object.assign({}, protocol.PRESETS.origin);
    this.applyValuesToView(nextValues);
    this.vibrate('medium');
    if (!service.connected && this.debugMode) {
      this.setData({ lastTxHex: protocol.formatHex(protocol.buildServoCommand(nextValues)) });
      wx.showToast({ title: '预览已回原点', icon: 'none', duration: 850 });
      return;
    }
    try {
      await service.sendBackToOrigin();
      wx.showToast({ title: '发送成功', icon: 'success', duration: 850 });
    } catch (error) {
      wx.showToast({ title: error.message || '复位失败', icon: 'none' });
    }
  },

  async applyPreset(event) {
    const presetKey = event.currentTarget.dataset.preset;
    const preset = protocol.PRESETS[presetKey];
    if (!preset) return;
    clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.pendingValues = null;
    const nextValues = Object.assign({}, this.data.values, preset);
    this.applyValuesToView(nextValues);
    this.vibrate('medium');
    if (!service.connected && this.debugMode) {
      this.setData({ lastTxHex: protocol.formatHex(protocol.buildServoCommand(nextValues)) });
      wx.showToast({ title: '已切换预览姿态', icon: 'none', duration: 800 });
      return;
    }
    try {
      await service.sendServo(nextValues, { urgent: true, dropCoalesced: true });
      wx.showToast({ title: '发送成功', icon: 'success', duration: 800 });
    } catch (error) {
      wx.showToast({ title: error.message || '发送失败', icon: 'none' });
    }
  },

  async handleReconnect() {
    if (this.data.reconnecting || !service.lastDevice) return;
    this.setData({ reconnecting: true });
    wx.showLoading({ title: '正在重连', mask: true });
    try {
      await service.reconnect();
      wx.hideLoading({ noConflict: true });
      this.setData({ reconnecting: false });
      wx.showToast({ title: '重连成功', icon: 'success', duration: 850 });
    } catch (error) {
      wx.hideLoading({ noConflict: true });
      this.setData({ reconnecting: false });
      wx.showToast({ title: error.message || '重连失败', icon: 'none' });
    }
  },

  goSearchPage() {
    wx.redirectTo({ url: '/pages/search/search' });
  },

  openTeachMode() {
    const url = !service.connected && this.debugMode ? '/pages/teach/teach?debug=1' : '/pages/teach/teach';
    wx.navigateTo({ url });
  },

  handleIconTap() {
    if (this.iconTapSequence) this.iconTapSequence.tap();
  }
});
