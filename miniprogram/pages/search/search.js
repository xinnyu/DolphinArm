const { service, DEVICE_NAME } = require('../../utils/ble-service');
const { createTapSequence } = require('../../utils/tap-sequence');

Page({
  data: {
    devices: [],
    discovering: false,
    connectingId: '',
    remainingSeconds: 5,
    status: 'idle',
    statusText: '就绪 · 等待扫描',
    searchButtonText: '扫描附近设备',
    targetFound: false,
    lastError: '',
    pulse: false
  },

  onLoad() {
    this.navigating = false;
    this.iconTapSequence = createTapSequence(3, 650, () => {
      if (this.navigating) return;
      this.navigating = true;
      service.stopSearch();
      wx.redirectTo({ url: '/pages/control/control?debug=1' });
    });

    this.unsubscribe = service.subscribe((state) => {
      const targetFound = state.devices.some((item) => item.isTarget);
      let statusText = '就绪 · 等待扫描';
      if (state.status === 'searching') {
        statusText = `BLE 扫描中 · 剩余 ${state.remainingSeconds}s`;
      } else if (state.status === 'connecting') {
        statusText = `正在握手 ${DEVICE_NAME}...`;
      } else if (state.status === 'connected') {
        statusText = `已连接 ${state.deviceName || DEVICE_NAME}`;
      } else if (state.status === 'timedOut') {
        statusText = '连接超时 · 请靠近机械臂重试';
      } else if (state.status === 'failed') {
        statusText = state.lastError || '蓝牙未就绪';
      } else if (targetFound) {
        statusText = `已发现 ${DEVICE_NAME} · 点击建立连接`;
      } else if (state.devices.length > 0) {
        statusText = `发现 ${state.devices.length} 台设备 · 未见 ${DEVICE_NAME}`;
      }

      this.setData({
        devices: state.devices,
        discovering: state.discovering,
        remainingSeconds: state.remainingSeconds,
        status: state.status,
        statusText,
        targetFound,
        lastError: state.lastError || '',
        searchButtonText: state.discovering && state.remainingSeconds > 0
          ? `扫描中 (${state.remainingSeconds}s)`
          : '重新扫描设备'
      });

      if (state.connected && !this.navigating) {
        this.navigating = true;
        wx.redirectTo({ url: '/pages/control/control' });
      }
    });
  },

  onShow() {
    this.navigating = false;
    if (!service.connected && !service.discovering) {
      clearTimeout(this.autoTimer);
      this.autoTimer = setTimeout(() => this.searchDevices(), 500);
    }
  },

  onHide() {
    clearTimeout(this.autoTimer);
    clearInterval(this.pulseTimer);
    clearTimeout(this.pulseResetTimer);
  },

  onUnload() {
    clearTimeout(this.autoTimer);
    clearInterval(this.pulseTimer);
    clearTimeout(this.pulseResetTimer);
    if (this.iconTapSequence) this.iconTapSequence.reset();
    if (this.unsubscribe) this.unsubscribe();
  },

  async searchDevices() {
    try {
      await service.startSearch();
      this.startPulse();
    } catch (error) {
      wx.showToast({
        title: error.message || error.errMsg || '蓝牙不可用',
        icon: 'none'
      });
    }
  },

  handleIconTap() {
    if (this.iconTapSequence) this.iconTapSequence.tap();
  },

  startPulse() {
    clearInterval(this.pulseTimer);
    clearTimeout(this.pulseResetTimer);
    this.pulseTimer = setInterval(() => {
      if (!service.discovering || service.remainingSeconds <= 1) {
        clearInterval(this.pulseTimer);
        this.setData({ pulse: false });
        return;
      }
      this.setData({ pulse: true });
      this.pulseResetTimer = setTimeout(() => this.setData({ pulse: false }), 320);
    }, 1000);
  },

  async connectDevice(event) {
    if (this.navigating || this.data.connectingId) return;
    const device = this.data.devices[event.currentTarget.dataset.index];
    if (!device) return;
    if (device.displayName !== DEVICE_NAME) {
      wx.showToast({
        title: `请选择设备名称为 ${DEVICE_NAME} 的设备`,
        icon: 'none'
      });
      return;
    }
    this.setData({ connectingId: device.deviceId });
    wx.showLoading({ title: '正在连接', mask: true });
    try {
      await service.connect(device);
      wx.hideLoading();
      this.setData({ connectingId: '' });
      if (!this.navigating) {
        this.navigating = true;
        wx.redirectTo({ url: '/pages/control/control' });
      }
    } catch (error) {
      wx.hideLoading();
      this.setData({ connectingId: '' });
      wx.showToast({
        title: error.message || error.errMsg || '连接失败',
        icon: 'none'
      });
    }
  }
});
