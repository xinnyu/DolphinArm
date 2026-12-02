const protocol = require('../../utils/arm-protocol');
const { service, DEVICE_NAME } = require('../../utils/ble-service');

const MOVE_VECTORS = protocol.MOVE_VECTORS;

function formatSignedAxis(val) {
  if (val > 0) return '+1';
  if (val < 0) return '-1';
  return '0';
}

Page({
  data: {
    gripperValue: 0,
    linearAxisValue: 0,
    activeAction: '',
    vectorX: '0',
    vectorY: '0',
    vectorZ: '0',
    activeX: false,
    activeY: false,
    activeZ: false,
    connected: false,
    debugMode: false,
    canReconnect: false,
    reconnecting: false,
    statusTone: 'warn',
    statusLabel: '离线示教预览',
    lastTxHex: '--'
  },

  onLoad(options) {
    this.debugMode = Boolean(options && options.debug === '1');
    this.wasConnected = service.connected;
    this.isMoving = false;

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
      let statusLabel = '离线示教预览';
      if (state.connected) {
        statusTone = 'online';
        statusLabel = `示教在线 · ${state.deviceName || DEVICE_NAME}`;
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
        statusTone,
        statusLabel,
        lastTxHex: state.lastTxHex || '--'
      });

      if (lostConnection) {
        this.haltMotionLocally();
        wx.showToast({ title: '蓝牙已断开，运动已停止', icon: 'none' });
      }
    });

    if (service.connected) {
      this.resetTeaching(true);
    }
  },

  onHide() {
    this.safeStopOnLeave();
  },

  onUnload() {
    this.safeStopOnLeave();
    this.clearPreviewTimer();
    service.resetContinuousMove();
    if (this.unsubscribe) this.unsubscribe();
  },

  noop() {},

  vibrate(kind) {
    if (typeof wx !== 'undefined' && typeof wx.vibrateShort === 'function') {
      wx.vibrateShort({ type: kind || 'medium' });
    }
  },

  clearMoveTimer() {
    clearInterval(this.moveTimer);
    this.moveTimer = null;
  },

  haltMotionLocally() {
    this.clearMoveTimer();
    this.isMoving = false;
    this.setData({
      activeAction: '',
      vectorX: '0',
      vectorY: '0',
      vectorZ: '0',
      activeX: false,
      activeY: false,
      activeZ: false
    });
  },

  safeStopOnLeave() {
    const shouldSendStop = this.isMoving && service.connected;
    this.haltMotionLocally();
    if (shouldSendStop) {
      service.sendMove(MOVE_VECTORS.stop, { force: true }).catch(() => {});
    }
  },

  async sendMove(vector) {
    if (!service.connected && this.debugMode) {
      this.setData({
        lastTxHex: protocol.formatHex(protocol.buildMoveCommand(vector))
      });
      return;
    }
    try {
      await service.sendMove(vector);
    } catch (error) {
      this.haltMotionLocally();
      wx.showToast({ title: error.message || '发送失败', icon: 'none' });
    }
  },

  startMove(event) {
    const action = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.action
      : '';
    const vector = MOVE_VECTORS[action];
    if (!vector) return;
    this.clearMoveTimer();
    this.isMoving = true;
    this.setData({
      activeAction: action,
      vectorX: formatSignedAxis(vector.x),
      vectorY: formatSignedAxis(vector.y),
      vectorZ: formatSignedAxis(vector.z),
      activeX: vector.x !== 0,
      activeY: vector.y !== 0,
      activeZ: vector.z !== 0
    });
    this.vibrate('medium');
    this.sendMove(vector);
    this.moveTimer = setInterval(() => this.sendMove(vector), 100);
  },

  stopMove() {
    if (!this.isMoving && !this.moveTimer) return;
    this.haltMotionLocally();
    this.sendMove(MOVE_VECTORS.stop);
  },

  async handleEmergencyStop() {
    this.haltMotionLocally();
    this.vibrate('heavy');
    if (!service.connected && this.debugMode) {
      this.setData({
        lastTxHex: protocol.formatHex(protocol.buildMoveCommand(MOVE_VECTORS.stop))
      });
      wx.showToast({ title: '预览已急停', icon: 'none', duration: 800 });
      return;
    }
    try {
      await service.sendEmergencyStop();
      wx.showToast({ title: '已发送急停', icon: 'success', duration: 850 });
    } catch (error) {
      wx.showToast({ title: error.message || '急停发送失败', icon: 'none' });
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

  handleResetTap() {
    this.resetTeaching(false);
  },

  async resetTeaching(isAuto) {
    const autoMode = isAuto === true;
    this.haltMotionLocally();
    this.clearPreviewTimer();
    this.vibrate('medium');
    if (!service.connected) {
      if (!this.debugMode) {
        wx.showToast({ title: '请先连接机械臂', icon: 'none' });
        return;
      }
      this.setData({
        gripperValue: 0,
        linearAxisValue: 0,
        lastTxHex: protocol.formatHex(protocol.buildServoCommand(protocol.PRESETS.teachingReset))
      });
      wx.showToast({
        title: '预览已复位',
        icon: 'none',
        duration: 900
      });
      return;
    }
    this.setData({
      gripperValue: 0,
      linearAxisValue: 0
    });
    try {
      await service.sendTeachReset();
      wx.showToast({
        title: autoMode ? '示教模式已自动复位' : '复位成功',
        icon: 'success',
        duration: 950
      });
    } catch (error) {
      wx.showToast({ title: error.message || '复位失败', icon: 'none' });
    }
  },

  previewGripper(event) {
    this.previewValue('gripperValue', 'gripper', event.detail.value);
  },

  async commitGripper(event) {
    this.clearPreviewTimer();
    const value = protocol.clampByName('gripper', event.detail.value);
    this.setData({ gripperValue: value });
    await this.dispatchGripper(value);
  },

  async stepGripper(event) {
    this.clearPreviewTimer();
    const delta = Number(event.currentTarget.dataset.delta || 0);
    const nextValue = protocol.clampByName('gripper', this.data.gripperValue + delta);
    if (nextValue === this.data.gripperValue) return;
    this.setData({ gripperValue: nextValue });
    await this.dispatchGripper(nextValue);
  },

  async dispatchGripper(value) {
    this.vibrate('light');
    if (!service.connected && this.debugMode) {
      this.setData({ lastTxHex: protocol.formatHex(protocol.buildGripperCommand(value)) });
      return;
    }
    try {
      await service.sendGripper(value);
      wx.showToast({ title: '发送成功', icon: 'success', duration: 750 });
    } catch (error) {
      wx.showToast({ title: error.message || '发送失败', icon: 'none' });
    }
  },

  previewLinearAxis(event) {
    this.previewValue('linearAxisValue', 'linearAxis', event.detail.value);
  },

  async commitLinearAxis(event) {
    this.clearPreviewTimer();
    const value = protocol.clampByName('linearAxis', event.detail.value);
    this.setData({ linearAxisValue: value });
    await this.dispatchLinearAxis(value);
  },

  async stepLinearAxis(event) {
    this.clearPreviewTimer();
    const delta = Number(event.currentTarget.dataset.delta || 0);
    const nextValue = protocol.clampByName('linearAxis', this.data.linearAxisValue + delta);
    if (nextValue === this.data.linearAxisValue) return;
    this.setData({ linearAxisValue: nextValue });
    await this.dispatchLinearAxis(nextValue);
  },

  async dispatchLinearAxis(value) {
    this.vibrate('light');
    if (!service.connected && this.debugMode) {
      this.setData({ lastTxHex: protocol.formatHex(protocol.buildLinearAxisCommand(value)) });
      return;
    }
    try {
      await service.sendLinearAxis(value);
      wx.showToast({ title: '发送成功', icon: 'success', duration: 750 });
    } catch (error) {
      wx.showToast({ title: error.message || '发送失败', icon: 'none' });
    }
  },

  previewValue(dataKey, rangeKey, rawValue) {
    const value = protocol.clampByName(rangeKey, rawValue);
    const current = this.pendingPreview && this.pendingPreview[dataKey] != null
      ? this.pendingPreview[dataKey]
      : this.data[dataKey];
    if (current === value) return;
    this.vibrate('light');
    this.pendingPreview = Object.assign({}, this.pendingPreview, {
      [dataKey]: value
    });
    if (this.previewTimer) return;
    this.previewTimer = setTimeout(() => {
      const nextData = this.pendingPreview;
      this.pendingPreview = null;
      this.previewTimer = null;
      if (nextData) this.setData(nextData);
    }, 32);
  },

  clearPreviewTimer() {
    clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.pendingPreview = null;
  }
});
