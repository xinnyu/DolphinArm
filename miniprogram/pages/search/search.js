const { service, DEVICE_NAME } = require('../../utils/ble-service');
const { createTapSequence } = require('../../utils/tap-sequence');

Page({
  data: {
    devices: [],
    discovering: false,
    remainingSeconds: 5,
    searchButtonText: '搜索设备',
    pulse: false
  },

  onLoad() {
    this.iconTapSequence = createTapSequence(3, 650, () => {
      wx.redirectTo({ url: '/pages/control/control?debug=1' });
    });
    this.unsubscribe = service.subscribe((state) => {
      this.setData({
        devices: state.devices,
        discovering: state.discovering,
        remainingSeconds: state.remainingSeconds,
        searchButtonText: state.discovering && state.remainingSeconds > 0
          ? `搜索中 ${state.remainingSeconds}秒`
          : '搜索设备'
      });
      if (state.connected) {
        wx.redirectTo({ url: '/pages/control/control' });
      }
    });
  },

  onShow() {
    if (!service.connected) {
      this.autoTimer = setTimeout(() => this.searchDevices(), 500);
    }
  },

  onUnload() {
    clearTimeout(this.autoTimer);
    clearInterval(this.pulseTimer);
    if (this.unsubscribe) this.unsubscribe();
  },

  async searchDevices() {
    try {
      await service.startSearch();
      this.startPulse();
    } catch (error) {
      wx.showToast({
        title: error.errMsg || '蓝牙不可用',
        icon: 'none'
      });
    }
  },

  handleIconTap() {
    this.iconTapSequence.tap();
  },

  startPulse() {
    clearInterval(this.pulseTimer);
    this.pulseTimer = setInterval(() => {
      if (!service.discovering || service.remainingSeconds <= 1) {
        clearInterval(this.pulseTimer);
        this.setData({ pulse: false });
        return;
      }
      this.setData({ pulse: true });
      setTimeout(() => this.setData({ pulse: false }), 300);
    }, 1000);
  },

  async connectDevice(event) {
    const device = this.data.devices[event.currentTarget.dataset.index];
    if (!device) return;
    if (device.displayName !== DEVICE_NAME) {
      wx.showToast({
        title: `请选择设备名称为 ${DEVICE_NAME} 的设备`,
        icon: 'none'
      });
      return;
    }
    wx.showLoading({ title: '正在连接', mask: true });
    try {
      await service.connect(device);
      wx.hideLoading();
      wx.redirectTo({ url: '/pages/control/control' });
    } catch (error) {
      wx.hideLoading();
      wx.showToast({
        title: error.message || error.errMsg || '连接失败',
        icon: 'none'
      });
    }
  }
});
