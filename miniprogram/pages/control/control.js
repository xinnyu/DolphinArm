const protocol = require('../../utils/arm-protocol');
const { service } = require('../../utils/ble-service');
const { createTapSequence } = require('../../utils/tap-sequence');

const CONTROL_DEFS = [
  { key: 'rotation', title: '旋转', min: 0, max: 180, unit: '°' },
  { key: 'bAxis', title: 'B轴', min: 0, max: 80, unit: '°' },
  { key: 'cAxis', title: 'C轴', min: 55, max: 180, unit: '°' },
  { key: 'gripper', title: '夹爪', min: 0, max: 37, unit: '°' },
  { key: 'linearAxis', title: '直线轴', min: 0, max: 1500, unit: '' }
];

function buildControls(values) {
  return CONTROL_DEFS.map((item) => Object.assign({}, item, {
    value: values[item.key]
  }));
}

Page({
  data: {
    values: Object.assign({}, protocol.PRESETS.origin),
    controls: buildControls(protocol.PRESETS.origin)
  },

  onLoad(options) {
    this.debugMode = options && options.debug === '1';
    this.iconTapSequence = createTapSequence(3, 650, () => {
      wx.redirectTo({ url: '/pages/search/search' });
    });
    if (!service.connected && !this.debugMode) {
      wx.redirectTo({ url: '/pages/search/search' });
    }
  },

  onUnload() {
    clearTimeout(this.previewTimer);
  },

  vibrate() {
    if (wx.vibrateShort) wx.vibrateShort({ type: 'medium' });
  },

  setControlValue(key, value) {
    const nextValues = Object.assign({}, this.data.values, {
      [key]: protocol.clampByName(key, value)
    });
    this.setData({
      values: nextValues,
      controls: buildControls(nextValues)
    });
    return nextValues;
  },

  previewSlider(event) {
    const key = event.currentTarget.dataset.key;
    const value = protocol.clampByName(key, event.detail.value);
    if (this.data.values[key] === value) return;
    this.pendingValues = Object.assign({}, this.pendingValues || this.data.values, {
      [key]: value
    });
    if (this.previewTimer) return;
    this.previewTimer = setTimeout(() => {
      const nextValues = this.pendingValues;
      this.pendingValues = null;
      this.previewTimer = null;
      this.setData({
        values: nextValues,
        controls: buildControls(nextValues)
      });
    }, 32);
  },

  async commitSlider(event) {
    clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.pendingValues = null;
    const key = event.currentTarget.dataset.key;
    const nextValues = this.setControlValue(key, event.detail.value);
    this.vibrate();
    try {
      if (key === 'linearAxis') {
        await service.sendLinearAxis(nextValues.linearAxis);
      } else {
        await service.sendServo(nextValues);
      }
      wx.showToast({ title: '发送成功', icon: 'success', duration: 800 });
    } catch (error) {
      wx.showToast({ title: error.message || '发送失败', icon: 'none' });
    }
  },

  async backToOrigin() {
    const nextValues = Object.assign({}, protocol.PRESETS.origin);
    this.setData({
      values: nextValues,
      controls: buildControls(nextValues)
    });
    this.vibrate();
    try {
      await service.sendServo(nextValues);
      await service.sendLinearAxis(nextValues.linearAxis);
      wx.showToast({ title: '复位成功', icon: 'success', duration: 900 });
    } catch (error) {
      wx.showToast({ title: error.message || '复位失败', icon: 'none' });
    }
  },

  async applyPreset(event) {
    const preset = protocol.PRESETS[event.currentTarget.dataset.preset];
    if (!preset) return;
    const nextValues = Object.assign({}, this.data.values, preset);
    this.setData({
      values: nextValues,
      controls: buildControls(nextValues)
    });
    this.vibrate();
    try {
      await service.sendServo(nextValues);
      wx.showToast({ title: '发送成功', icon: 'success', duration: 800 });
    } catch (error) {
      wx.showToast({ title: error.message || '发送失败', icon: 'none' });
    }
  },

  openTeachMode() {
    const url = this.debugMode ? '/pages/teach/teach?debug=1' : '/pages/teach/teach';
    wx.navigateTo({ url });
  },

  handleIconTap() {
    this.iconTapSequence.tap();
  }
});
