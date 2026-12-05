/**
 * 서울·경기 구/시별 실거래가 3D 인터랙티브 지도 엔진 (HTML5 Canvas 3D Projection)
 * - 외부 라이브러리/API 키 없이 67개 구/시 폴리곤을 실거래가 높이의 3D 기둥으로 렌더링
 * - 마우스 드래그 회전(Yaw/Pitch), 휠 줌, 클릭 선택, 호버 툴팁, 구 이름+가격 3D 플로팅 라벨 지원
 */

import { formatKoreanWon } from './chart.js';

const COLOR_STOPS = [
  [0.0, [30, 64, 128]],   // 딥 블루 (저가)
  [0.22, [14, 116, 144]], // 틸
  [0.45, [16, 163, 127]], // 에메랄드
  [0.68, [234, 154, 34]], // 앰버
  [0.86, [234, 88, 52]],  // 코랄
  [1.0, [190, 24, 93]]    // 크림슨 (고가)
];

function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function priceToColor(t, shade = 1) {
  const clamped = Math.max(0, Math.min(1, t));
  let lo = COLOR_STOPS[0];
  let hi = COLOR_STOPS[COLOR_STOPS.length - 1];
  for (let i = 0; i < COLOR_STOPS.length - 1; i++) {
    if (clamped >= COLOR_STOPS[i][0] && clamped <= COLOR_STOPS[i + 1][0]) {
      lo = COLOR_STOPS[i];
      hi = COLOR_STOPS[i + 1];
      break;
    }
  }
  const span = Math.max(0.0001, hi[0] - lo[0]);
  const f = (clamped - lo[0]) / span;
  const r = Math.min(255, Math.max(0, Math.round(lerp(lo[1][0], hi[1][0], f) * shade)));
  const g = Math.min(255, Math.max(0, Math.round(lerp(lo[1][1], hi[1][1], f) * shade)));
  const b = Math.min(255, Math.max(0, Math.round(lerp(lo[1][2], hi[1][2], f) * shade)));
  return `rgb(${r},${g},${b})`;
}

export function shortPriceLabel(won, metric) {
  if (!won || won <= 0) return '-';
  if (metric === 'pyeongPrice') {
    return `${Math.round(won / 10000).toLocaleString('ko-KR')}만`;
  }
  const eok = won / 1e8;
  return eok >= 10 ? `${eok.toFixed(1)}억` : `${eok.toFixed(2)}억`;
}

function pointInPoly(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1];
    const xj = pts[j][0], yj = pts[j][1];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export class Capital3DMap {
  constructor(canvas, tooltipEl, { onSelect } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tooltip = tooltipEl;
    this.onSelect = onSelect;

    this.allRegions = [];
    this.visibleRegions = [];
    this.stats = {};
    this.metric = 'avg84Price';
    this.filter = 'seoul'; // 'seoul' | 'gyeonggi' | 'all'
    this.selectedId = null;
    this.hoveredId = null;
    this.periodLabel = '';

    // 3D 카메라 상태 (현재값 & 목표값으로 부드러운 감쇠 애니메이션)
    this.cam = { yaw: -0.22, pitch: 0.82, zoom: 1.0, panX: 0, panY: 0 };
    this.target = { yaw: -0.22, pitch: 0.82, zoom: 1.0, panX: 0, panY: 0 };
    this.heights = new Map(); // regionId -> 현재 애니메이션 높이

    // 기준 투영 좌표 중심
    this.originLng = 126.98;
    this.originLat = 37.56;
    this.worldScale = 1.0;

    // 히트 테스트용 렌더링된 탑 폴리곤 캐시
    this.hitPolys = [];

    this.isDragging = false;
    this.dragMoved = false;
    this.dragStart = { x: 0, y: 0 };
    this.lastPtr = { x: 0, y: 0 };
    this.rafId = null;

    this._bindEvents();
    this._resize();
  }

  setData(regions, stats) {
    this.allRegions = regions || [];
    this.stats = stats || {};
    this._applyFilter(true);
  }

  setPeriodLabel(label) {
    this.periodLabel = label || '';
  }

  updateStats(stats) {
    this.stats = { ...this.stats, ...stats };
    this._scheduleFrame();
  }

  setFilter(filter) {
    this.filter = filter;
    this._applyFilter(true);
  }

  setMetric(metric) {
    this.metric = metric;
    this._scheduleFrame();
  }

  setSelected(regionId) {
    this.selectedId = regionId;
    this._scheduleFrame();
  }

  setCameraPreset(preset) {
    if (preset === 'top') {
      this.target.pitch = 1.48;
      this.target.yaw = 0;
    } else if (preset === '3d') {
      this.target.pitch = 0.8;
      this.target.yaw = -0.22;
    } else if (preset === 'reset') {
      this.target = { yaw: -0.22, pitch: 0.82, zoom: 1.0, panX: 0, panY: 0 };
    }
    this._scheduleFrame();
  }

  zoomBy(factor) {
    this.target.zoom = Math.max(0.55, Math.min(3.5, this.target.zoom * factor));
    this._scheduleFrame();
  }

  _applyFilter(resetCamera) {
    if (this.filter === 'seoul') {
      this.visibleRegions = this.allRegions.filter((r) => r.sido === 'seoul');
    } else if (this.filter === 'gyeonggi') {
      this.visibleRegions = this.allRegions.filter((r) => r.sido === 'gyeonggi');
    } else {
      this.visibleRegions = this.allRegions;
    }

    if (this.visibleRegions.length) {
      let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
      for (const r of this.visibleRegions) {
        for (const ring of r.rings) {
          for (const [lng, lat] of ring) {
            if (lng < minLng) minLng = lng;
            if (lng > maxLng) maxLng = lng;
            if (lat < minLat) minLat = lat;
            if (lat > maxLat) maxLat = lat;
          }
        }
      }
      this.originLng = (minLng + maxLng) / 2;
      this.originLat = (minLat + maxLat) / 2;
      const cosLat = Math.cos((this.originLat * Math.PI) / 180);
      const spanX = (maxLng - minLng) * cosLat;
      const spanY = maxLat - minLat;
      this.worldScale = 2.15 / Math.max(0.05, Math.max(spanX, spanY));
    }

    if (resetCamera) {
      this.target = {
        yaw: this.filter === 'seoul' ? -0.18 : -0.24,
        pitch: this.filter === 'seoul' ? 0.84 : 0.78,
        zoom: this.filter === 'seoul' ? 1.05 : 1.0,
        panX: 0,
        panY: 0
      };
    }
    this._scheduleFrame();
  }

  _toWorld(lng, lat) {
    const cosLat = Math.cos((this.originLat * Math.PI) / 180);
    const x = (lng - this.originLng) * cosLat * this.worldScale;
    const z = -(lat - this.originLat) * this.worldScale; // 북쪽이 -z (화면 위쪽)
    return [x, z];
  }

  _project(wx, wy, wz, W, H) {
    const { yaw, pitch, zoom, panX, panY } = this.cam;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);

    // Y축 회전 (수평 궤도)
    const rx = wx * cy - wz * sy;
    const rz = wx * sy + wz * cy;

    // X축 회전 (틸트)
    const py = wy * sp - rz * cp;
    const pz = wy * cp + rz * sp;

    // 원근 투영
    const camDist = 4.6;
    const depth = camDist - pz;
    const fov = Math.min(W, H) * 1.85 * zoom;
    const persp = fov / Math.max(0.6, depth);

    return {
      sx: W * 0.5 + panX + rx * persp,
      sy: H * 0.56 + panY - py * persp,
      depth
    };
  }

  _metricValue(regionId) {
    const st = this.stats[regionId];
    if (!st) return 0;
    if (st[this.metric] > 0) return st[this.metric];
    if (this.metric === 'avg59Price' && st.pyeongPrice > 0) return Math.round((st.pyeongPrice / 3.305785) * 59.9);
    if (this.metric === 'avg114Price' && st.pyeongPrice > 0) return Math.round((st.pyeongPrice / 3.305785) * 114.9);
    return st.avg84Price || st.avgPrice || 0;
  }

  _priceRange() {
    let min = Infinity, max = 0;
    for (const r of this.visibleRegions) {
      const v = this._metricValue(r.id);
      if (v > 0) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    if (!Number.isFinite(min) || max <= min) return { min: 0, max: 1 };
    return { min, max };
  }

  _resize() {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    if (!rect || rect.width < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.width = rect.width;
    this.height = rect.height;
    this._scheduleFrame();
  }

  _scheduleFrame() {
    if (this.rafId) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this._tick();
    });
  }

  _tick() {
    let needsMore = false;
    const ease = 0.16;
    for (const k of ['yaw', 'pitch', 'zoom', 'panX', 'panY']) {
      const diff = this.target[k] - this.cam[k];
      if (Math.abs(diff) > 0.0008) {
        this.cam[k] += diff * ease;
        needsMore = true;
      } else {
        this.cam[k] = this.target[k];
      }
    }

    const { min, max } = this._priceRange();
    const maxH = this.filter === 'seoul' ? 0.55 : 0.48;
    for (const r of this.visibleRegions) {
      const v = this._metricValue(r.id);
      const norm = v > 0 ? (v - min) / Math.max(1, max - min) : 0;
      const targetH = v > 0 ? 0.04 + Math.pow(norm, 1.15) * maxH : 0.015;
      const curH = this.heights.get(r.id) ?? 0.015;
      const diff = targetH - curH;
      if (Math.abs(diff) > 0.001) {
        this.heights.set(r.id, curH + diff * 0.18);
        needsMore = true;
      } else {
        this.heights.set(r.id, targetH);
      }
    }

    this._render(min, max);
    if (needsMore) this._scheduleFrame();
  }

  _render(minVal, maxVal) {
    const ctx = this.ctx;
    const W = this.width || 720;
    const H = this.height || 480;

    // 배경 그라데이션 (세련된 다크 네이비 3D 스테이지)
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.42, 40, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
    bg.addColorStop(0, '#16233d');
    bg.addColorStop(1, '#0b1220');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // 3D 바닥 그리드
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    const gridN = 8;
    const gridSpan = 1.6;
    for (let i = -gridN; i <= gridN; i++) {
      const g = (i / gridN) * gridSpan;
      const a1 = this._project(g, 0, -gridSpan, W, H);
      const a2 = this._project(g, 0, gridSpan, W, H);
      ctx.beginPath();
      ctx.moveTo(a1.sx, a1.sy);
      ctx.lineTo(a2.sx, a2.sy);
      ctx.stroke();

      const b1 = this._project(-gridSpan, 0, g, W, H);
      const b2 = this._project(gridSpan, 0, g, W, H);
      ctx.beginPath();
      ctx.moveTo(b1.sx, b1.sy);
      ctx.lineTo(b2.sx, b2.sy);
      ctx.stroke();
    }

    // 구/시별 깊이 정렬 (뒤 -> 앞, 바닥 중심 기준으로 정렬하여 높은 기둥의 앞뒤 왜곡 방지)
    const items = this.visibleRegions.map((r) => {
      const [cx, cz] = this._toWorld(r.center[0], r.center[1]);
      const h = this.heights.get(r.id) ?? 0.03;
      const baseProj = this._project(cx, 0, cz, W, H);
      const cProj = this._project(cx, h, cz, W, H);
      const val = this._metricValue(r.id);
      const norm = val > 0 ? (val - minVal) / Math.max(1, maxVal - minVal) : 0;
      return { r, cx, cz, h, baseDepth: baseProj.depth, cProj, val, norm };
    });

    items.sort((a, b) => b.baseDepth - a.baseDepth);
    this.hitPolys = [];

    // 3D 기둥(측면 + 상단면) 렌더링
    for (const item of items) {
      const { r, h, norm } = item;
      const isSelected = r.id === this.selectedId;
      const isHovered = r.id === this.hoveredId;
      const lift = isSelected ? 0.035 : isHovered ? 0.02 : 0;
      const topH = h + lift;

      for (const ring of r.rings) {
        const botPts = [];
        const topPts = [];
        for (let i = 0; i < ring.length; i++) {
          const [wx, wz] = this._toWorld(ring[i][0], ring[i][1]);
          botPts.push(this._project(wx, 0, wz, W, H));
          topPts.push(this._project(wx, topH, wz, W, H));
        }

        // 측면(Extruded Side Walls)
        for (let i = 0; i < ring.length - 1; i++) {
          const b0 = botPts[i], b1 = botPts[i + 1];
          const t0 = topPts[i], t1 = topPts[i + 1];
          // 화면상 방향성으로 음영 계산
          const dx = t1.sx - t0.sx;
          const shade = dx >= 0 ? 0.58 : 0.74;
          const boosted = isSelected ? shade * 1.18 : isHovered ? shade * 1.12 : shade;

          ctx.fillStyle = item.val > 0 ? priceToColor(norm, boosted) : 'rgba(51,65,85,0.65)';
          ctx.beginPath();
          ctx.moveTo(b0.sx, b0.sy);
          ctx.lineTo(b1.sx, b1.sy);
          ctx.lineTo(t1.sx, t1.sy);
          ctx.lineTo(t0.sx, t0.sy);
          ctx.closePath();
          ctx.fill();

          this.hitPolys.push({
            region: r,
            pts: [
              [b0.sx, b0.sy],
              [b1.sx, b1.sy],
              [t1.sx, t1.sy],
              [t0.sx, t0.sy]
            ]
          });
        }

        // 상단면(Top Face)
        const topShade = isSelected ? 1.24 : isHovered ? 1.16 : 1.04;
        ctx.fillStyle = item.val > 0 ? priceToColor(norm, topShade) : '#334155';
        ctx.beginPath();
        for (let i = 0; i < topPts.length; i++) {
          if (i === 0) ctx.moveTo(topPts[i].sx, topPts[i].sy);
          else ctx.lineTo(topPts[i].sx, topPts[i].sy);
        }
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = isSelected
          ? '#fef08a'
          : isHovered
          ? '#ffffff'
          : 'rgba(255, 255, 255, 0.35)';
        ctx.lineWidth = isSelected ? 2.4 : isHovered ? 1.8 : 0.9;
        ctx.stroke();

        this.hitPolys.push({
          region: r,
          pts: topPts.map((p) => [p.sx, p.sy])
        });
      }
    }

    // 3D 플로팅 라벨 (구 이름 + 가격) — 충돌 회피 오프셋 탐색 포함
    const labelCandidates = [...items].sort((a, b) => {
      if (a.r.id === this.selectedId) return -1;
      if (b.r.id === this.selectedId) return 1;
      if (a.r.id === this.hoveredId) return -1;
      if (b.r.id === this.hoveredId) return 1;
      if (this.filter === 'all' && a.r.sido !== b.r.sido) return a.r.sido === 'seoul' ? -1 : 1;
      return b.val - a.val;
    });

    const placedBoxes = [];
    const padX = this.filter === 'seoul' ? 1 : 2;
    const padY = this.filter === 'seoul' ? 1 : 2;
    const offsets = [
      [0, 0],
      [0, -18],
      [24, -10],
      [-24, -10],
      [0, 18],
      [28, 8],
      [-28, 8],
      [0, -32]
    ];

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const item of labelCandidates) {
      const { r, cProj, val } = item;
      const isSelected = r.id === this.selectedId;
      const isHovered = r.id === this.hoveredId;
      const anchorX = cProj.sx;
      const anchorY = cProj.sy - (isSelected ? 10 : 6);
      if (anchorX < 18 || anchorX > W - 18 || anchorY < 14 || anchorY > H - 14) continue;

      const nameTxt = r.shortName || r.name;
      const priceTxt = shortPriceLabel(val, this.metric);

      const fontSize = isSelected || isHovered ? 11.5 : this.filter === 'seoul' ? 10 : 9.5;
      ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif`;
      const w1 = ctx.measureText(nameTxt).width;
      ctx.font = `600 ${fontSize - 0.5}px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif`;
      const w2 = ctx.measureText(priceTxt).width;
      const boxW = Math.max(w1, w2) + 9;
      const boxH = fontSize * 2 + 6;

      let chosen = null;
      for (const [ox, oy] of offsets) {
        const sx = anchorX + ox;
        const sy = anchorY + oy;
        if (sx - boxW / 2 < 6 || sx + boxW / 2 > W - 6 || sy - boxH / 2 < 6 || sy + boxH / 2 > H - 6) {
          continue;
        }
        const rect = {
          x0: sx - boxW / 2 - padX,
          y0: sy - boxH / 2 - padY,
          x1: sx + boxW / 2 + padX,
          y1: sy + boxH / 2 + padY
        };
        if (
          isSelected ||
          isHovered ||
          !placedBoxes.some((b) => !(rect.x1 < b.x0 || rect.x0 > b.x1 || rect.y1 < b.y0 || rect.y0 > b.y1))
        ) {
          chosen = { sx, sy, ox, oy, rect };
          break;
        }
      }
      if (!chosen) continue;
      placedBoxes.push(chosen.rect);

      // 오프셋 이동된 라벨은 기둥 중심과 얇은 선으로 연결
      if (chosen.ox !== 0 || chosen.oy !== 0) {
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(anchorX, anchorY);
        ctx.lineTo(chosen.sx, chosen.sy);
        ctx.stroke();
      }

      // 반투명 라벨 알약 배경
      const rx = chosen.sx - boxW / 2;
      const ry = chosen.sy - boxH / 2;
      ctx.fillStyle = isSelected
        ? 'rgba(254, 240, 138, 0.96)'
        : isHovered
        ? 'rgba(255, 255, 255, 0.96)'
        : 'rgba(15, 23, 42, 0.78)';
      ctx.strokeStyle = isSelected
        ? '#f59e0b'
        : isHovered
        ? '#38bdf8'
        : 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = isSelected ? 1.5 : 0.8;

      ctx.beginPath();
      ctx.roundRect(rx, ry, boxW, boxH, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isSelected || isHovered ? '#0f172a' : '#f8fafc';
      ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif`;
      ctx.fillText(nameTxt, chosen.sx, chosen.sy - fontSize * 0.48);

      ctx.fillStyle = isSelected ? '#b45309' : isHovered ? '#0369a1' : '#93c5fd';
      ctx.font = `600 ${fontSize - 0.5}px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif`;
      ctx.fillText(priceTxt, chosen.sx, chosen.sy + fontSize * 0.55);
    }
  }

  _hitTest(mx, my) {
    // 앞쪽(나중에 그려진) 폴리곤부터 역순 검사
    for (let i = this.hitPolys.length - 1; i >= 0; i--) {
      if (pointInPoly(mx, my, this.hitPolys[i].pts)) {
        return this.hitPolys[i].region;
      }
    }
    return null;
  }

  _updateTooltip(region, clientX, clientY) {
    if (!this.tooltip) return;
    if (!region) {
      this.tooltip.hidden = true;
      return;
    }
    const st = this.stats[region.id];
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const periodTxt = st?.periodLabel || this.periodLabel;

    this.tooltip.innerHTML = `
      <div class="map3d-tt-title">${region.sido === 'seoul' ? '서울특별시' : '경기도'} ${region.name}</div>
      ${
        st && st.count > 0
          ? `${st.avg59Price ? `<div class="map3d-tt-row"><span>20평대 (59㎡)</span><strong>${formatKoreanWon(st.avg59Price)}</strong></div>` : ''}
             <div class="map3d-tt-row"><span>30평대 (84㎡)</span><strong>${formatKoreanWon(st.avg84Price)}</strong></div>
             ${st.avg114Price ? `<div class="map3d-tt-row"><span>40평대 (114㎡)</span><strong>${formatKoreanWon(st.avg114Price)}</strong></div>` : ''}
             <div class="map3d-tt-row"><span>전체 거래 평균</span><strong>${formatKoreanWon(st.avgPrice)}</strong></div>
             <div class="map3d-tt-row"><span>평당 단가</span><strong>${Math.round(st.pyeongPrice / 10000).toLocaleString('ko-KR')}만원/평</strong></div>
             <div class="map3d-tt-row"><span>최근 거래건수</span><strong>${st.count.toLocaleString('ko-KR')}건</strong></div>
             ${periodTxt ? `<div class="map3d-tt-row"><span>집계 기준</span><strong>${periodTxt}</strong></div>` : ''}`
          : '<div class="map3d-tt-row"><span>최근 거래 데이터 없음</span></div>'
      }
      <div class="map3d-tt-hint">클릭하여 3·5·10년 추이 보기</div>
    `;
    this.tooltip.hidden = false;

    const tw = this.tooltip.offsetWidth || 210;
    const th = this.tooltip.offsetHeight || 110;
    const left = x + 16 + tw > rect.width ? Math.max(8, x - tw - 14) : x + 16;
    const top = Math.max(8, Math.min(rect.height - th - 8, y - 16));
    this.tooltip.style.left = `${left}px`;
    this.tooltip.style.top = `${top}px`;
  }

  _bindEvents() {
    window.addEventListener('resize', () => this._resize());

    this.canvas.addEventListener('pointerdown', (e) => {
      this.isDragging = true;
      this.dragMoved = false;
      this.dragStart = { x: e.clientX, y: e.clientY };
      this.lastPtr = { x: e.clientX, y: e.clientY };
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      if (this.isDragging) {
        const dx = e.clientX - this.lastPtr.x;
        const dy = e.clientY - this.lastPtr.y;
        if (Math.hypot(e.clientX - this.dragStart.x, e.clientY - this.dragStart.y) > 4) {
          this.dragMoved = true;
        }
        if (e.shiftKey || e.buttons === 2) {
          this.target.panX += dx;
          this.target.panY += dy;
        } else {
          this.target.yaw += dx * 0.008;
          this.target.pitch = Math.max(0.32, Math.min(1.5, this.target.pitch + dy * 0.007));
        }
        this.lastPtr = { x: e.clientX, y: e.clientY };
        if (this.tooltip) this.tooltip.hidden = true;
        this._scheduleFrame();
        return;
      }

      const hit = this._hitTest(mx, my);
      const nextId = hit ? hit.id : null;
      this.canvas.style.cursor = hit ? 'pointer' : 'grab';
      if (nextId !== this.hoveredId) {
        this.hoveredId = nextId;
        this._scheduleFrame();
      }
      this._updateTooltip(hit, e.clientX, e.clientY);
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (this.isDragging && !this.dragMoved) {
        const rect = this.canvas.getBoundingClientRect();
        const hit = this._hitTest(e.clientX - rect.left, e.clientY - rect.top);
        if (hit) {
          this.selectedId = hit.id;
          this._scheduleFrame();
          if (this.onSelect) this.onSelect(hit);
        }
      }
      this.isDragging = false;
    });

    this.canvas.addEventListener('pointerleave', () => {
      this.isDragging = false;
      if (this.hoveredId) {
        this.hoveredId = null;
        this._scheduleFrame();
      }
      if (this.tooltip) this.tooltip.hidden = true;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        this.zoomBy(factor);
      },
      { passive: false }
    );
  }
}
