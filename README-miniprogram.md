# DolphinArm（海豚机械臂）微信小程序

本工程在保持原有 iOS SwiftUI 源码（`DolphinArm/`、`DolphinArm.xcodeproj/`）零改动的前提下，完整实现了与 iOS 功能、协议和交互 100% 对齐的原生微信小程序版本，并升级为深邃工业硬件控制台视觉体系。

## 工程入口

- 小程序工程配置：`project.config.json`（`miniprogramRoot: "miniprogram/"`）
- 小程序源码目录：`miniprogram/`
- 静态校验与黄金对照脚本：`scripts/verify-miniprogram.js`、`scripts/ios-golden-oracle.swift`
- 自动化测试套件：`tests/`（协议单测、写队列单测、BLE 服务单测、Canvas 渲染单测、Swift 黄金向量对拍测试、虚拟机械臂全链路 E2E 测试）
- 本地开发者工具私人配置：`project.private.config.json` 已加入 `.gitignore`，不入库。

## 微信开发者工具直接打开步骤

1. 打开「微信开发者工具」，选择 **导入项目**。
2. 项目目录选择本仓库根目录（包含 `project.config.json` 的目录）。
3. 确认自动识别 `project.config.json`（`miniprogramRoot` 为 `miniprogram/`，基础库版本已升级至 `3.15.2`）。仓库默认 `appid` 为 `touristappid`（仅支持游客模式导入预览）；若需真机调试、上传体验版或执行 DevTools CLI 自动化（`cli auto`），请先在工具详情或本地配置中替换为**微信测试号**或**正式 AppID**（已登录账号使用 `touristappid` 跑 `cli auto` 会触发 `APPID_ERROR`）。
4. **真机隐私合规声明（必做）**：`miniprogram/app.json` 已开启 `"__usePrivacyCheck__": true`。在提审或发布体验版/正式版前，务必前往 [微信公众平台](https://mp.weixin.qq.com/) → **设置 → 服务内容声明 → 用户隐私保护指引**，添加 **「蓝牙」** 权限收集与使用说明，否则真机调用蓝牙接口会触发 `api scope is not declared in the privacy agreement` 拦截。
5. 点击「导入」编译后即可直接预览与真机调试。
6. 无实体硬件时，在搜索页连续点击左上角机械臂图标 **3 次** 可进入离线预览模式（`?debug=1`）；在控制页连续点击左上角机械臂图标 **3 次** 或点击「设备」可返回搜索页（已连接态下会稳稳停留在搜索页，支持一键「返回控制」或「断开」切换设备）。

## 与 iOS 功能 & 协议逐项对齐

| 模块 | iOS 源码 | 小程序实现 | 对齐说明 |
| --- | --- | --- | --- |
| 蓝牙扫描与连接 | `BTSearchManager.swift` / `BluetoothSearchView.swift` | `utils/ble-service.js` / `pages/search/search` | 设备名 `Mini-Arm`、Service `4fafc201-1fb5-459e-8fcc-c5c9c331914b`、Characteristic `beb5483e-36e1-4688-b7f5-ea07361b26a8`、5 秒自动扫描、RSSI 距离估算公式精确一致（修复了草稿中 RSSI=0 排最前与双重跳转 bug） |
| 5 轴关节与预设控制 | `MechanicalArmView.swift` | `utils/arm-protocol.js` / `pages/control/control` | 旋转 `0-180°`、B 轴 `0-80°`、C 轴 `55-180°`、夹爪 `0-37°`、直线轴 `0-1500`；回原点发 `0x01 + 0x03`；动作 1/2/3 预设姿态逐字节一致；新增 `<canvas type="2d">` 实时姿态双视图、`−/+` 单步微调与断连一键重连 |
| 示教模式与自动复位 | `ArmFreeControlView.swift`（含 commit `133c185`） | `pages/teach/teach` | 进入页面已连接时自动下发 `[A5 A5 01 5A 28 82 00 00]` 并在发送完成后提示「示教模式已自动复位」；手动中心复位完成后提示「复位成功」；上下左右前后长按 100ms 持续下发 `0x02` 并去重、松手/`touchcancel`/`onHide`/断连立即急停；支持独立夹爪 `0x04`、直线轴 `0x03` 与顶部 `急停 STOP` |

### 通信指令帧清单（与 iOS 逐字节一致）

- 舵机控制（`write`，8 字节）：`A5 A5 01 [rotation] [bAxis] [cAxis] [gripper] 00`
- 示教移动（`write`，6 字节）：`A5 A5 02 [int8(x)] [int8(y)] [int8(z)]`（`-1` 编码为 `0xFF`）
- 直线模组（`writeNoResponse`，5 字节）：`A5 A5 03 [floor(loc/256)] [loc%256]`
- 独立夹爪（`writeNoResponse`，4 字节）：`A5 A5 04 [gripper]`

> 注：iOS 原工程不存在软件端 FK/IK 数学解算，示教空间运动由下位机直接解析 `0x02` 方向增量帧完成；小程序控制页中的 2D Canvas 机械臂连杆仅用于前端实时姿态可视化，不改变任何发往硬件的协议字节。若设备 BLE 特征在 Android/iOS 下仅声明支持单一写模式，`ble-service.js` 会按特征属性自动回退以兼容系统差异。

## 自动化验证（无真机高置信度测试）

```bash
# 运行全部 32 项自动化测试 + 静态工程完整性校验
npm run verify
```

分别执行：

```bash
# 1. 单元测试 + Swift 黄金向量对拍 + 虚拟机械臂全链路 E2E
npm test

# 2. 小程序静态完整性校验（4件套、JS 语法与零 Node/DOM 泄漏、WXML 标签闭合与事件 Handler 绑定、WXSS 语法、资源与路由）
npm run verify:miniprogram
```
