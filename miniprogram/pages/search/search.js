const { service, DEVICE_NAME, isPermissionError } = require('../../utils/ble-service');
const { createTapSequence } = require('../../utils/tap-sequence');

Page({
  data: {
    subtitle: '阿奇 & 小智联合教学 · 无线控制台',
    devices: [],
    discovering: false,
    connectingId: '',
    connected: false,
    connectedDeviceId: '',
    connectedDeviceName: DEVICE_NAME,
    remainingSeconds: 5,
    status: 'idle',
    statusText: '就绪 · 等待扫描',
    searchButtonText: '扫描附近设备',
    targetFound: false,
    permissionDenied: false,
    lastError: '',
    pulse: false
  },

  onLoad() {
    this.navigating = false;
    this.unloaded = false;
    this.wasConnected = Boolean(service.connected);
    this.iconTapSequence = createTapSequence(3, 650, () => {
      if (this.navigating) return;
      this.navigating = true;
      service.stopSearch();
      wx.redirectTo({ url: '/pages/control/control?debug=1' });
    });

    this.unsubscribe = service.subscribe((state) => {
      if (this.unloaded) return;
      const justConnected = !this.wasConnected && state.connected;
      this.wasConnected = Boolean(state.connected);

      const targetFound = state.devices.some((item) => item.isTarget);
      let statusText = '就绪 · 等待扫描';
      if (state.connected) {
        statusText = `已连接 ${state.deviceName || DEVICE_NAME}`;
      } else if (state.status === 'searching') {
        statusText = `BLE 扫描中 · 剩余 ${state.remainingSeconds}s`;
      } else if (state.status === 'connecting') {
        statusText = `正在握手 ${DEVICE_NAME}...`;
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
        connected: state.connected,
        connectedDeviceId: state.deviceId || '',
        connectedDeviceName: state.deviceName || DEVICE_NAME,
        remainingSeconds: state.remainingSeconds,
        status: state.status,
        statusText,
        targetFound,
        lastError: state.lastError || '',
        searchButtonText: state.discovering && state.remainingSeconds > 0
          ? `扫描中 (${state.remainingSeconds}s)`
          : '重新扫描设备'
      });

      if (justConnected && !this.navigating) {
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
    this.unloaded = true;
    clearTimeout(this.autoTimer);
    clearInterval(this.pulseTimer);
    clearTimeout(this.pulseResetTimer);
    if (!service.connected && service.discovering) {
      service.stopSearch();
    }
    if (this.iconTapSequence) this.iconTapSequence.reset();
    if (this.unsubscribe) this.unsubscribe();
  },

  async searchDevices() {
    try {
      await service.startSearch();
      if (!this.unloaded && this.data.permissionDenied) {
        this.setData({ permissionDenied: false });
      }
      this.startPulse();
    } catch (error) {
      const message = error.message || error.errMsg || '蓝牙不可用';
      if (isPermissionError(error)) {
        if (!this.unloaded) {
          this.setData({ permissionDenied: true });
        }
        this.promptBluetoothSetting();
        return;
      }
      wx.showToast({
        title: message,
        icon: 'none'
      });
    }
  },

  promptBluetoothSetting() {
    if (typeof wx === 'undefined' || typeof wx.showModal !== 'function') {
      wx.showToast({ title: '请授予微信蓝牙权限', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '需要蓝牙权限',
      content: '请在设置中开启蓝牙权限，以搜索并连接 Mini-Arm',
      confirmText: '去设置开启',
      cancelText: '稍后',
      success: (res) => {
        if (res && res.confirm) {
          this.openBluetoothSetting();
        }
      }
    });
  },

  openBluetoothSetting() {
    if (typeof wx === 'undefined' || typeof wx.openSetting !== 'function') {
      wx.showToast({ title: '当前环境不支持打开权限设置', icon: 'none' });
      return;
    }
    wx.openSetting({
      success: (res) => {
        const auth = (res && res.authSetting) || {};
        if (auth['scope.bluetooth']) {
          if (!this.unloaded) {
            this.setData({ permissionDenied: false });
          }
          this.searchDevices();
        }
      }
    });
  },

  goControlPage() {
    if (!service.connected || this.navigating) return;
    this.navigating = true;
    service.stopSearch();
    wx.redirectTo({ url: '/pages/control/control' });
  },

  async disconnectCurrent() {
    if (!service.connected) return;
    await service.disconnect();
    wx.showToast({ title: '已断开当前设备', icon: 'none', duration: 900 });
  },

  handleIconTap() {
    if (this.iconTapSequence) this.iconTapSequence.tap();
  },

  startPulse() {
    clearInterval(this.pulseTimer);
    clearTimeout(this.pulseResetTimer);
    this.pulseTimer = setInterval(() => {
      if (this.unloaded || !service.discovering || service.remainingSeconds <= 1) {
        clearInterval(this.pulseTimer);
        if (!this.unloaded) this.setData({ pulse: false });
        return;
      }
      this.setData({ pulse: true });
      this.pulseResetTimer = setTimeout(() => {
        if (!this.unloaded) this.setData({ pulse: false });
      }, 320);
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
    if (service.connected && service.deviceId === device.deviceId) {
      this.goControlPage();
      return;
    }
    this.setData({ connectingId: device.deviceId });
    wx.showLoading({ title: '正在连接', mask: true });
    try {
      await service.connect(device);
      wx.hideLoading({ noConflict: true });
      if (!this.unloaded) {
        this.setData({ connectingId: '' });
      }
    } catch (error) {
      wx.hideLoading({ noConflict: true });
      if (!this.unloaded) {
        this.setData({ connectingId: '' });
      }
      wx.showToast({
        title: error.message || error.errMsg || '连接失败',
        icon: 'none'
      });
    }
  }
});
