#!/usr/bin/env swift
import Foundation

// Pure Swift golden oracle mirroring DolphinArm iOS source:
// - DolphinArm/Bluetooth/BTSearchManager.swift
// - DolphinArm/MechanicalArmView.swift
// - DolphinArm/ArmFreeControlView.swift

func estimateDistance(rssi: Double, txPower: Int = -59) -> Double {
    if rssi == 0 {
        return -1.0
    }
    let ratio = rssi / Double(txPower)
    if ratio < 1.0 {
        return pow(ratio, 10)
    } else {
        return 0.89976 * pow(ratio, 7.7095) + 0.111
    }
}

func buildServo(rotation: Double, bAxis: Double, cAxis: Double, gripper: Double) -> [Int] {
    var data = Data()
    data.append(contentsOf: [0xA5, 0xA5, 0x01])
    data.append(UInt8(rotation))
    data.append(UInt8(bAxis))
    data.append(UInt8(cAxis))
    data.append(UInt8(gripper))
    data.append(UInt8(0))
    return data.map { Int($0) }
}

func buildMove(x: Int8, y: Int8, z: Int8) -> [Int] {
    var data = Data()
    data.append(contentsOf: [0xA5, 0xA5, 0x02])
    data.append(UInt8(bitPattern: x))
    data.append(UInt8(bitPattern: y))
    data.append(UInt8(bitPattern: z))
    return data.map { Int($0) }
}

func buildLinear(_ linearAxisValue: Double) -> [Int] {
    let location = Int(linearAxisValue)
    let hlocation = location / 256
    let llocation = location % 256
    var data = Data()
    data.append(contentsOf: [0xA5, 0xA5, 0x03, UInt8(hlocation), UInt8(llocation)])
    return data.map { Int($0) }
}

func buildGripper(_ gripperValue: Double) -> [Int] {
    var data = Data()
    data.append(contentsOf: [0xA5, 0xA5, 0x04])
    data.append(UInt8(gripperValue))
    return data.map { Int($0) }
}

let servoCases: [[String: Any]] = [
    ["name": "origin", "input": ["rotation": 90, "bAxis": 0, "cAxis": 180, "gripper": 0], "bytes": buildServo(rotation: 90, bAxis: 0, cAxis: 180, gripper: 0)],
    ["name": "teachingReset", "input": ["rotation": 90, "bAxis": 40, "cAxis": 130, "gripper": 0], "bytes": [0xA5, 0xA5, 0x01, 90, 40, 130, 0, 0]],
    ["name": "action1", "input": ["rotation": 130, "bAxis": 50, "cAxis": 75, "gripper": 0], "bytes": buildServo(rotation: 130, bAxis: 50, cAxis: 75, gripper: 0)],
    ["name": "action2", "input": ["rotation": 100, "bAxis": 60, "cAxis": 65, "gripper": 15], "bytes": buildServo(rotation: 100, bAxis: 60, cAxis: 65, gripper: 15)],
    ["name": "action3", "input": ["rotation": 50, "bAxis": 50, "cAxis": 70, "gripper": 35], "bytes": buildServo(rotation: 50, bAxis: 50, cAxis: 70, gripper: 35)],
    ["name": "minBounds", "input": ["rotation": 0, "bAxis": 0, "cAxis": 55, "gripper": 0], "bytes": buildServo(rotation: 0, bAxis: 0, cAxis: 55, gripper: 0)],
    ["name": "maxBounds", "input": ["rotation": 180, "bAxis": 80, "cAxis": 180, "gripper": 37], "bytes": buildServo(rotation: 180, bAxis: 80, cAxis: 180, gripper: 37)]
]

let moveCases: [[String: Any]] = [
    ["name": "up", "input": ["x": 0, "y": 1, "z": 0], "bytes": buildMove(x: 0, y: 1, z: 0)],
    ["name": "down", "input": ["x": 0, "y": -1, "z": 0], "bytes": buildMove(x: 0, y: -1, z: 0)],
    ["name": "left", "input": ["x": -1, "y": 0, "z": 0], "bytes": buildMove(x: -1, y: 0, z: 0)],
    ["name": "right", "input": ["x": 1, "y": 0, "z": 0], "bytes": buildMove(x: 1, y: 0, z: 0)],
    ["name": "forward", "input": ["x": 0, "y": 0, "z": 1], "bytes": buildMove(x: 0, y: 0, z: 1)],
    ["name": "backward", "input": ["x": 0, "y": 0, "z": -1], "bytes": buildMove(x: 0, y: 0, z: -1)],
    ["name": "stop", "input": ["x": 0, "y": 0, "z": 0], "bytes": buildMove(x: 0, y: 0, z: 0)],
    ["name": "diagonalAllNeg", "input": ["x": -1, "y": -1, "z": -1], "bytes": buildMove(x: -1, y: -1, z: -1)],
    ["name": "diagonalAllPos", "input": ["x": 1, "y": 1, "z": 1], "bytes": buildMove(x: 1, y: 1, z: 1)]
]

let linearInputs: [Double] = [0, 1, 127, 255, 256, 257, 512, 768, 1000, 1234, 1500]
let linearCases: [[String: Any]] = linearInputs.map { val in
    ["value": Int(val), "bytes": buildLinear(val)]
}

let gripperInputs: [Double] = [0, 1, 15, 20, 35, 37]
let gripperCases: [[String: Any]] = gripperInputs.map { val in
    ["value": Int(val), "bytes": buildGripper(val)]
}

let rssiInputs: [Double] = [0, -35, -45, -58, -59, -60, -70, -82, -95]
let distanceCases: [[String: Any]] = rssiInputs.map { rssi in
    ["rssi": rssi, "distance": estimateDistance(rssi: rssi)]
}

let payload: [String: Any] = [
    "servo": servoCases,
    "move": moveCases,
    "linear": linearCases,
    "gripper": gripperCases,
    "distance": distanceCases
]

let jsonData = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
if let output = String(data: jsonData, encoding: .utf8) {
    print(output)
}
