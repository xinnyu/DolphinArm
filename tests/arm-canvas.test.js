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
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: record('save'),
    restore: record('restore'),
    rect: record('rect'),
    clip: record('clip'),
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

test('drawArmViewport renders all presets and boundary angles with finite geometry, safe clip, and zero overlap', () => {
  const ctx = createMockCanvasContext();
  const samples = [
    protocol.PRESETS.origin,
    protocol.PRESETS.teachingReset,
    protocol.PRESETS.action1,
    protocol.PRESETS.action2,
    protocol.PRESETS.action3,
    { rotation: 0, bAxis: 0, cAxis: 55, gripper: 0, linearAxis: 0 },
    { rotation: 180, bAxis: 80, cAxis: 55, gripper: 37, linearAxis: 1500 },
    { rotation: 180, bAxis: 80, cAxis: 180, gripper: 37, linearAxis: 1500 }
  ];

  for (const sample of samples) {
    ctx.ops.length = 0;
    const pose = drawArmViewport(ctx, 350, 108, sample, { connected: true });
    assert.ok(pose && pose.viewport);
    assert.ok(ctx.ops.some((op) => op[0] === 'clearRect'));
    assert.ok(ctx.ops.some((op) => op[0] === 'clip'));
    assert.ok(ctx.ops.some((op) => op[0] === 'arc'));
    assert.ok(ctx.ops.some((op) => op[0] === 'fillText'));

    // Side-view arm + gripper jaws must stay inside left pane and below top header safe band
    assert.ok(
      pose.viewport.tipX + pose.viewport.jawLen <= pose.viewport.splitX - 2,
      `arm tip crossed splitX for ${JSON.stringify(sample)}`
    );
    assert.ok(
      pose.viewport.tipY - pose.viewport.jawLen >= pose.viewport.headerBand,
      `arm tip overlapped headerBand for ${JSON.stringify(sample)}`
    );

    // Yaw dial readout uses crisp degree symbol instead of "DEG"
    const textArgs = ctx.ops.filter((op) => op[0] === 'fillText').map((op) => op[1][0]);
    assert.ok(textArgs.includes(`${pose.rotation}°`));
    assert.equal(textArgs.some((t) => /DEG$/.test(t)), false);
  }
});
