function createMetalModeView({ size, axes, angles, openAxis, freeRotation = false, dimensions, vectors, markers,
  currentLines = () => [], initialPhase }) {
  const canvas = document.getElementById('model');
  const ctx = canvas.getContext('2d');
  const play = document.getElementById('play');
  const styles = getComputedStyle(document.documentElement);
  const color = variable => styles.getPropertyValue(variable).trim();
  const fieldColors = { E: color('--electric'), H: color('--magnetic') };
  const fieldHighlights = { E: '#d8f1ff', H: '#ffe0e4' };
  const inCavity = openAxis === undefined;
  const muted = color('--muted');
  const accent = color('--accent');
  const marker = color('--marker');
  const phaseMarker = color('--phase-marker');
  const surfaceCurrent = color('--surface-current');
  const minZoom = 0.6;
  const maxZoom = 2;
  const zoomStep = 1.18;
  const tau = 2 * Math.PI;
  const horizontalSpan = Math.hypot(size[axes[0]], size[axes[1]]);
  const verticalSpan = Math.hypot(horizontalSpan, size[axes[2]]);
  const faces = [0, 1, 2].flatMap(axis => [0, size[axis]].map(offset => ({ axis, offset })));
  const pointers = new Map();
  let pinch = null;
  let trackpadZoom = null;
  let [yaw, elevation] = angles;
  let orientation = viewFromAngles();
  let zoom = 1;
  let width = 0;
  let height = 0;
  let phase = initialPhase();
  let frame = null;
  let lastTime = null;

  function path(points, stroke, lineWidth = 1, fill = null, closed = false) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    if (closed) ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }

  function arrow(from, to, stroke, lineWidth, head) {
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const length = Math.hypot(dx, dy);
    if (length < 1.5) return;
    const angle = Math.atan2(dy, dx);
    const tip = Math.min(head, length * 0.48);
    path([from, to], stroke, lineWidth);
    path([
      [to[0] - tip * Math.cos(angle - 0.53), to[1] - tip * Math.sin(angle - 0.53)],
      to,
      [to[0] - tip * Math.cos(angle + 0.53), to[1] - tip * Math.sin(angle + 0.53)]
    ], stroke, lineWidth);
  }

  function fieldArrow(from, to, field, compact) {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const length = Math.hypot(dx, dy);
    if (length < 1.5) return;

    const ux = dx / length;
    const uy = dy / length;
    const headLength = Math.min(compact ? 8 : 11, length * 0.45);
    const headWidth = headLength * 0.43;
    const shaftWidth = Math.min(compact ? 1.05 : 1.45, headWidth * 0.4);
    const neck = [to[0] - ux * headLength, to[1] - uy * headLength];
    const side = ([x, y], offset) => [x - uy * offset, y + ux * offset];
    const fill = ctx.createLinearGradient(...from, ...to);
    const tint = fieldColors[field];
    fill.addColorStop(0, `${tint}60`);
    fill.addColorStop(0.72, tint);
    fill.addColorStop(1, fieldHighlights[field]);

    path([
      side(from, shaftWidth * 0.45),
      side(neck, shaftWidth),
      side(neck, headWidth),
      to,
      side(neck, -headWidth),
      side(neck, -shaftWidth),
      side(from, -shaftWidth * 0.45)
    ], `${tint}28`, Math.min(2.6, headWidth), fill, true);
  }

  function label(text, x, y, fill = muted) {
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#101d32';
    ctx.lineWidth = 4;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  }

  function section(axis, offset) {
    const b = (axis + 1) % 3;
    const c = (axis + 2) % 3;
    return [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => {
      const point = [];
      point[axis] = offset;
      point[b] = u * size[b];
      point[c] = v * size[c];
      return point;
    });
  }

  function viewFromAngles() {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const tilt = Math.sin(elevation);
    const rise = Math.cos(elevation);
    const lateralSign = axes[1] === (axes[0] + 1) % 3 ? 1 : -1;
    // Each model axis expressed as screen-right, screen-down, and toward the viewer.
    return [
      [cos, tilt * sin, rise * sin],
      [lateralSign * sin, -lateralSign * tilt * cos, -lateralSign * rise * cos],
      [0, -rise, tilt]
    ];
  }

  function draw() {
    if (!width || !height) return;
    const centerX = width / 2;
    const centerY = height / 2;
    const compact = width < 520;
    const scale = zoom * Math.min(
      (width - (compact ? 64 : 128)) / (horizontalSpan + 0.6),
      (height - 90) / (verticalSpan + 0.45)
    );
    const [uAxis, vAxis, wAxis] = orientation;
    const camera = [];
    camera[axes[0]] = uAxis[2];
    camera[axes[1]] = vAxis[2];
    camera[axes[2]] = wAxis[2];
    const visible = ({ axis, offset }) => (offset ? camera[axis] : -camera[axis]) > 0;

    function project(point) {
      const [u, v, w] = axes.map(axis => point[axis] - size[axis] / 2);
      return [centerX + scale * (uAxis[0] * u + vAxis[0] * v + wAxis[0] * w),
        centerY + scale * (uAxis[1] * u + vAxis[1] * v + wAxis[1] * w)];
    }

    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const face of faces) {
      const { axis, offset } = face;
      const points = section(axis, offset).map(project);
      const open = axis === openAxis;
      const near = visible(face);
      const fill = open ? null : near ? 'rgba(96, 136, 183, 0.13)' : 'rgba(75, 110, 151, 0.045)';
      path(points, open ? '#809fc2' : near ? '#657f9f' : '#3f5675', open ? 1.6 : 1, fill, true);
    }

    for (const { axis, offset, moving } of markers(phase)) {
      const tint = moving ? phaseMarker : marker;
      ctx.setLineDash([5, 4]);
      path(section(axis, offset).map(project), tint, 1.2, `${tint}12`, true);
      ctx.setLineDash([]);
    }

    const visibleWalls = faces.filter(face => face.axis !== openAxis && visible(face));
    const onWall = (point, { axis, offset }) => Math.abs(point[axis] - offset) < 1e-7;
    function strokeCurrent(points) {
      if (points.length < 2) return;
      const projected = points.map(project);
      path(projected, surfaceCurrent, compact ? 1.25 : 1.65);
      const mid = Math.floor((projected.length - 1) / 2);
      arrow(projected[Math.max(0, mid - 1)], projected[mid + 1], surfaceCurrent, 1.45, compact ? 4 : 5.5);
    }

    for (const { points, strength } of currentLines(phase)) {
      ctx.globalAlpha = 0.42 + 0.58 * Math.min(strength, 1);
      let run = [];
      for (let i = 1; i < points.length; i++) {
        const from = points[i - 1];
        const to = points[i];
        if (visibleWalls.some(wall => onWall(from, wall) && onWall(to, wall))) {
          if (!run.length) run.push(from);
          run.push(to);
        } else {
          strokeCurrent(run);
          run = [];
        }
      }
      strokeCurrent(run);
    }
    ctx.globalAlpha = 1;

    const depth = ({ at }) => at.reduce((sum, value, axis) => sum + value * camera[axis], 0);
    const samples = vectors(phase).sort((a, b) => depth(a) - depth(b));
    const factor = inCavity ? 0.82 : 0.55;
    for (const { at, vector, field } of samples) {
      const strength = Math.hypot(...vector);
      if (strength < 0.015) continue;
      const start = at.map((value, axis) => value - factor * vector[axis] / 2);
      const end = at.map((value, axis) => value + factor * vector[axis] / 2);
      ctx.globalAlpha = 0.47 + 0.53 * Math.min(strength, 1);
      fieldArrow(project(start), project(end), field, compact);
    }
    ctx.globalAlpha = 1;

    for (const { start, end, caption, shortCaption, nudge, direction, outward } of dimensions) {
      const a = project(start);
      const b = project(end);
      let [labelX, labelY] = nudge;
      if (direction) {
        arrow(a, b, accent, 1.65, 8);
      } else {
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (length < 2) continue;
        path([a, b], muted, 1);
        const nx = (a[1] - b[1]) / length;
        const ny = (b[0] - a[0]) / length;
        for (const [x, y] of [a, b]) path([[x + 3.75 * nx, y + 3.75 * ny], [x - 3.75 * nx, y - 3.75 * ny]], muted);
        if (outward) {
          const [x, y] = project(start.map((value, axis) => value + outward[axis]));
          const component = (x - a[0]) * nx + (y - a[1]) * ny;
          const side = Math.max(-1, Math.min(1, component / (0.3 * scale)));
          const offset = Math.hypot(...nudge) * side;
          labelX = nx * offset;
          labelY = ny * offset;
        }
      }
      label(compact && shortCaption ? shortCaption : caption,
        (a[0] + b[0]) / 2 + labelX, (a[1] + b[1]) / 2 + labelY,
        direction ? accent : muted);
    }

    const origin = [width - 50, 46];
    const [ox, oy] = origin;
    for (const [i, [dx, dy]] of orientation.entries()) {
      const length = Math.hypot(dx, dy);
      if (length < 0.12) continue;
      arrow(origin, [ox + 27 * dx, oy + 27 * dy], muted, 1.25, 6);
      label('xyz'[axes[i]], ox + (27 + 9 / length) * dx, oy + (27 + 9 / length) * dy);
    }
  }

  function pause() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    lastTime = null;
    play.textContent = '播放';
  }

  function advance(time) {
    if (lastTime !== null) phase = (phase + Math.min(50, time - lastTime) * tau / 3600) % tau;
    lastTime = time;
    draw();
    frame = requestAnimationFrame(advance);
  }

  function setZoom(value) {
    zoom = Math.max(minZoom, Math.min(maxZoom, value));
    draw();
  }

  function rotate(horizontal, vertical) {
    if (freeRotation) {
      const cosHorizontal = Math.cos(horizontal);
      const sinHorizontal = Math.sin(horizontal);
      const cosVertical = Math.cos(vertical);
      const sinVertical = Math.sin(vertical);
      // Apply each drag in screen coordinates, even after the model turns upside down.
      orientation = orientation.map(([x, y, z]) => {
        const right = x * cosHorizontal + z * sinHorizontal;
        const depth = z * cosHorizontal - x * sinHorizontal;
        return [right, y * cosVertical + depth * sinVertical, depth * cosVertical - y * sinVertical];
      });
    } else {
      yaw = (yaw - horizontal) % tau;
      elevation = Math.max(0.15, Math.min(1.27, elevation + vertical));
      orientation = viewFromAngles();
    }
    draw();
  }

  play.addEventListener('click', () => {
    if (frame !== null) {
      pause();
    } else {
      play.textContent = '暂停';
      frame = requestAnimationFrame(advance);
    }
  });
  document.getElementById('reset').addEventListener('click', () => {
    pause();
    [yaw, elevation] = angles;
    orientation = viewFromAngles();
    phase = initialPhase();
    pointers.clear();
    pinch = null;
    trackpadZoom = null;
    setZoom(1);
  });
  function pointerDistance() {
    const [first, second] = pointers.values();
    return Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    if (pointers.size &&
        (event.pointerType !== 'touch' || pointers.values().next().value.pointerType !== 'touch')) return;
    pointers.set(event.pointerId, event);
    canvas.setPointerCapture(event.pointerId);
    if (pointers.size === 2) pinch = { distance: Math.max(1, pointerDistance()), zoom };
  });
  canvas.addEventListener('pointermove', event => {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    pointers.set(event.pointerId, event);
    if (pinch) {
      setZoom(pinch.zoom * pointerDistance() / pinch.distance);
    } else {
      const sensitivity = Math.PI / Math.max(1, Math.min(width, height));
      rotate((event.clientX - last.clientX) * sensitivity, (event.clientY - last.clientY) * sensitivity);
    }
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, event => {
      if (pointers.delete(event.pointerId)) pinch = null;
    });
  }
  canvas.addEventListener('wheel', event => {
    const mode = event.deltaMode;
    if (!event.deltaY) return;
    event.preventDefault();
    if (pinch || trackpadZoom !== null) return;
    const unit = mode === 1 ? 16 : mode === 2 ? height : 1;
    setZoom(zoom * Math.exp(-event.deltaY * unit * (event.ctrlKey ? 0.01 : 0.002)));
  }, { passive: false });
  canvas.addEventListener('gesturestart', event => {
    event.preventDefault();
    if (!pointers.size) trackpadZoom = zoom;
  }, { passive: false });
  canvas.addEventListener('gesturechange', event => {
    event.preventDefault();
    if (trackpadZoom !== null && !pointers.size) setZoom(trackpadZoom * event.scale);
  }, { passive: false });
  canvas.addEventListener('gestureend', event => {
    event.preventDefault();
    trackpadZoom = null;
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const rotation = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0],
      ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] }[event.key];
    if (Array.isArray(rotation)) {
      event.preventDefault();
      rotate(...rotation);
    } else if (event.key === '+' || event.key === '=' || event.key === '-') {
      event.preventDefault();
      setZoom(event.key === '-' ? zoom / zoomStep : zoom * zoomStep);
    }
  });
  new ResizeObserver(([{ contentRect }]) => {
    ({ width, height } = contentRect);
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw();
  }).observe(canvas);

  return {
    draw,
    setPausedPhase(nextPhase) {
      if (frame === null) phase = nextPhase;
      draw();
    }
  };
}
