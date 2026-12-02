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
  muted: '#64748b',
  jointFill: '#0f1318'
};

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

  // Vertical divider between side view and top-down yaw dial
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(splitX, 12);
  ctx.lineTo(splitX, height - 12);
  ctx.stroke();

  // --- LEFT: Side elevation + linear rail ---
  const railLeft = 18;
  const railRight = splitX - 18;
  const railY = height - 20;
  const railSpan = Math.max(20, railRight - railLeft);
  const carriageX = railLeft + 14 + pose.linearRatio * Math.max(10, railSpan - 28);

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

  // Kinematics scale for side view
  const scale = Math.min((height - 54) / 1.95, (splitX - 54) / 2.2);
  const baseX = carriageX;
  const baseY = railY - 12;
  const elbowX = baseX + pose.elbow.x * scale;
  const elbowY = baseY - pose.elbow.y * scale;
  const tipX = baseX + pose.tip.x * scale;
  const tipY = baseY - pose.tip.y * scale;

  // B-axis upper link
  ctx.strokeStyle = PALETTE.armPrimary;
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.lineTo(elbowX, elbowY);
  ctx.stroke();

  // C-axis forearm link
  ctx.strokeStyle = PALETTE.armSecondary;
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(elbowX, elbowY);
  ctx.lineTo(tipX, tipY);
  ctx.stroke();

  // Gripper jaws at tip
  const linkAngle = Math.atan2(tipY - elbowY, tipX - elbowX);
  const spread = 0.16 + pose.gripperRatio * 0.55;
  const jawLen = 11;
  ctx.strokeStyle = PALETTE.accent;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX + Math.cos(linkAngle - spread) * jawLen, tipY + Math.sin(linkAngle - spread) * jawLen);
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX + Math.cos(linkAngle + spread) * jawLen, tipY + Math.sin(linkAngle + spread) * jawLen);
  ctx.stroke();

  // Joint pivots
  drawJoint(ctx, baseX, baseY, 5, accentColor);
  drawJoint(ctx, elbowX, elbowY, 4.5, PALETTE.armSecondary);
  drawJoint(ctx, tipX, tipY, 3.5, PALETTE.accent);

  // --- RIGHT: Top-down rotation yaw compass (0..180 deg) ---
  const dialCx = splitX + (width - splitX) / 2;
  const dialCy = Math.round(height * 0.56);
  const dialRadius = Math.max(24, Math.min((width - splitX) * 0.36, height * 0.34));

  // Semicircle range arc (0° left to 180° right, 90° top)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(dialCx, dialCy, dialRadius, Math.PI, 0, false);
  ctx.stroke();

  // Center 90° tick
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(dialCx, dialCy - dialRadius - 5);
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

  drawJoint(ctx, dialCx, dialCy, 4, accentColor);

  // Minimal telemetry labels
  ctx.fillStyle = PALETTE.muted;
  ctx.font = '10px monospace';
  ctx.fillText('SIDE · B/C/LIN', 12, 16);
  ctx.fillText('YAW 0-180', splitX + 10, 16);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(`${pose.rotation}DEG`, dialCx - 18, dialCy + 20);

  return pose;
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
