/**
 * 구/시별 3·5·10년 실거래가 추이 SVG 차트 (월평균 가격 꺾은선 + 월별 거래량 막대)
 */

import { formatKoreanWon, formatAxisShortKor } from './chart.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function niceTicks(minVal, maxVal, count = 4) {
  if (maxVal <= minVal) {
    const pad = Math.max(10_000_000, maxVal * 0.1 || 100_000_000);
    minVal = Math.max(0, minVal - pad);
    maxVal = maxVal + pad;
  }
  const range = maxVal - minVal;
  const raw = range / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const lo = Math.max(0, Math.floor(minVal / step) * step);
  const hi = Math.ceil(maxVal / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step * 0.01; v += step) ticks.push(Math.round(v));
  return { min: lo, max: hi, ticks };
}

export class RegionTrendChart {
  constructor(stageEl, svgElNode, tooltipEl) {
    this.stage = stageEl;
    this.svg = svgElNode;
    this.tooltip = tooltipEl;
    this.lastArgs = null;
    window.addEventListener('resize', () => {
      if (this.lastArgs) this.render(...this.lastArgs);
    });
  }

  render(monthly, metric = 'avg84Price', years = 3) {
    this.lastArgs = [monthly, metric, years];
    this.svg.innerHTML = '';
    if (this.tooltip) this.tooltip.hidden = true;

    const rows = (monthly || []).filter((m) => m && m.count > 0 && (m[metric] || 0) > 0);
    if (!rows.length) {
      const rect = this.svg.getBoundingClientRect();
      const w = Math.max(300, rect.width || 720);
      const h = Math.max(240, rect.height || 320);
      this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      const txt = svgEl('text', {
        x: w / 2,
        y: h / 2,
        'text-anchor': 'middle',
        fill: 'hsl(215, 14%, 52%)',
        'font-size': '14'
      });
      txt.textContent = '조회된 실거래가 추이 데이터가 없습니다.';
      this.svg.appendChild(txt);
      return;
    }

    const rect = this.svg.getBoundingClientRect();
    const width = Math.max(300, rect.width || 720);
    const height = Math.max(260, rect.height || 340);
    this.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

    const pad = { top: 24, right: 20, bottom: 42, left: 66 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const vals = rows.map((r) => r[metric]);
    const scale = niceTicks(Math.min(...vals) * 0.94, Math.max(...vals) * 1.04, 4);
    const maxCnt = Math.max(...rows.map((r) => r.count), 1);

    const xOf = (idx) =>
      rows.length === 1 ? pad.left + plotW / 2 : pad.left + (idx / (rows.length - 1)) * plotW;
    const yOf = (v) => pad.top + plotH - ((v - scale.min) / Math.max(1, scale.max - scale.min)) * plotH;

    // Defs (Area gradient)
    const defs = svgEl('defs');
    const grad = svgEl('linearGradient', { id: 'reg-area-grad', x1: '0', y1: '0', x2: '0', y2: '1' });
    grad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': 'hsl(217, 91%, 54%)', 'stop-opacity': '0.24' }));
    grad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': 'hsl(217, 91%, 54%)', 'stop-opacity': '0.01' }));
    defs.appendChild(grad);
    this.svg.appendChild(defs);

    // Y축 & 격자
    const grid = svgEl('g');
    for (const tick of scale.ticks) {
      const y = yOf(tick);
      grid.appendChild(
        svgEl('line', {
          x1: pad.left,
          x2: width - pad.right,
          y1: y,
          y2: y,
          stroke: 'hsl(214, 20%, 90%)',
          'stroke-dasharray': '3 3'
        })
      );
      const lb = svgEl('text', {
        x: pad.left - 10,
        y: y + 4,
        'text-anchor': 'end',
        fill: 'hsl(215, 14%, 48%)',
        'font-size': '11.5',
        'font-weight': '500'
      });
      lb.textContent =
        metric === 'pyeongPrice'
          ? `${Math.round(tick / 10000).toLocaleString('ko-KR')}만`
          : formatAxisShortKor(tick);
      grid.appendChild(lb);
    }
    this.svg.appendChild(grid);

    // 하단 거래량 막대 (전체 높이의 24% 이내)
    const barGroup = svgEl('g');
    const barW = Math.max(2, Math.min(14, (plotW / Math.max(1, rows.length)) * 0.6));
    rows.forEach((r, idx) => {
      const bh = (r.count / maxCnt) * (plotH * 0.24);
      const x = xOf(idx) - barW / 2;
      const y = pad.top + plotH - bh;
      barGroup.appendChild(
        svgEl('rect', {
          x,
          y,
          width: barW,
          height: Math.max(1, bh),
          rx: '1.5',
          fill: 'rgba(148, 163, 184, 0.34)'
        })
      );
    });
    this.svg.appendChild(barGroup);

    // X축 라벨
    const xg = svgEl('g');
    const maxLabels = Math.max(4, Math.floor(plotW / 62));
    const step = Math.max(1, Math.ceil(rows.length / maxLabels));
    rows.forEach((r, idx) => {
      const isLast = idx === rows.length - 1;
      if (!isLast && idx % step !== 0) return;
      if (!isLast && rows.length - 1 - idx < step * 0.5) return;
      const txt = svgEl('text', {
        x: xOf(idx),
        y: height - 14,
        'text-anchor': 'middle',
        fill: isLast ? 'hsl(220, 36%, 18%)' : 'hsl(215, 14%, 48%)',
        'font-size': '11.5',
        'font-weight': isLast ? '700' : '500'
      });
      txt.textContent = `${r.ym.slice(2, 4)}.${r.ym.slice(4, 6)}`;
      xg.appendChild(txt);
    });
    this.svg.appendChild(xg);

    // 면적 + 꺾은선
    const pts = rows.map((r, idx) => ({ x: xOf(idx), y: yOf(r[metric]), r }));
    if (pts.length >= 2) {
      const areaD =
        `M ${pts[0].x} ${pad.top + plotH} ` +
        pts.map((p) => `L ${p.x} ${p.y}`).join(' ') +
        ` L ${pts[pts.length - 1].x} ${pad.top + plotH} Z`;
      this.svg.appendChild(svgEl('path', { d: areaD, fill: 'url(#reg-area-grad)' }));

      const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
      this.svg.appendChild(
        svgEl('path', {
          d: lineD,
          fill: 'none',
          stroke: 'hsl(217, 91%, 50%)',
          'stroke-width': years >= 10 ? '2.1' : '2.6',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        })
      );
    }

    // 호버 가이드라인 & 포인터 점
    const guide = svgEl('line', {
      x1: 0,
      x2: 0,
      y1: pad.top,
      y2: pad.top + plotH,
      stroke: 'hsl(217, 70%, 60%)',
      'stroke-width': '1.2',
      'stroke-dasharray': '4 3',
      opacity: '0'
    });
    const dot = svgEl('circle', {
      cx: 0,
      cy: 0,
      r: '5',
      fill: '#ffffff',
      stroke: 'hsl(217, 91%, 50%)',
      'stroke-width': '2.8',
      opacity: '0'
    });
    this.svg.appendChild(guide);
    this.svg.appendChild(dot);

    // 투명 호버 오버레이
    const overlay = svgEl('rect', {
      x: pad.left,
      y: pad.top,
      width: plotW,
      height: plotH,
      fill: 'transparent',
      style: 'cursor: crosshair'
    });

    const showAt = (clientX) => {
      const b = this.svg.getBoundingClientRect();
      const mx = ((clientX - b.left) / Math.max(1, b.width)) * width;
      let best = pts[0];
      let bestD = Infinity;
      for (const p of pts) {
        const d = Math.abs(p.x - mx);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
      if (!best) return;
      guide.setAttribute('x1', best.x);
      guide.setAttribute('x2', best.x);
      guide.setAttribute('opacity', '1');
      dot.setAttribute('cx', best.x);
      dot.setAttribute('cy', best.y);
      dot.setAttribute('opacity', '1');

      if (!this.tooltip) return;
      const r = best.r;
      this.tooltip.innerHTML = `
        <div style="font-weight:700;margin-bottom:4px;">${r.ym.slice(0, 4)}년 ${r.ym.slice(4, 6)}월</div>
        ${r.avg59Price ? `<div>20평대 (59㎡): <strong>${formatKoreanWon(r.avg59Price)}</strong></div>` : ''}
        <div>30평대 (84㎡): <strong>${formatKoreanWon(r.avg84Price)}</strong></div>
        ${r.avg114Price ? `<div>40평대 (114㎡): <strong>${formatKoreanWon(r.avg114Price)}</strong></div>` : ''}
        <div>전체 거래 평균: <strong>${formatKoreanWon(r.avgPrice)}</strong></div>
        <div>평당 단가: <strong>${Math.round(r.pyeongPrice / 10000).toLocaleString('ko-KR')}만원/평</strong></div>
        <div>거래 건수: <strong>${r.count.toLocaleString('ko-KR')}건</strong></div>
      `;
      this.tooltip.hidden = false;

      const stageRect = this.stage.getBoundingClientRect();
      const px = (best.x / width) * stageRect.width;
      const py = (best.y / height) * stageRect.height;
      const tw = this.tooltip.offsetWidth || 195;
      const left = px + 14 + tw > stageRect.width ? Math.max(8, px - tw - 14) : px + 14;
      const top = Math.max(8, Math.min(stageRect.height - 110, py - 24));
      this.tooltip.style.left = `${left}px`;
      this.tooltip.style.top = `${top}px`;
    };

    overlay.addEventListener('pointermove', (e) => showAt(e.clientX));
    overlay.addEventListener('pointerleave', () => {
      guide.setAttribute('opacity', '0');
      dot.setAttribute('opacity', '0');
      if (this.tooltip) this.tooltip.hidden = true;
    });
    this.svg.appendChild(overlay);
  }
}
