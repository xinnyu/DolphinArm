# DolphinArm 微信小程序复刻版

这个目录是在保留原 SwiftUI iOS 工程的基础上新增的原生微信小程序实现。

## 工程入口

- 小程序配置：`project.config.json`
- 小程序源码：`miniprogram/`
- 原 iOS 工程：`DolphinArm/` 和 `DolphinArm.xcodeproj/`

## 功能对应关系

| iOS 页面 | 小程序页面 | 功能 |
| --- | --- | --- |
| `BluetoothSearchView` | `pages/search/search` | 搜索蓝牙设备，优先展示并连接 `Mini-Arm` |
| `MechanicalArmView` | `pages/control/control` | 回原点、角度滑杆、直线轴、动作 1/2/3、进入示教模式 |
| `GameJoystickView` | `pages/teach/teach` | 长按方向控制、前后控制、示教复位、夹爪和直线轴控制 |

原 iOS 版的隐藏入口也保留了：搜索页图标三连击进入控制页，控制页图标三连击回到搜索页。

## 蓝牙协议

设备名、服务和特征与原 iOS 版本保持一致：

- 设备名：`Mini-Arm`
- Service UUID：`4fafc201-1fb5-459e-8fcc-c5c9c331914b`
- Characteristic UUID：`beb5483e-36e1-4688-b7f5-ea07361b26a8`

控制字节统一放在 `miniprogram/utils/arm-protocol.js`：

- 舵机控制：`A5 A5 01 rotation bAxis cAxis gripper 00`
- 示教移动：`A5 A5 02 x y z`
- 直线轴：`A5 A5 03 high low`
- 夹爪：`A5 A5 04 value`

## 性能处理

- BLE 写入通过 `miniprogram/utils/write-queue.js` 串行化，避免并发写入抢占。
- 示教模式长按每 100ms 发送一次移动命令，并去重相同连续移动字节。
- 滑杆拖动中只节流更新页面展示，松手后才写入 BLE，避免拖动时打满 JS 线程和蓝牙队列。
- 页面使用原生小程序组件，不引入跨端框架，减少包体和运行时开销。

## 本地验证

当前可自动化验证的部分：

```bash
npm test
```

覆盖协议字节、预设动作、直线轴高低位、写队列串行化、连续移动去重、BLE 搜索排序、连接服务/特征解析、目标设备校验、写入参数和隐藏三连击入口。

```bash
npm run verify:miniprogram
```

校验小程序页面清单、JSON、资产引用、CommonJS 引用和页面跳转目标。

```bash
for f in $(find miniprogram scripts -name '*.js' -print); do node --check "$f" || exit 1; done
```

校验小程序和验证脚本的 JS 语法。

另外已在临时目录用微信官方 `miniprogram-ci@2.1.31` 跑过 `checkCodeQuality`。首次扫描提示 WXML/WXSS 压缩和组件按需注入未开启；已在 `project.config.json` 开启 `minifyWXML` / `minifyWXSS`，并在 `miniprogram/app.json` 根级加入 `lazyCodeLoading: "requiredComponents"`。复扫后 11 项质量检查全部 `success: true`，主包大小约 158 KB。

## 微信开发者工具和真机验证

当前机器已通过 Homebrew 安装微信开发者工具 `wechatwebdevtools` 2.01.2510290，GUI 可以启动，CLI 位于 `/Applications/wechatwebdevtools.app/Contents/MacOS/cli`。

GUI 已验证：用微信开发者工具打开仓库根目录，信任并编译后，模拟器成功加载 `pages/search/search`，能看到搜索页的标题、机械臂图标、状态文案和“搜索设备”按钮；开发者工具项目面板显示 0 个 Problems。工具控制台中剩余的是游客模式、基础库和系统信息告警，不是小程序页面 JS 崩溃。

当前配置把 `project.config.json` / `project.private.config.json` 的 `libVersion` 固定为本机开发者工具可用的基础库版本，避免工具自动生成已下架的 `2.31.0` 后卡在 “Download Base Lib Version 2.31.0 Fail” 弹窗。

CLI 仍不能作为可靠验证入口：当前环境里 CLI 服务端口可以开启，但 `cli open` / `cli islogin` 卡在 IDE 端口握手；工具写出的 `.ide` 端口和实际监听端口不一致，改用实际监听端口后返回 `426 Upgrade Required`。

仓库也没有真实 AppID 和上传私钥。`miniprogram-ci` 的本地编译结果、预览和上传接口需要 AppID 和私钥参数；质量扫描已用临时 dummy key 跑通，未使用真实上传能力。

真机验证时用微信开发者工具打开仓库根目录，确认 `project.config.json` 被识别，然后按这个顺序测：

1. 搜索页启动后自动搜索 5 秒，附近 `Mini-Arm` 排在列表最前。
2. 点击 `Mini-Arm` 后进入控制页。
3. 搜索页图标三连击可以直接进入控制页，控制页图标三连击可以回到搜索页。
4. `回原点` 发送 `A5 A5 01 5A 00 B4 00 00` 和直线轴归零。
5. 调整旋转、B轴、C轴、夹爪滑杆，松手后机械臂响应。
6. 调整直线轴滑杆，松手后直线模组响应。
7. 动作 1/2/3 与 iOS 原预设一致。
8. 进入示教模式后自动发送示教复位 `A5 A5 01 5A 28 82 00 00`。
9. 长按上下左右/前后时机械臂连续移动，松手停止。
