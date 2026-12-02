const test = require('node:test');
const assert = require('node:assert/strict');

const protocol = require('../miniprogram/utils/arm-protocol');
const { drawArmViewport } = require('../miniprogram/utils/arm-canvas');

function createMockCanvasContext() {
  const ops = [];
  const record = (name) => (...args) => {
    for (const arg of args) {
      if (typeof arg === 'number') {
        assert.equal(Number.isFinite(arg), true, `non-finite coordinate in ${name}: ${arg}`);
      }
    }
    ops.push([name, args]);
  };
  return {
    ops,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    font: '',
    clearRect: record('clearRect'),
    fillRect: record('fillRect'),
    strokeRect: record('strokeRect'),
    beginPath: record('beginPath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    arc: record('arc'),
    stroke: record('stroke'),
    fill: record('fill'),
    fillText: record('fillText')
  };
}

test('drawArmViewport renders all presets and boundary angles with finite geometry', () => {
  const ctx = createMockCanvasContext();
  const samples = [
    protocol.PRESETS.origin,
    protocol.PRESETS.teachingReset,
    protocol.PRESETS.action1,
    protocol.PRESETS.action2,
    protocol.PRESETS.action3,
    { rotation: 0, bAxis: 0, cAxis: 55, gripper: 0, linearAxis: 0 },
    { rotation: 180, bAxis: 80, cAxis: 180, gripper: 37, linearAxis: 1500 }
  ];

  for (const sample of samples) {
    ctx.ops.length = 0;
    const pose = drawArmViewport(ctx, 340, 112, sample, { connected: true });
    assert.ok(pose);
    assert.ok(ctx.ops.some((op) => op[0] === 'clearRect'));
    assert.ok(ctx.ops.some((op) => op[0] === 'arc'));
    assert.ok(ctx.ops.some((op) => op[0] === 'fillText'));
  }
});
