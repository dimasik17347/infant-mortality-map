'use strict';

(() => {
  const byId = id => document.getElementById(id);
  const canvas = byId('map');
  const context = canvas.getContext('2d');
  const data = window.mapData;
  if (!context || !data?.regions?.length) {
    byId('error').hidden = false;
    return;
  }

  const layerPicker = byId('layer');
  const regionPicker = byId('region-picker');
  const card = byId('region-card');
  const grid = new Path2D(data.graticule);
  const [left, top, right, bottom] = data.bounds;
  const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const signed = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const missingText = 'Нет данных';
  const regions = data.regions.map((region, index) => ({
    ...region,
    index,
    shape: new Path2D(region.path),
  }));
  const pointers = new Map();
  let width = 0;
  let height = 0;
  let density = 1;
  let fitScale = 1;
  let camera = { x: 0, y: 0, scale: 1 };
  let frame = 0;
  let activeIndex = data.layers.findIndex(layer => layer.period === '2020');
  let hovered = null;
  let pinned = null;
  let suppressTap = false;

  for (const [index, layer] of data.layers.entries()) {
    const label = layer.type === 'change' ? `Динамика ${layer.period}` : layer.period;
    layerPicker.add(new Option(label, index));
  }
  for (const region of [...regions].sort((a, b) => a.name.localeCompare(b.name, 'ru'))) {
    regionPicker.add(new Option(region.name, region.index));
  }

  function schedulePaint() {
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function paint() {
    frame = 0;
    if (!width || !height) return;
    context.setTransform(density, 0, 0, density, 0, 0);
    context.clearRect(0, 0, width, height);
    const { x, y, scale } = camera;

    context.translate(x, y);
    context.scale(scale, scale);
    context.lineJoin = 'bevel';
    context.strokeStyle = '#b7ccdf';
    context.lineWidth = 0.65 / scale;
    context.stroke(grid);
    const visible = [-x / scale, -y / scale, (width - x) / scale, (height - y) / scale];
    for (const region of regions) {
      const [minX, minY, maxX, maxY] = region.bounds;
      if (maxX < visible[0] || maxY < visible[1] || minX > visible[2] || minY > visible[3]) continue;
      context.fillStyle = region.symbol.fill;
      context.fill(region.shape, 'evenodd');
      context.strokeStyle = region.symbol.stroke;
      context.lineWidth = region.symbol.width * 96 / 25.4 / scale;
      context.stroke(region.shape);
    }

    const selected = pinned ?? hovered;
    if (selected) {
      context.fillStyle = selected.symbol.fill;
      context.fill(selected.shape, 'evenodd');
      context.strokeStyle = '#fcfcff';
      context.lineWidth = 3.2 / scale;
      context.stroke(selected.shape);
      context.strokeStyle = '#164578';
      context.lineWidth = 1.6 / scale;
      context.stroke(selected.shape);
    }
    const targetDistance = 112 / scale;
    const magnitude = 10 ** Math.floor(Math.log10(targetDistance));
    const distance = magnitude * ([5, 2, 1].find(step => step * magnitude <= targetDistance) ?? 1);
    byId('scale-label').textContent = `≈ ${number.format(distance)} км`;
    byId('scale-bar').style.width = `${distance * scale}px`;
  }

  function fit() {
    const padding = width < 540 ? 18 : 32;
    const topPadding = 61;
    fitScale = Math.min((width - 2 * padding) / (right - left), (height - topPadding - padding) / (bottom - top));
    camera = {
      x: (width - (left + right) * fitScale) / 2,
      y: (height + topPadding - padding - (top + bottom) * fitScale) / 2,
      scale: fitScale,
    };
    schedulePaint();
  }

  function resize() {
    const newWidth = canvas.clientWidth;
    const newHeight = canvas.clientHeight;
    if (!newWidth || !newHeight) return;
    density = Math.min(window.devicePixelRatio || 1, 2);
    width = newWidth;
    height = newHeight;
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    fit();
  }

  function zoom(factor, x = width / 2, y = height / 2) {
    const next = Math.min(fitScale * 32, Math.max(fitScale * .65, camera.scale * factor));
    const ratio = next / camera.scale;
    camera.x = x - (x - camera.x) * ratio;
    camera.y = y - (y - camera.y) * ratio;
    camera.scale = next;
    setHover(null);
    schedulePaint();
  }

  function setLayer(index) {
    activeIndex = index;
    layerPicker.value = index;
    const layer = data.layers[index];
    const isChange = layer.type === 'change';
    byId('layer-description').textContent = isChange
      ? 'Относительное изменение к началу периода, %'
      : 'Умершие до одного года на 1 000 родившихся живыми';
    byId('legend-caption').textContent = isChange ? `Изменение за ${layer.period}, %` : `${layer.period} год, ‰`;
    byId('legend-rounding').hidden = !isChange;

    for (const region of regions) {
      const value = region.values[index];
      region.symbol = value === null
        ? layer.missing
        : layer.classes.find(({ low, max }) => (low === null || value > low) && (max === null || value <= max));
    }
    byId('legend').replaceChildren(...layer.classes.concat(layer.missing).map(symbol => {
      const item = document.createElement('li');
      const swatch = document.createElement('span');
      item.className = 'legend-entry';
      swatch.className = 'swatch';
      swatch.style.backgroundColor = symbol.fill;
      swatch.style.border = `1px solid ${symbol.stroke}`;
      swatch.setAttribute('aria-hidden', 'true');
      item.append(swatch, symbol.label);
      return item;
    }));
    renderCard();
    schedulePaint();
  }

  function cardRow(label, value, classNames = []) {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    row.classList.add('card-row', ...classNames);
    term.textContent = label;
    detail.textContent = value;
    row.append(term, detail);
    return row;
  }

  function renderCard() {
    const region = pinned ?? hovered;
    card.hidden = !region;
    if (!region) return;
    card.classList.toggle('preview', !pinned);
    byId('close-card').hidden = !pinned;
    byId('region-name').textContent = region.name;
    const rates = [];
    const changes = [];
    for (const [index, layer] of data.layers.entries()) {
      const value = region.values[index];
      const classes = activeIndex === index ? ['active'] : [];
      const change = layer.type === 'change';
      if (change && value < 0) classes.push('down');
      if (change && value > 0) classes.push('up');
      const label = value === null ? missingText : (change ? signed : number).format(value);
      (change ? changes : rates).push(cardRow(layer.period, label, classes));
    }
    byId('rates').replaceChildren(...rates);
    byId('changes').replaceChildren(...changes);
    byId('area').replaceChildren(cardRow('Площадь по карте', `${number.format(region.area)} км²`));
  }

  function localPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function findRegion(point) {
    const x = (point.x - camera.x) / camera.scale;
    const y = (point.y - camera.y) / camera.scale;
    context.save();
    context.resetTransform();
    const region = regions.findLast(region => {
      const [left, top, right, bottom] = region.bounds;
      return x >= left && x <= right && y >= top && y <= bottom && context.isPointInPath(region.shape, x, y, 'evenodd');
    });
    context.restore();
    return region ?? null;
  }

  function setHover(region, point) {
    canvas.classList.toggle('over-region', Boolean(region));
    if (pinned) return;
    if (point) card.classList.toggle('card-left', width >= 600 && point.x > width / 2);
    if (hovered === region) return;
    hovered = region;
    renderCard();
    schedulePaint();
  }

  function pin(region) {
    pinned = region;
    hovered = null;
    regionPicker.value = region ? String(region.index) : '';
    byId('selection-status').textContent = region ? `Открыта карточка «${region.name}»` : 'Карточка закрыта';
    renderCard();
    schedulePaint();
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const point = localPoint(event);
    if (pointers.size === 0) suppressTap = false;
    if (pointers.size > 0) suppressTap = true;
    pointers.set(event.pointerId, { ...point, startX: point.x, startY: point.y });
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener('pointermove', event => {
    const point = localPoint(event);
    const previous = pointers.get(event.pointerId);
    if (!previous) {
      if (!pointers.size && event.pointerType !== 'touch') setHover(findRegion(point), point);
      return;
    }
    if (!suppressTap && Math.hypot(point.x - previous.startX, point.y - previous.startY) > 5) suppressTap = true;
    if (!suppressTap) return;
    const partner = [...pointers.entries()].find(([id]) => id !== event.pointerId)?.[1];
    const dx = point.x - previous.x;
    const dy = point.y - previous.y;
    if (partner) {
      const oldDistance = Math.hypot(previous.x - partner.x, previous.y - partner.y);
      const newDistance = Math.hypot(point.x - partner.x, point.y - partner.y);
      if (oldDistance > 0) zoom(newDistance / oldDistance, (previous.x + partner.x) / 2, (previous.y + partner.y) / 2);
      camera.x += dx / 2;
      camera.y += dy / 2;
    } else {
      camera.x += dx;
      camera.y += dy;
    }
    pointers.set(event.pointerId, { ...previous, ...point });
    canvas.classList.add('dragging');
    setHover(null);
    schedulePaint();
  });

  function releasePointer(event) {
    if (!pointers.delete(event.pointerId)) return;
    if (!pointers.size) canvas.classList.remove('dragging');
    if (event.type !== 'pointerup' || suppressTap) return;
    const point = localPoint(event);
    const region = findRegion(point);
    card.classList.toggle('card-left', width >= 600 && point.x > width / 2);
    pin(region);
  }
  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);
  canvas.addEventListener('lostpointercapture', releasePointer);
  canvas.addEventListener('pointerleave', () => setHover(null));
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    const point = localPoint(event);
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
    zoom(Math.exp(-Math.max(-180, Math.min(180, delta)) * .0024), point.x, point.y);
  }, { passive: false });

  canvas.addEventListener('keydown', event => {
    const movement = { ArrowLeft: [54, 0], ArrowRight: [-54, 0], ArrowUp: [0, 54], ArrowDown: [0, -54] }[event.key];
    if (movement) {
      event.preventDefault();
      camera.x += movement[0];
      camera.y += movement[1];
      schedulePaint();
    } else if (event.key === '+' || event.key === '=' || event.key === '-') {
      event.preventDefault();
      zoom(event.key === '-' ? 1 / 1.5 : 1.5);
    } else if (event.key === 'Home') {
      event.preventDefault();
      reset();
    }
  });

  function reset() {
    pin(null);
    canvas.classList.remove('over-region');
    fit();
  }
  byId('zoom-in').addEventListener('click', () => zoom(1.5));
  byId('zoom-out').addEventListener('click', () => zoom(1 / 1.5));
  byId('reset-view').addEventListener('click', reset);
  byId('close-card').addEventListener('click', () => {
    pin(null);
    canvas.focus({ preventScroll: true });
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && pinned) pin(null);
  });
  regionPicker.addEventListener('change', () => {
    const region = regionPicker.value === '' ? null : regions[Number(regionPicker.value)];
    if (region) {
      fit();
      const [minX, minY, maxX, maxY] = region.bounds;
      card.classList.toggle('card-left', width >= 600 && (minX + maxX) / 2 * camera.scale + camera.x > width / 2);
    }
    pin(region);
    if (region && width < 760) canvas.scrollIntoView({ block: 'center' });
  });
  layerPicker.addEventListener('change', () => setLayer(Number(layerPicker.value)));

  setLayer(activeIndex);
  new ResizeObserver(resize).observe(canvas);
  resize();
})();
