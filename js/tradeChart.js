/**
 * 실거래가 시계열 차트: 개별 거래(점) + 월평균(선)
 * - 외부 라이브러리 없이 SVG 로 렌더링하며 점 호버/터치 시 거래 상세 툴팁을 보여줍니다.
 */

import { formatAxisShortKor, formatKoreanWon } from './chart.js';

const COLOR = 'hsl(217, 78%, 46%)';
const COLOR_AVG = 'hsl(168, 72%, 33%)';
const NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function niceTicks(minV, maxV, count = 5) {
  let lo = Math.max(0, minV * 0.9);
  let hi = maxV * 1.06;
  if (hi - lo < 1) hi = lo + 1;
  const raw = (hi - lo) / (count - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(v);
  return { min: lo, max: hi, ticks };
}

const dayMs = 86_400_000;
const toTime = (dateStr) => new Date(`${dateStr}T00:00:00`).getTime();

export class TradeChart {
  constructor(stageEl, svgNode, tooltipEl) {
    this.stage = stageEl;
    this.svg = svgNode;
    this.tooltip = tooltipEl;
    this.last = null;
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => {
        if (this.last) this.render(this.last.trades, this.last.months);
      });
      this.ro.observe(this.stage);
    }
  }

  empty(msg) {
    this.svg.innerHTML = '';
    const rect = this.svg.getBoundingClientRect();
    const t = svgEl('text', {
      x: (rect.width || 600) / 2,
      y: (rect.height || 300) / 2,
      'text-anchor': 'middle',
      fill: 'hsl(215, 14%, 50%)',
      'font-size': '14'
    });
    t.textContent = msg;
    this.svg.appendChild(t);
  }

  hide() {
    this.tooltip.hidden = true;
  }

  /**
   * @param {Array} trades 해제되지 않은 거래 (최신순/무관)
   * @param {number} months 표시 기간(개월)
   */
  render(trades, months) {
    this.last = { trades, months };
    this.svg.innerHTML = '';
    this.hide();

    if (!trades.length) {
      this.empty('선택한 기간·평형의 실거래 내역이 없습니다.');
      return;
    }

    const rect = this.svg.getBoundingClientRect();
    const width = Math.max(300, rect.width || 720);
    const height = Math.max(250, rect.height || 330);
    this.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

    const pad = { top: 24, right: 22, bottom: 40, left: 62 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const now = new Date();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startDate = new Date(now.getFullYear(), now.getMonth() - months + 1, 1);
    const start = startDate.getTime();
    const span = Math.max(dayMs, end - start);

    const prices = trades.map((t) => t.price);
    const scale = niceTicks(Math.min(...prices), Math.max(...prices));
    const xOf = (ms) => pad.left + ((ms - start) / span) * plotW;
    const yOf = (v) => pad.top + plotH - ((v - scale.min) / (scale.max - scale.min)) * plotH;

    // 격자 + Y 축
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
        'font-size': '12',
        'font-weight': '500'
      });
      lb.textContent = formatAxisShortKor(tick);
      grid.appendChild(lb);
    }
    this.svg.appendChild(grid);

    // X 축: 개월 수와 화면 폭에 따라 눈금 간격 조절
    const stepMonths =
      months <= 12 ? 1 : months <= 24 ? 3 : months <= 48 ? 6 : months > 72 && width < 480 ? 24 : 12;
    const xg = svgEl('g');
    for (let i = 0; i < months; i += 1) {
      const d = new Date(startDate.getFullYear(), startDate.getMonth() + i, 1);
      const isJan = d.getMonth() === 0;
      if (stepMonths === 24 ? !isJan || d.getFullYear() % 2 !== 0 : stepMonths === 12 ? !isJan : i % stepMonths !== 0)
        continue;
      const x = xOf(d.getTime());
      const t = svgEl('text', {
        x,
        y: height - pad.bottom + 20,
        'text-anchor': 'middle',
        fill: 'hsl(215, 14%, 48%)',
        'font-size': '12'
      });
      t.textContent =
        stepMonths >= 12 ? `${d.getFullYear()}` : `${String(d.getFullYear()).slice(2)}.${String(d.getMonth() + 1).padStart(2, '0')}`;
      xg.appendChild(t);
    }
    this.svg.appendChild(xg);

    // 월평균 선
    const byMonth = new Map();
    for (const t of trades) {
      const arr = byMonth.get(t.ym) || [];
      arr.push(t.price);
      byMonth.set(t.ym, arr);
    }
    const avgPts = [...byMonth.entries()]
      .map(([ym, arr]) => {
        const y = parseInt(ym.slice(0, 4), 10);
        const m = parseInt(ym.slice(4, 6), 10) - 1;
        const mid = new Date(y, m, 15).getTime();
        const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
        return { x: xOf(Math.min(end, mid)), y: yOf(avg), avg, n: arr.length, ym };
      })
      .sort((a, b) => a.x - b.x);

    if (avgPts.length >= 2) {
      this.svg.appendChild(
        svgEl('path', {
          d: avgPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' '),
          fill: 'none',
          stroke: COLOR_AVG,
          'stroke-width': '2.4',
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
          opacity: '0.85'
        })
      );
    }

    // 개별 거래 점
    const dots = svgEl('g');
    const latestDate = trades.reduce((a, t) => (t.date > a ? t.date : a), '');
    for (const t of trades) {
      const cx = xOf(toTime(t.date));
      const cy = yOf(t.price);
      const isLatest = t.date === latestDate;
      const c = svgEl('circle', {
        cx,
        cy,
        r: isLatest ? 6 : 4.6,
        fill: isLatest ? COLOR : 'rgba(37, 99, 235, 0.22)',
        stroke: COLOR,
        'stroke-width': isLatest ? 2.4 : 1.6,
        style: 'cursor:pointer;'
      });
      const show = () => this.showTip(t, cx, cy, width);
      c.addEventListener('mouseenter', show);
      c.addEventListener('touchstart', show, { passive: true });
      c.addEventListener('mouseleave', () => this.hide());
      dots.appendChild(c);
    }
    this.svg.appendChild(dots);
  }

  showTip(t, cx, cy, chartWidth) {
    const unit = [t.dong ? `${t.dong}${/동$/.test(t.dong) ? '' : '동'}` : '', t.floor ? `${t.floor}층` : '']
      .filter(Boolean)
      .join(' ');
    this.tooltip.innerHTML = `
      <div class="chart-tooltip-year">${t.date.replace(/-/g, '.')} 실거래</div>
      <div class="chart-tooltip-row"><span style="color:#cbd5e1;">거래금액</span><span class="tabular" style="font-weight:700;color:#fff;">${formatKoreanWon(t.price)}</span></div>
      <div class="chart-tooltip-row"><span style="color:#cbd5e1;">전용면적</span><span class="tabular">${t.area.toFixed(2)}㎡</span></div>
      ${unit ? `<div class="chart-tooltip-row"><span style="color:#cbd5e1;">동·층</span><span>${unit}</span></div>` : ''}
      ${t.dealingGbn ? `<div class="chart-tooltip-row"><span style="color:#cbd5e1;">거래유형</span><span>${t.dealingGbn}</span></div>` : ''}
    `;
    this.tooltip.hidden = false;
    const tipW = this.tooltip.offsetWidth || 220;
    const tipH = this.tooltip.offsetHeight || 100;
    let left = cx + 14;
    if (left + tipW > chartWidth - 8) left = Math.max(8, cx - tipW - 14);
    let top = Math.max(6, cy - tipH / 2);
    this.tooltip.style.left = `${left}px`;
    this.tooltip.style.top = `${top}px`;
  }
}
