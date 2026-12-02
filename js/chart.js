/**
 * 고해상도 인터랙티브 SVG 시계열 차트 (꺾은선 추이 / 연도별 그룹 막대)
 * - 외부 차트 라이브러리 의존성 없이 빠른 렌더링 및 호버 툴팁 지원
 * - 단일 세대 및 2개 세대 동시 비교(예: 103동 1302호 vs 111동 1501호) 지원
 */

const PRIMARY_COLOR = 'hsl(217, 78%, 46%)';
const SECONDARY_COLOR = 'hsl(168, 72%, 33%)';

/**
 * 원 단위 금액을 축/레이블용 한국어 축약 문자열로 변환 (예: 20.4억, 9,500만)
 */
export function formatAxisShortKor(won) {
  if (!won || !Number.isFinite(won)) return '-';
  if (won >= 100_000_000) {
    const eok = won / 100_000_000;
    const formatted = Number.isInteger(eok) ? eok.toFixed(0) : eok.toFixed(2).replace(/\.?0+$/, '');
    return `${formatted}억`;
  }
  const man = Math.round(won / 10_000);
  return `${man.toLocaleString('ko-KR')}만`;
}

/**
 * 원 단위 금액을 정밀 한국어 금액으로 변환 (예: 20억 4,100만 원)
 */
export function formatKoreanWon(won) {
  if (won === null || won === undefined || !Number.isFinite(won) || won <= 0) return '-';
  const eok = Math.floor(won / 100_000_000);
  const rem = won % 100_000_000;
  const man = Math.round(rem / 10_000);

  if (eok > 0 && man > 0) {
    return `${eok.toLocaleString('ko-KR')}억 ${man.toLocaleString('ko-KR')}만 원`;
  }
  if (eok > 0) {
    return `${eok.toLocaleString('ko-KR')}억 원`;
  }
  if (man > 0) {
    return `${man.toLocaleString('ko-KR')}만 원`;
  }
  return `${won.toLocaleString('ko-KR')}원`;
}

function computeNiceScale(minVal, maxVal, tickCount = 5) {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || maxVal <= 0) {
    return { min: 0, max: 1_000_000_000, ticks: [0, 250_000_000, 500_000_000, 750_000_000, 1_000_000_000] };
  }
  let lo = Math.max(0, minVal * 0.86);
  let hi = maxVal * 1.08;
  if (hi - lo < maxVal * 0.15) {
    lo = Math.max(0, maxVal * 0.75);
    hi = maxVal * 1.15;
  }

  const rawStep = (hi - lo) / (tickCount - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  let niceNorm = 1;
  if (norm <= 1) niceNorm = 1;
  else if (norm <= 2) niceNorm = 2;
  else if (norm <= 2.5) niceNorm = 2.5;
  else if (norm <= 5) niceNorm = 5;
  else niceNorm = 10;

  const step = niceNorm * mag;
  const niceMin = Math.floor(lo / step) * step;
  const niceMax = Math.ceil(hi / step) * step;

  const ticks = [];
  for (let v = niceMin; v <= niceMax + step * 0.01; v += step) {
    ticks.push(Math.round(v));
  }
  return { min: niceMin, max: ticks[ticks.length - 1], ticks };
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export class OfficialPriceChart {
  constructor(stageEl, svgElNode, tooltipEl) {
    this.stageEl = stageEl;
    this.svg = svgElNode;
    this.tooltip = tooltipEl;
    this.state = null;

    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => {
        if (this.state) this.render(this.state);
      });
      this.ro.observe(this.stageEl);
    }
  }

  render({ datasets = [], chartType = 'line' }) {
    this.state = { datasets, chartType };
    this.svg.innerHTML = '';
    this.hideTooltip();

    const validDatasets = datasets.filter(Boolean);
    if (!validDatasets.length || !validDatasets[0].series?.length) {
      this.renderEmpty('표시할 공시가격 시계열 데이터가 없습니다.');
      return;
    }

    const years = validDatasets[0].series.map((s) => s.year);
    const allPrices = [];
    for (const ds of validDatasets) {
      for (const pt of ds.series) {
        if (pt.price && pt.price > 0) allPrices.push(pt.price);
      }
    }

    if (allPrices.length === 0) {
      this.renderEmpty('선택한 기간에 공시된 가격 데이터가 없습니다.');
      return;
    }

    const rect = this.svg.getBoundingClientRect();
    const width = Math.max(300, rect.width || 720);
    const height = Math.max(250, rect.height || 330);
    this.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

    const pad = { top: 28, right: 26, bottom: 42, left: 62 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const minVal = Math.min(...allPrices);
    const maxVal = Math.max(...allPrices);
    const scale = computeNiceScale(
      chartType === 'bar' ? Math.min(minVal * 0.7, minVal) : minVal,
      maxVal,
      5
    );

    const yOf = (val) => {
      const ratio = (val - scale.min) / Math.max(1, scale.max - scale.min);
      return pad.top + plotH - ratio * plotH;
    };

    const xOfIndex = (idx) => {
      if (years.length === 1) return pad.left + plotW / 2;
      if (chartType === 'bar') {
        const band = plotW / years.length;
        return pad.left + band * idx + band / 2;
      }
      const innerPad = Math.min(44, plotW * 0.08);
      const usable = Math.max(40, plotW - innerPad * 2);
      return pad.left + innerPad + (usable * idx) / (years.length - 1);
    };

    // Defs for subtle area fills
    const defs = svgEl('defs');
    const makeGrad = (id, color) => {
      const lg = svgEl('linearGradient', { id, x1: '0', y1: '0', x2: '0', y2: '1' });
      lg.appendChild(svgEl('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': '0.16' }));
      lg.appendChild(svgEl('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': '0.0' }));
      return lg;
    };
    defs.appendChild(makeGrad('grad-primary', PRIMARY_COLOR));
    defs.appendChild(makeGrad('grad-secondary', SECONDARY_COLOR));
    this.svg.appendChild(defs);

    // Horizontal grid lines & Y-axis labels
    const gridGroup = svgEl('g');
    for (const tick of scale.ticks) {
      const y = yOf(tick);
      gridGroup.appendChild(
        svgEl('line', {
          x1: pad.left,
          x2: width - pad.right,
          y1: y,
          y2: y,
          stroke: 'hsl(214, 20%, 90%)',
          'stroke-dasharray': tick === scale.min ? 'none' : '3 3',
          'stroke-width': '1'
        })
      );
      const label = svgEl('text', {
        x: pad.left - 10,
        y: y + 4,
        'text-anchor': 'end',
        fill: 'hsl(215, 14%, 48%)',
        'font-size': '12',
        'font-weight': '500'
      });
      label.textContent = formatAxisShortKor(tick);
      gridGroup.appendChild(label);
    }
    this.svg.appendChild(gridGroup);

    // X-axis year labels (20년 등 장기 조회 시 겹침 방지)
    const xGroup = svgEl('g');
    const denseYears = years.length > 12;
    const minLabelGap = denseYears ? 42 : 48;
    const labelStep = Math.max(1, Math.ceil((years.length * minLabelGap) / Math.max(1, plotW)));
    years.forEach((yr, idx) => {
      const isLast = idx === years.length - 1;
      const isFirst = idx === 0;
      if (!isLast && !isFirst && idx % labelStep !== 0) return;
      if (!isLast && labelStep > 1 && years.length - 1 - idx < labelStep * 0.6) return;
      const x = xOfIndex(idx);
      const txt = svgEl('text', {
        x,
        y: height - 12,
        'text-anchor': 'middle',
        fill: isLast ? 'hsl(220, 36%, 15%)' : 'hsl(215, 14%, 46%)',
        'font-size': denseYears ? '11.5' : '12.5',
        'font-weight': isLast ? '700' : '500'
      });
      txt.textContent = denseYears ? String(yr) : `${yr}년`;
      xGroup.appendChild(txt);
    });
    this.svg.appendChild(xGroup);

    // Hover vertical guide line
    const guideLine = svgEl('line', {
      x1: 0,
      x2: 0,
      y1: pad.top,
      y2: pad.top + plotH,
      stroke: 'hsl(215, 20%, 72%)',
      'stroke-width': '1.2',
      'stroke-dasharray': '4 3',
      opacity: '0'
    });
    this.svg.appendChild(guideLine);

    const colors = [PRIMARY_COLOR, SECONDARY_COLOR];
    const grads = ['url(#grad-primary)', 'url(#grad-secondary)'];
    const showPointLabels = years.length <= 10;

    if (chartType === 'bar') {
      const bandW = plotW / years.length;
      const seriesCount = validDatasets.length;
      const minBarW = denseYears ? 5 : 14;
      const barW = Math.min(36, Math.max(minBarW, (bandW * 0.68) / seriesCount));
      const gap = seriesCount > 1 ? (denseYears ? 2 : 6) : 0;
      const groupTotalW = seriesCount * barW + (seriesCount - 1) * gap;

      validDatasets.forEach((ds, sIdx) => {
        const barGroup = svgEl('g');
        ds.series.forEach((pt, idx) => {
          if (!pt.price) return;
          const center = xOfIndex(idx);
          const x = center - groupTotalW / 2 + sIdx * (barW + gap);
          const y = yOf(pt.price);
          const h = Math.max(2, pad.top + plotH - y);

          const bar = svgEl('rect', {
            x,
            y,
            width: barW,
            height: h,
            rx: denseYears ? '2' : '4',
            fill: colors[sIdx % colors.length],
            opacity: '0.9'
          });
          barGroup.appendChild(bar);

          if (showPointLabels && (width >= 480 || seriesCount === 1)) {
            const valLabel = svgEl('text', {
              x: x + barW / 2,
              y: y - 7,
              'text-anchor': 'middle',
              fill: colors[sIdx % colors.length],
              'font-size': '11.5',
              'font-weight': '700'
            });
            valLabel.textContent = formatAxisShortKor(pt.price);
            barGroup.appendChild(valLabel);
          }
        });
        this.svg.appendChild(barGroup);
      });
    } else {
      // Line chart with subtle area under primary series
      validDatasets.forEach((ds, sIdx) => {
        const pts = [];
        ds.series.forEach((pt, idx) => {
          if (pt.price) {
            pts.push({ x: xOfIndex(idx), y: yOf(pt.price), pt, idx });
          }
        });
        if (!pts.length) return;

        if (pts.length >= 2 && validDatasets.length === 1) {
          const areaD =
            `M ${pts[0].x} ${pad.top + plotH} ` +
            pts.map((p) => `L ${p.x} ${p.y}`).join(' ') +
            ` L ${pts[pts.length - 1].x} ${pad.top + plotH} Z`;
          this.svg.appendChild(svgEl('path', { d: areaD, fill: grads[sIdx % grads.length] }));
        }

        if (pts.length >= 2) {
          const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
          this.svg.appendChild(
            svgEl('path', {
              d: pathD,
              fill: 'none',
              stroke: colors[sIdx % colors.length],
              'stroke-width': denseYears ? '2.4' : '2.8',
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round'
            })
          );
        }

        const dotGroup = svgEl('g');
        pts.forEach((p, pIdx) => {
          dotGroup.appendChild(
            svgEl('circle', {
              cx: p.x,
              cy: p.y,
              r: denseYears ? '3.5' : '5',
              fill: '#ffffff',
              stroke: colors[sIdx % colors.length],
              'stroke-width': denseYears ? '2.2' : '2.8'
            })
          );

          // 데이터 포인트 금액 라벨 표시 (장기 조회 시 첫/끝 점만 표시해 겹침 방지)
          const showThisLabel = showPointLabels || pIdx === 0 || pIdx === pts.length - 1;
          if (!showThisLabel) return;

          let labelOffsetY = -11;
          if (validDatasets.length === 2) {
            const otherPt = validDatasets[1 - sIdx]?.series[p.idx];
            if (otherPt?.price) {
              const otherY = yOf(otherPt.price);
              if (Math.abs(otherY - p.y) < 22) {
                labelOffsetY = p.y <= otherY ? -12 : 19;
              }
            }
          }

          const valTxt = svgEl('text', {
            x: p.x,
            y: p.y + labelOffsetY,
            'text-anchor': 'middle',
            fill: colors[sIdx % colors.length],
            'font-size': '11.5',
            'font-weight': '700'
          });
          valTxt.textContent = formatAxisShortKor(p.pt.price);
          dotGroup.appendChild(valTxt);
        });
        this.svg.appendChild(dotGroup);
      });
    }

    // Invisible hover hit columns per year
    const hitGroup = svgEl('g');
    const colW = plotW / years.length;
    years.forEach((yr, idx) => {
      const center = xOfIndex(idx);
      const hitRect = svgEl('rect', {
        x: pad.left + idx * colW,
        y: pad.top,
        width: colW,
        height: plotH,
        fill: 'transparent',
        style: 'cursor: crosshair;'
      });

      const showAt = () => {
        guideLine.setAttribute('x1', String(center));
        guideLine.setAttribute('x2', String(center));
        guideLine.setAttribute('opacity', '1');
        this.showTooltip(idx, center, width, validDatasets, colors);
      };

      hitRect.addEventListener('mouseenter', showAt);
      hitRect.addEventListener('mousemove', showAt);
      hitRect.addEventListener('touchstart', showAt, { passive: true });
      hitGroup.appendChild(hitRect);
    });

    this.svg.addEventListener('mouseleave', () => {
      guideLine.setAttribute('opacity', '0');
      this.hideTooltip();
    });

    this.svg.appendChild(hitGroup);
  }

  showTooltip(yearIdx, centerX, chartWidth, validDatasets, colors) {
    const year = validDatasets[0].series[yearIdx]?.year;
    if (!year) return;

    const rowsHtml = validDatasets
      .map((ds, sIdx) => {
        const pt = ds.series[yearIdx];
        const priceStr = pt?.price ? formatKoreanWon(pt.price) : '미공시';
        let deltaStr = '';
        if (pt?.yoyPct !== null && pt?.yoyPct !== undefined) {
          const sign = pt.yoyPct > 0 ? '▲' : pt.yoyPct < 0 ? '▼' : '-';
          const color = pt.yoyPct > 0 ? '#fca5a5' : pt.yoyPct < 0 ? '#93c5fd' : '#cbd5e1';
          deltaStr = `<span style="color:${color};margin-left:6px;font-weight:600;">${sign} ${Math.abs(pt.yoyPct).toFixed(1)}%</span>`;
        }
        return `
          <div class="chart-tooltip-row">
            <span style="display:inline-flex;align-items:center;gap:6px;color:#cbd5e1;">
              <span style="width:8px;height:8px;border-radius:50%;background:${colors[sIdx % colors.length]};display:inline-block;"></span>
              ${ds.fullLabel}
            </span>
            <span class="tabular" style="font-weight:700;color:#fff;">${priceStr}${deltaStr}</span>
          </div>
        `;
      })
      .join('');

    this.tooltip.innerHTML = `
      <div class="chart-tooltip-year">${year}년 공시가격 (${year}.01.01 기준)</div>
      ${rowsHtml}
    `;
    this.tooltip.hidden = false;

    const tipW = this.tooltip.offsetWidth || 220;
    let left = centerX + 14;
    if (left + tipW > chartWidth - 10) {
      left = Math.max(8, centerX - tipW - 14);
    }
    this.tooltip.style.left = `${left}px`;
    this.tooltip.style.top = '18px';
  }

  hideTooltip() {
    if (this.tooltip) {
      this.tooltip.hidden = true;
    }
  }

  renderEmpty(msg) {
    const rect = this.svg.getBoundingClientRect();
    const w = Math.max(300, rect.width || 640);
    const h = Math.max(240, rect.height || 300);
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const txt = svgEl('text', {
      x: w / 2,
      y: h / 2,
      'text-anchor': 'middle',
      fill: 'hsl(215, 14%, 50%)',
      'font-size': '14'
    });
    txt.textContent = msg;
    this.svg.appendChild(txt);
  }
}
