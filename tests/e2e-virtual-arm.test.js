const test = require('node:test');
const assert = require('node:assert/strict');

const { VirtualDolphinArm, createMiniProgramRuntime } = require('./helpers/wx-runtime-mock');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('E2E full control loop: scan, filter, connect once, high-freq slider drag + final commit, presets, and backToOrigin', async () => {
  const arm = new VirtualDolphinArm({ writeDelayMs: 12 });
  const rt = createMiniProgramRuntime({ arm });

  try {
    const searchPage = rt.launch('/pages/search/search');
    await searchPage.searchDevices();
    rt.emitDiscoveredDevices();

    // Mini-Arm sorted to top; unknown RSSI=0 sorted last
    assert.equal(searchPage.data.devices[0].displayName, 'Mini-Arm');
    assert.equal(searchPage.data.devices[searchPage.data.devices.length - 1].displayName, 'UnknownZero');

    // Tapping non-target device is blocked with iOS-compatible message
    await searchPage.connectDevice({ currentTarget: { dataset: { index: 1 } } });
    assert.equal(arm.connected, false);
    assert.match(rt.state.toasts[rt.state.toasts.length - 1].title, /Mini-Arm/);

    // Connect to Mini-Arm -> navigates to control page exactly once (no double redirect)
    await searchPage.connectDevice({ currentTarget: { dataset: { index: 0 } } });
    assert.equal(arm.connected, true);
    const controlRedirects = rt.state.navigations.filter((n) => n.route === 'pages/control/control');
    assert.equal(controlRedirects.length, 1);

    const controlPage = rt.currentPage();
    assert.equal(controlPage.route, 'pages/control/control');
    assert.equal(controlPage.data.connected, true);
    assert.equal(controlPage.data.canvasReady, true);
    assert.ok(rt.state.canvasDraws >= 1);

    // High-frequency slider drag (changing events should NOT flood BLE; commit delivers exact final value)
    for (let angle = 91; angle <= 145; angle += 1) {
      controlPage.previewSlider({
        currentTarget: { dataset: { key: 'rotation' } },
        detail: { value: angle }
      });
    }
    assert.equal(arm.receivedFrames.length, 0);

    await controlPage.commitSlider({
      currentTarget: { dataset: { key: 'rotation' } },
      detail: { value: 145 }
    });
    assert.equal(arm.state.rotation, 145);
    assert.equal(arm.receivedFrames.length, 1);

    // Burst commits coalesce intermediate frames while guaranteeing final value arrives
    const burst = [
      controlPage.commitSlider({ currentTarget: { dataset: { key: 'bAxis' } }, detail: { value: 20 } }),
      controlPage.commitSlider({ currentTarget: { dataset: { key: 'bAxis' } }, detail: { value: 40 } }),
      controlPage.commitSlider({ currentTarget: { dataset: { key: 'bAxis' } }, detail: { value: 60 } }),
      controlPage.commitSlider({ currentTarget: { dataset: { key: 'bAxis' } }, detail: { value: 72 } })
    ];
    await Promise.all(burst);
    assert.equal(arm.state.bAxis, 72);
    // Only first in-flight + final coalesced frame written (2 writes instead of 4)
    assert.equal(arm.receivedFrames.length, 3);

    // Fine-step buttons clamp and dispatch accurately
    await controlPage.stepControl({ currentTarget: { dataset: { key: 'cAxis', delta: '-5' } } });
    assert.equal(arm.state.cAxis, 175);

    // Out-of-bounds slider value is safely clamped to hardware limits and uses writeNoResponse for 0x03
    await controlPage.commitSlider({
      currentTarget: { dataset: { key: 'linearAxis' } },
      detail: { value: 9999 }
    });
    assert.equal(arm.state.linearAxis, 1500);
    assert.equal(arm.receivedFrames[arm.receivedFrames.length - 1].writeType, 'writeNoResponse');

    // Presets action1/action2/action3 update servo axes without overwriting linearAxis
    await controlPage.applyPreset({ currentTarget: { dataset: { preset: 'action2' } } });
    assert.deepEqual(
      { r: arm.state.rotation, b: arm.state.bAxis, c: arm.state.cAxis, g: arm.state.gripper, l: arm.state.linearAxis },
      { r: 100, b: 60, c: 65, g: 15, l: 1500 }
    );
    assert.equal(controlPage.data.activePreset, 'action2');

    // backToOrigin resets BOTH servo and linearAxis (0x01 + 0x03)
    await controlPage.backToOrigin();
    assert.deepEqual(
      { r: arm.state.rotation, b: arm.state.bAxis, c: arm.state.cAxis, g: arm.state.gripper, l: arm.state.linearAxis },
      { r: 90, b: 0, c: 180, g: 0, l: 0 }
    );
    assert.equal(controlPage.data.activePreset, 'origin');
  } finally {
    rt.cleanup();
  }
});

test('E2E teaching mode: auto-reset toast (commit 133c185), continuous hold + dedup, stop preemption, emergency stop, and onHide safety stop', async () => {
  const arm = new VirtualDolphinArm({ writeDelayMs: 5 });
  const rt = createMiniProgramRuntime({ arm });

  try {
    const searchPage = rt.launch('/pages/search/search');
    await searchPage.searchDevices();
    rt.emitDiscoveredDevices();
    await searchPage.connectDevice({ currentTarget: { dataset: { index: 0 } } });

    const controlPage = rt.currentPage();
    controlPage.openTeachMode();
    await sleep(30);

    const teachPage = rt.currentPage();
    assert.equal(teachPage.route, 'pages/teach/teach');
    // Verify commit 133c185 auto-reset command & completion toast
    assert.deepEqual(arm.receivedFrames[0].bytes, [0xa5, 0xa5, 0x01, 90, 40, 130, 0, 0]);
    assert.equal(rt.state.toasts[rt.state.toasts.length - 1].title, '示教模式已自动复位');

    // Long press UP for ~250ms -> interval fires multiple times, dedup ensures only 1 UP frame sent
    const beforeHold = arm.receivedFrames.length;
    teachPage.startMove({ currentTarget: { dataset: { action: 'up' } } });
    assert.equal(teachPage.data.activeAction, 'up');
    assert.equal(teachPage.data.vectorY, '+1');
    await sleep(240);
    assert.equal(arm.state.velY, 1);
    assert.equal(arm.receivedFrames.length - beforeHold, 1);

    // Release -> urgent stop frame immediately delivered
    teachPage.stopMove();
    await sleep(30);
    assert.deepEqual(arm.receivedFrames[arm.receivedFrames.length - 1].bytes, [0xa5, 0xa5, 0x02, 0, 0, 0]);
    assert.equal(arm.state.velY, 0);
    assert.equal(teachPage.data.activeAction, '');

    // Gripper (0x04) and Linear Axis (0x03) independent controls in teach mode use writeNoResponse
    await teachPage.commitGripper({ detail: { value: 28 } });
    assert.equal(arm.state.gripper, 28);
    assert.deepEqual(arm.receivedFrames[arm.receivedFrames.length - 1].bytes, [0xa5, 0xa5, 0x04, 28]);
    assert.equal(arm.receivedFrames[arm.receivedFrames.length - 1].writeType, 'writeNoResponse');

    await teachPage.commitLinearAxis({ detail: { value: 600 } });
    assert.equal(arm.state.linearAxis, 600);
    assert.deepEqual(arm.receivedFrames[arm.receivedFrames.length - 1].bytes, [0xa5, 0xa5, 0x03, 2, 88]);
    assert.equal(arm.receivedFrames[arm.receivedFrames.length - 1].writeType, 'writeNoResponse');

    // Manual reset button -> sends teachingReset and shows "复位成功" (NOT auto-reset toast)
    teachPage.handleResetTap();
    await sleep(30);
    assert.equal(rt.state.toasts[rt.state.toasts.length - 1].title, '复位成功');
    assert.equal(teachPage.data.gripperValue, 0);
    assert.equal(teachPage.data.linearAxisValue, 0);

    // Hold FORWARD then trigger page onHide -> must auto-send stop so physical arm never runs away
    teachPage.startMove({ currentTarget: { dataset: { action: 'forward' } } });
    await sleep(25);
    assert.equal(arm.state.velZ, 1);
    teachPage.onHide();
    await sleep(30);
    assert.equal(arm.state.velZ, 0);
    assert.equal(teachPage.moveTimer, null);

    // Hold LEFT then hit Emergency Stop -> clears queue and forces stop frame
    teachPage.startMove({ currentTarget: { dataset: { action: 'left' } } });
    await sleep(25);
    assert.equal(arm.state.velX, -1);
    await teachPage.handleEmergencyStop();
    assert.equal(arm.state.velX, 0);
    assert.deepEqual(arm.receivedFrames[arm.receivedFrames.length - 1].bytes, [0xa5, 0xa5, 0x02, 0, 0, 0]);
  } finally {
    rt.cleanup();
  }
});

test('E2E hidden triple-tap offline preview navigation and return to search', async () => {
  const rt = createMiniProgramRuntime({ bluetoothAvailable: false });
  try {
    const searchPage = rt.launch('/pages/search/search');
    searchPage.handleIconTap();
    searchPage.handleIconTap();
    assert.equal(rt.currentPage().route, 'pages/search/search');
    searchPage.handleIconTap();

    const controlPage = rt.currentPage();
    assert.equal(controlPage.route, 'pages/control/control');
    assert.equal(controlPage.data.debugMode, true);

    await controlPage.applyPreset({ currentTarget: { dataset: { preset: 'action1' } } });
    assert.equal(controlPage.data.values.rotation, 130);
    assert.equal(controlPage.data.lastTxHex, 'A5 A5 01 82 32 4B 00 00');

    // Triple-tap icon on control page returns to search page
    controlPage.handleIconTap();
    controlPage.handleIconTap();
    controlPage.handleIconTap();
    assert.equal(rt.currentPage().route, 'pages/search/search');
  } finally {
    rt.cleanup();
  }
});

test('E2E fault resilience: bluetooth off, permission denied, connect timeout, mid-motion disconnect + reconnect', async () => {
  // 1) Bluetooth off
  const rtOff = createMiniProgramRuntime({ bluetoothAvailable: false });
  try {
    const page = rtOff.launch('/pages/search/search');
    await page.searchDevices();
    assert.match(rtOff.state.toasts[rtOff.state.toasts.length - 1].title, /开启手机蓝牙/);
  } finally {
    rtOff.cleanup();
  }

  // 2) Permission denied prompts modal -> openSetting -> auto-rescan
  const rtPerm = createMiniProgramRuntime({
    permissionDenied: true,
    autoConfirmModal: true,
    openSettingAuth: { 'scope.bluetooth': true }
  });
  try {
    const page = rtPerm.launch('/pages/search/search');
    await page.searchDevices();
    await sleep(10);
    assert.equal(rtPerm.state.modals.length, 1);
    assert.match(rtPerm.state.modals[0].confirmText, /去设置/);
    assert.equal(rtPerm.state.openSettings.length, 1);
    assert.equal(rtPerm.state.discovering, true);
    assert.equal(page.data.permissionDenied, false);
  } finally {
    rtPerm.cleanup();
  }

  // 3) Connect timeout
  const rtTimeout = createMiniProgramRuntime({ connectTimeout: true });
  try {
    const page = rtTimeout.launch('/pages/search/search');
    await page.searchDevices();
    rtTimeout.emitDiscoveredDevices();
    await page.connectDevice({ currentTarget: { dataset: { index: 0 } } });
    assert.equal(rtTimeout.bleService.status, 'timedOut');
    assert.match(rtTimeout.state.toasts[rtTimeout.state.toasts.length - 1].title, /超时/);
  } finally {
    rtTimeout.cleanup();
  }

  // 4) Mid-motion disconnect stops timer cleanly, shows single toast, blocks false reset preview, and allows reconnect from teach page
  const arm = new VirtualDolphinArm({ writeDelayMs: 5 });
  const rtDrop = createMiniProgramRuntime({ arm });
  try {
    const searchPage = rtDrop.launch('/pages/search/search');
    await searchPage.searchDevices();
    rtDrop.emitDiscoveredDevices();
    await searchPage.connectDevice({ currentTarget: { dataset: { index: 0 } } });

    const controlPage = rtDrop.currentPage();
    controlPage.openTeachMode();
    await sleep(30);
    const teachPage = rtDrop.currentPage();

    await teachPage.commitGripper({ detail: { value: 25 } });
    await teachPage.commitLinearAxis({ detail: { value: 780 } });
    teachPage.startMove({ currentTarget: { dataset: { action: 'right' } } });
    await sleep(25);
    assert.equal(teachPage.data.activeAction, 'right');

    // Sudden BLE link drop while button is held
    const framesAtDrop = arm.receivedFrames.length;
    const toastsBeforeDrop = rtDrop.state.toasts.length;
    const canvasDrawsBeforeDrop = rtDrop.state.canvasDraws;
    const lastTxBeforeDrop = teachPage.data.lastTxHex;
    rtDrop.simulateDisconnect();
    await sleep(160);

    // Timer must be halted, no runaway frames, UI shows disconnected with single toast & background control skips canvas redraw
    assert.equal(teachPage.moveTimer, null);
    assert.equal(teachPage.data.activeAction, '');
    assert.equal(teachPage.data.connected, false);
    assert.equal(teachPage.data.canReconnect, true);
    assert.equal(arm.receivedFrames.length, framesAtDrop);
    assert.equal(rtDrop.state.toasts.length - toastsBeforeDrop, 1);
    assert.equal(rtDrop.state.toasts[rtDrop.state.toasts.length - 1].title, '蓝牙已断开，运动已停止');
    assert.equal(rtDrop.state.canvasDraws, canvasDrawsBeforeDrop);

    // P0-3: Tapping RESET while disconnected (non-debug) must NOT fake preview reset or clear sliders
    await teachPage.handleResetTap();
    assert.equal(arm.receivedFrames.length, framesAtDrop);
    assert.equal(rtDrop.state.toasts[rtDrop.state.toasts.length - 1].title, '请先连接机械臂');
    assert.equal(teachPage.data.lastTxHex, lastTxBeforeDrop);
    assert.equal(teachPage.data.gripperValue, 25);
    assert.equal(teachPage.data.linearAxisValue, 780);

    // P1-5: Reconnect directly from teach page
    await teachPage.handleReconnect();
    assert.equal(teachPage.data.connected, true);
    assert.equal(teachPage.data.canReconnect, false);

    // Return to control page -> onShow redraws canvas cleanly
    rtDrop.wx.navigateBack();
    assert.ok(rtDrop.state.canvasDraws > canvasDrawsBeforeDrop);

    await controlPage.applyPreset({ currentTarget: { dataset: { preset: 'action3' } } });
    assert.equal(arm.state.rotation, 50);
    assert.equal(arm.state.gripper, 35);
  } finally {
    rtDrop.cleanup();
  }
});

test('E2E P0-2: returning to search while connected stays on search, supports return-to-control and disconnect/switch', async () => {
  const arm = new VirtualDolphinArm({ writeDelayMs: 0 });
  const rt = createMiniProgramRuntime({ arm });

  try {
    const searchPage = rt.launch('/pages/search/search');
    await searchPage.searchDevices();
    rt.emitDiscoveredDevices();
    await searchPage.connectDevice({ currentTarget: { dataset: { index: 0 } } });
    assert.equal(rt.currentPage().route, 'pages/control/control');

    // Click "设备" on control page -> stays on search page (no bounce back!)
    rt.currentPage().goSearchPage();
    const returnedSearch = rt.currentPage();
    assert.equal(returnedSearch.route, 'pages/search/search');
    assert.equal(returnedSearch.data.connected, true);
    assert.equal(arm.connected, true);

    // Click "返回控制" -> navigates back to control page
    returnedSearch.goControlPage();
    assert.equal(rt.currentPage().route, 'pages/control/control');

    // Triple-tap icon on control page while connected -> stays on search page
    const controlAgain = rt.currentPage();
    controlAgain.handleIconTap();
    controlAgain.handleIconTap();
    controlAgain.handleIconTap();
    const searchAgain = rt.currentPage();
    assert.equal(searchAgain.route, 'pages/search/search');
    assert.equal(searchAgain.data.connected, true);

    // Disconnect current device on search page, then reconnect -> auto-navigates to control page
    await searchAgain.disconnectCurrent();
    assert.equal(searchAgain.data.connected, false);
    assert.equal(arm.connected, false);

    await searchAgain.searchDevices();
    rt.emitDiscoveredDevices();
    await searchAgain.connectDevice({ currentTarget: { dataset: { index: 0 } } });
    assert.equal(rt.currentPage().route, 'pages/control/control');
    assert.equal(arm.connected, true);
  } finally {
    rt.cleanup();
  }
});
