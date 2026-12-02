const { estimateArmPose } = require('./arm-protocol');

const PALETTE = {
  bg: '#13171e',
  grid: 'rgba(148, 163, 184, 0.08)',
  rail: '#242c38',
  railActive: '#38bdf8',
  armPrimary: '#e2e8f0',
  armSecondary: '#38bdf8',
  accent: '#ff5a1f',
  online: '#2dd4bf',
  offline: '#f59e0b',
  label: '#94a3b8',
  value: '#eef3f8',
  jointFill: '#0f1318'
};

const LABEL_FONT = '600 11px -apple-system, BlinkMacSystemFont, sans-serif';
const VALUE_FONT = '700 12px -apple-system, BlinkMacSystemFont, sans-serif';

function drawArmViewport(ctx, width, height, values, options) {
  if (!ctx || !width || !height) return null;
  const pose = estimateArmPose(values);
  const connected = Boolean(options && options.connected);
  const accentColor = connected ? PALETTE.online : PALETTE.offline;

  ctx.clearRect(0, 0, width, height);

  // Background fill
  ctx.fillStyle = PALETTE.bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle engineering grid
  const step = 18;
  ctx.strokeStyle = PALETTE.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = step; x < width; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = step; y < height; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  const splitX = Math.round(width * 0.62);
  const headerBand = 24;

  // Vertical divider between side view and top-down yaw dial
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(splitX, 10);
  ctx.lineTo(splitX, height - 10);
  ctx.stroke();

  // --- LEFT: Side elevation + linear rail ---
  const railY = height - 14;
  const baseY = railY - 12;
  const jawLen = 10;
  // Reserve 24px top header band so upright origin pose never collides with "SIDE · B/C/LIN"
  const verticalBudget = Math.max(24, baseY - headerBand - jawLen - 4);
  const scale = Math.min(verticalBudget / 1.85, (splitX - 54) / 2.25);
  // Reserve horizontal reach margin at right end of rail so LIN=1500 + B=80° + C=55° never enters yaw dial
  const maxArmReachPx = Math.ceil(1.72 * scale + jawLen + 6);
  const railLeft = 16;
  const railRight = Math.max(railLeft + 44, splitX - 16 - maxArmReachPx);
  const railSpan = Math.max(20, railRight - railLeft);
  const carriageX = railLeft + 14 + pose.linearRatio * Math.max(10, railSpan - 28);

  const baseX = carriageX;
  const elbowX = baseX + pose.elbow.x * scale;
  const elbowY = baseY - pose.elbow.y * scale;
  const tipX = baseX + pose.tip.x * scale;
  const tipY = baseY - pose.tip.y * scale;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, splitX - 2, height);
  ctx.clip();

  // Linear rail track
  ctx.strokeStyle = PALETTE.rail;
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(railLeft, railY);
  ctx.lineTo(railRight, railY);
  ctx.stroke();

  // Active linear travel highlight
  ctx.strokeStyle = PALETTE.railActive;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(railLeft, railY);
  ctx.lineTo(carriageX, railY);
  ctx.stroke();

  // Base carriage block
  ctx.fillStyle = '#293241';
  ctx.fillRect(carriageX - 13, railY - 12, 26, 12);
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(carriageX - 13, railY - 12, 26, 12);

  // B-axis upper link
  ctx.strokeStyle = PALETTE.armPrimary;
  ctx.lineWidth = 5.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.lineTo(elbowX, elbowY);
  ctx.stroke();

  // C-axis forearm link
  ctx.strokeStyle = PALETTE.armSecondary;
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.moveTo(elbowX, elbowY);
  ctx.lineTo(tipX, tipY);
  ctx.stroke();

  // Gripper jaws at tip
  const linkAngle = Math.atan2(tipY - elbowY, tipX - elbowX);
  const spread = 0.16 + pose.gripperRatio * 0.55;
  ctx.strokeStyle = PALETTE.accent;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX + Math.cos(linkAngle - spread) * jawLen, tipY + Math.sin(linkAngle - spread) * jawLen);
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX + Math.cos(linkAngle + spread) * jawLen, tipY + Math.sin(linkAngle + spread) * jawLen);
  ctx.stroke();

  // Joint pivots
  drawJoint(ctx, baseX, baseY, 4.8, accentColor);
  drawJoint(ctx, elbowX, elbowY, 4.2, PALETTE.armSecondary);
  drawJoint(ctx, tipX, tipY, 3.2, PALETTE.accent);

  ctx.restore();

  // --- RIGHT: Top-down rotation yaw compass (0..180 deg) ---
  const dialCx = splitX + (width - splitX) / 2;
  const dialRadius = Math.max(20, Math.min((width - splitX) * 0.34, (height - headerBand - 24) * 0.62));
  const dialCy = Math.round(headerBand + dialRadius + 10);

  // Semicircle range arc (0° left to 180° right, 90° top)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(dialCx, dialCy, dialRadius, Math.PI, 0, false);
  ctx.stroke();

  // Center 90° tick
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(dialCx, dialCy - dialRadius - 4);
  ctx.lineTo(dialCx, dialCy - dialRadius + 4);
  ctx.stroke();

  // Active sweep from 0° to current rotation
  const currentAngle = Math.PI + (pose.rotation / 180) * Math.PI;
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(dialCx, dialCy, dialRadius, Math.PI, currentAngle, false);
  ctx.stroke();

  // Yaw pointer
  const pointerX = dialCx + Math.cos(currentAngle) * (dialRadius - 2);
  const pointerY = dialCy + Math.sin(currentAngle) * (dialRadius - 2);
  ctx.strokeStyle = PALETTE.accent;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(dialCx, dialCy);
  ctx.lineTo(pointerX, pointerY);
  ctx.stroke();

  drawJoint(ctx, dialCx, dialCy, 3.8, accentColor);

  // Crisp high-contrast telemetry labels
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = PALETTE.label;
  ctx.font = LABEL_FONT;
  ctx.fillText('SIDE · B/C/LIN', 12, 13);
  ctx.fillText('YAW 0-180', splitX + 10, 13);

  ctx.fillStyle = PALETTE.value;
  ctx.font = VALUE_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${pose.rotation}°`, dialCx, Math.min(height - 10, dialCy + 16));
  ctx.textAlign = 'left';

  return Object.assign({}, pose, {
    viewport: {
      splitX,
      headerBand,
      railLeft,
      railRight,
      baseX,
      baseY,
      elbowX,
      elbowY,
      tipX,
      tipY,
      jawLen,
      dialCx,
      dialCy,
      dialRadius
    }
  });
}

function drawJoint(ctx, x, y, radius, ringColor) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.jointFill;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = ringColor;
  ctx.stroke();
}

module.exports = {
  drawArmViewport
};
