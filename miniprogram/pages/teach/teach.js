const protocol = require('../../utils/arm-protocol');
const { service } = require('../../utils/ble-service');

const MOVE_VECTORS = {
  up: { x: 0, y: 1, z: 0 },
  down: { x: 0, y: -1, z: 0 },
  left: { x: -1, y: 0, z: 0 },
  right: { x: 1, y: 0, z: 0 },
  forward: { x: 0, y: 0, z: 1 },
  backward: { x: 0, y: 0, z: -1 },
  stop: { x: 0, y: 0, z: 0 }
};

Page({
  data: {
    gripperValue: 0,
    linearAxisValue: 0
  },

  onLoad(options) {
    this.debugMode = options && options.debug === '1';
    if (!service.connected && !this.debugMode) {
      wx.redirectTo({ url: '/pages/search/search' });
      return;
    }
    if (service.connected) {
      this.resetTeaching(true);
    }
  },

  onUnload() {
    this.clearMoveTimer();
    clearTimeout(this.previewTimer);
    service.resetContinuousMove();
  },

  vibrate(kind) {
    if (wx.vibrateShort) wx.vibrateShort({ type: kind || 'medium' });
  },

  clearMoveTimer() {
    clearInterval(this.moveTimer);
    this.moveTimer = null;
  },

  async sendMove(vector) {
    try {
      await service.sendMove(vector);
    } catch (error) {
      this.clearMoveTimer();
      wx.showToast({ title: error.message || '发送失败', icon: 'none' });
    }
  },

  startMove(event) {
    const action = event.currentTarget.dataset.action;
    const vector = MOVE_VECTORS[action];
    if (!vector) return;
    this.clearMoveTimer();
    this.vibrate();
    this.sendMove(vector);
    this.moveTimer = setInterval(() => this.sendMove(vector), 100);
  },

  stopMove() {
    this.clearMoveTimer();
    this.sendMove(MOVE_VECTORS.stop);
  },

  async resetTeaching(isAuto) {
    this.clearMoveTimer();
    this.setData({
      gripperValue: 0,
      linearAxisValue: 0
    });
    this.vibrate();
    if (!service.connected) {
      wx.showToast({
        title: isAuto === true ? '已进入示教预览' : '预览已复位',
        icon: 'none',
        duration: 900
      });
      return;
    }
    try {
      await service.sendServo(protocol.PRESETS.teachingReset);
      wx.showToast({
        title: isAuto === true ? '示教模式已自动复位' : '复位成功',
        icon: 'success',
        duration: 900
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
    this.vibrate('light');
    try {
      await service.sendGripper(value);
      wx.showToast({ title: '发送成功', icon: 'success', duration: 800 });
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
    this.vibrate('light');
    try {
      await service.sendLinearAxis(value);
      wx.showToast({ title: '发送成功', icon: 'success', duration: 800 });
    } catch (error) {
      wx.showToast({ title: error.message || '发送失败', icon: 'none' });
    }
  },

  previewValue(dataKey, rangeKey, rawValue) {
    const value = protocol.clampByName(rangeKey, rawValue);
    if (this.data[dataKey] === value) return;
    this.pendingPreview = Object.assign({}, this.pendingPreview, {
      [dataKey]: value
    });
    if (this.previewTimer) return;
    this.previewTimer = setTimeout(() => {
      const nextData = this.pendingPreview;
      this.pendingPreview = null;
      this.previewTimer = null;
      this.setData(nextData);
    }, 32);
  },

  clearPreviewTimer() {
    clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.pendingPreview = null;
  }
});
