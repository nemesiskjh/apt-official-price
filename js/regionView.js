/**
 * 서울·경기 구/시별 3D 실거래가 지도 & 3·5·10년 추이 대시보드 컨트롤러
 */

import { formatKoreanWon } from './chart.js';
import {
  loadCapitalGeo,
  loadRegionSnapshot,
  loadRegionTrend,
  refreshRegionsLive
} from './regionApi.js';
import { Capital3DMap, shortPriceLabel } from './map3d.js';
import { RegionTrendChart } from './regionChart.js';

const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const METRIC_LABELS = {
  avg59Price: '20평대 (전용 59㎡) 평균가',
  avg84Price: '30평대 (전용 84㎡) 평균가',
  avg114Price: '40평대 (전용 114㎡) 평균가',
  avgPrice: '전체 거래 평균가',
  pyeongPrice: '3.3㎡(평)당 단가'
};

const state = {
  initialized: false,
  loadingMap: false,
  regions: [],
  stats: {},
  snapshotMonths: [],
  filter: 'seoul', // 'seoul' | 'gyeonggi' | 'all'
  metric: 'avg84Price',
  selectedRegion: null,
  years: 3, // 3 | 5 | 10
  tableMode: 'yearly', // 'yearly' | 'monthly'
  rankSearch: '',
  monthlyData: [],
  abortCtrl: null,
  map3d: null,
  chart: null,
  onToast: null
};

function fmtMetric(won, metric = state.metric) {
  if (!won || won <= 0) return '-';
  if (metric === 'pyeongPrice') {
    return `${Math.round(won / 10000).toLocaleString('ko-KR')}만원/평`;
  }
  return formatKoreanWon(won);
}

function visibleRegions() {
  if (state.filter === 'seoul') return state.regions.filter((r) => r.sido === 'seoul');
  if (state.filter === 'gyeonggi') return state.regions.filter((r) => r.sido === 'gyeonggi');
  return state.regions;
}

function renderLegend() {
  const wrap = $('region-legend-range');
  if (!wrap) return;
  const list = visibleRegions();
  const vals = list.map((r) => state.stats[r.id]?.[state.metric] || 0).filter((v) => v > 0);
  if (!vals.length) {
    wrap.innerHTML = '<span>낮음</span><span>높음</span>';
    return;
  }
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  wrap.innerHTML = `<span>${shortPriceLabel(min, state.metric)}</span><span>${shortPriceLabel(max, state.metric)}</span>`;
}

function renderRankingList() {
  const container = $('region-rank-list');
  if (!container) return;
  const q = state.rankSearch.trim();
  const list = visibleRegions()
    .filter((r) => !q || r.name.includes(q) || (r.shortName && r.shortName.includes(q)))
    .map((r) => ({ region: r, st: state.stats[r.id] || null }))
    .sort((a, b) => (b.st?.[state.metric] || 0) - (a.st?.[state.metric] || 0));

  if (!list.length) {
    container.innerHTML = '<div class="region-rank-empty">일치하는 구/시가 없습니다.</div>';
    return;
  }

  container.innerHTML = list
    .map(({ region, st }, idx) => {
      const isSelected = state.selectedRegion?.id === region.id;
      const val = st?.[state.metric] || 0;
      return `
        <button type="button" class="region-rank-item ${isSelected ? 'is-active' : ''}" data-reg-id="${esc(region.id)}">
          <span class="region-rank-num">${idx + 1}</span>
          <span class="region-rank-name">
            <strong>${esc(region.name)}</strong>
            <small>${region.sido === 'seoul' ? '서울' : '경기'} · ${st?.count ? `${st.count.toLocaleString('ko-KR')}건` : '집계중'}</small>
          </span>
          <span class="region-rank-price tabular">${shortPriceLabel(val, state.metric)}</span>
        </button>`;
    })
    .join('');

  container.querySelectorAll('[data-reg-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = state.regions.find((r) => r.id === btn.dataset.regId);
      if (target) selectRegion(target);
    });
  });
}

function renderTrendKpis(monthly) {
  const grid = $('region-kpi-grid');
  if (!grid) return;
  const valid = (monthly || []).filter((m) => m && m.count > 0);
  if (!valid.length) {
    grid.innerHTML = '';
    return;
  }

  const latest = valid[valid.length - 1];
  const first = valid[0];
  const recent3 = valid.slice(-3);
  const recent3Avg = Math.round(
    recent3.reduce((s, m) => s + (m[state.metric] || 0), 0) / recent3.length
  );
  const peak = valid.reduce((a, m) => (!a || m[state.metric] > a[state.metric] ? m : a), null);
  const totalCount = valid.reduce((s, m) => s + m.count, 0);
  const latestDealDate = valid.reduce((a, m) => (m.latestDealDate && m.latestDealDate > a ? m.latestDealDate : a), '');
  const recent3Range =
    recent3.length >= 2
      ? `${recent3[0].ym.slice(0, 4)}.${recent3[0].ym.slice(4, 6)}~${recent3[recent3.length - 1].ym.slice(0, 4)}.${recent3[recent3.length - 1].ym.slice(4, 6)}`
      : `${latest.ym.slice(0, 4)}.${latest.ym.slice(4, 6)}`;

  const curVal = latest[state.metric] || 0;
  const firstVal = first[state.metric] || 0;
  const pctChange = firstVal > 0 ? ((curVal - firstVal) / firstVal) * 100 : 0;
  const up = pctChange >= 0;

  grid.innerHTML = `
    <article class="kpi-card">
      <div class="kpi-card-head">
        <span class="kpi-unit-badge primary">최신 ${latest.ym.slice(0, 4)}.${latest.ym.slice(4, 6)}</span>
        <span class="kpi-meta-chip">${latest.count.toLocaleString('ko-KR')}건${latestDealDate ? ` · ~${latestDealDate.replace(/-/g, '.')}` : ''}</span>
      </div>
      <div class="kpi-price-row">
        <span class="kpi-price tabular">${fmtMetric(curVal)}</span>
      </div>
      <div class="kpi-delta-row">
        <span class="delta-badge ${up ? 'up' : 'down'} tabular">${up ? '▲' : '▼'} ${Math.abs(pctChange).toFixed(1)}% (${first.ym.slice(0, 4)}.${first.ym.slice(4, 6)} 대비)</span>
      </div>
    </article>

    <article class="kpi-card">
      <div class="kpi-card-head">
        <span class="kpi-unit-badge secondary">최근 3개월 평균</span>
        <span class="kpi-meta-chip">${recent3Range}</span>
      </div>
      <div class="kpi-price-row">
        <span class="kpi-price tabular">${fmtMetric(recent3Avg)}</span>
      </div>
      <div class="kpi-delta-row">
        <span class="kpi-sub-note">전체 평균 ${formatKoreanWon(latest.avgPrice)}</span>
      </div>
    </article>

    <article class="kpi-card">
      <div class="kpi-card-head">
        <span class="kpi-unit-badge">기간 최고 월평균</span>
        <span class="kpi-meta-chip">${peak ? `${peak.ym.slice(0, 4)}.${peak.ym.slice(4, 6)}` : '-'}</span>
      </div>
      <div class="kpi-price-row">
        <span class="kpi-price tabular">${peak ? fmtMetric(peak[state.metric]) : '-'}</span>
      </div>
      <div class="kpi-delta-row">
        <span class="kpi-sub-note">최고 거래가 ${formatKoreanWon(Math.max(...valid.map((m) => m.maxPrice || 0)))}</span>
      </div>
    </article>

    <article class="kpi-card">
      <div class="kpi-card-head">
        <span class="kpi-unit-badge">${state.years}년 누적 거래량</span>
      </div>
      <div class="kpi-price-row">
        <span class="kpi-price tabular">${totalCount.toLocaleString('ko-KR')}건</span>
      </div>
      <div class="kpi-delta-row">
        <span class="kpi-sub-note">월평균 ${Math.round(totalCount / valid.length).toLocaleString('ko-KR')}건</span>
      </div>
    </article>
  `;
}

function buildYearlyRows(monthly) {
  const byYear = new Map();
  for (const m of monthly || []) {
    if (!m || m.count <= 0) continue;
    const yr = m.ym.slice(0, 4);
    const list = byYear.get(yr) || [];
    list.push(m);
    byYear.set(yr, list);
  }
  const years = [...byYear.keys()].sort();
  const out = [];
  for (let i = 0; i < years.length; i++) {
    const yr = years[i];
    const arr = byYear.get(yr);
    const totalCnt = arr.reduce((s, m) => s + m.count, 0);
    const wAvg = (key) => Math.round(arr.reduce((s, m) => s + (m[key] || 0) * m.count, 0) / totalCnt);
    const avg84 = wAvg('avg84Price');
    const avgAll = wAvg('avgPrice');
    const pyeong = wAvg('pyeongPrice');
    const maxP = Math.max(...arr.map((m) => m.maxPrice || 0));
    out.push({
      period: `${yr}년`,
      count: totalCnt,
      avg84Price: avg84,
      avgPrice: avgAll,
      pyeongPrice: pyeong,
      maxPrice: maxP,
      months: arr.length
    });
  }
  for (let i = 0; i < out.length; i++) {
    const prev = i > 0 ? out[i - 1] : null;
    if (prev && prev.avg84Price > 0) {
      out[i].yoyPct = ((out[i].avg84Price - prev.avg84Price) / prev.avg84Price) * 100;
    } else {
      out[i].yoyPct = null;
    }
  }
  return out.reverse();
}

function renderTrendTable(monthly) {
  const thead = $('region-table-head');
  const tbody = $('region-table-body');
  if (!thead || !tbody) return;

  const valid = (monthly || []).filter((m) => m && m.count > 0);
  if (!valid.length) {
    thead.innerHTML = '';
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:1.5rem;color:var(--text-muted);">조회된 데이터가 없습니다.</td></tr>';
    return;
  }

  if (state.tableMode === 'yearly') {
    const rows = buildYearlyRows(valid);
    thead.innerHTML = `
      <tr>
        <th>연도</th>
        <th class="num">전용 84㎡ 평균</th>
        <th class="num">전년 대비</th>
        <th class="num">전체 평균가</th>
        <th class="num">평당 단가</th>
        <th class="num">거래 건수</th>
      </tr>`;
    tbody.innerHTML = rows
      .map((r) => {
        const yoyHtml =
          r.yoyPct === null
            ? '<span class="delta-badge flat">-</span>'
            : `<span class="delta-badge ${r.yoyPct >= 0 ? 'up' : 'down'} tabular">${r.yoyPct >= 0 ? '▲' : '▼'} ${Math.abs(r.yoyPct).toFixed(1)}%</span>`;
        return `
          <tr>
            <td><strong>${esc(r.period)}</strong> <small style="color:var(--text-muted);">(${r.months}개월)</small></td>
            <td class="num tabular"><strong>${formatKoreanWon(r.avg84Price)}</strong></td>
            <td class="num">${yoyHtml}</td>
            <td class="num tabular">${formatKoreanWon(r.avgPrice)}</td>
            <td class="num tabular">${Math.round(r.pyeongPrice / 10000).toLocaleString('ko-KR')}만원</td>
            <td class="num tabular">${r.count.toLocaleString('ko-KR')}건</td>
          </tr>`;
      })
      .join('');
  } else {
    const rows = [...valid].reverse();
    thead.innerHTML = `
      <tr>
        <th>계약년월</th>
        <th class="num">전용 84㎡ 평균</th>
        <th class="num">전체 평균가</th>
        <th class="num">평당 단가</th>
        <th class="num">최고 거래가</th>
        <th class="num">거래 건수</th>
      </tr>`;
    tbody.innerHTML = rows
      .map(
        (r) => `
          <tr>
            <td><strong>${r.ym.slice(0, 4)}.${r.ym.slice(4, 6)}</strong></td>
            <td class="num tabular"><strong>${formatKoreanWon(r.avg84Price)}</strong></td>
            <td class="num tabular">${formatKoreanWon(r.avgPrice)}</td>
            <td class="num tabular">${Math.round(r.pyeongPrice / 10000).toLocaleString('ko-KR')}만원</td>
            <td class="num tabular">${formatKoreanWon(r.maxPrice)}</td>
            <td class="num tabular">${r.count.toLocaleString('ko-KR')}건</td>
          </tr>`
      )
      .join('');
  }
}

function renderTrendVisuals() {
  const reg = state.selectedRegion;
  if (!reg) return;
  const valid = (state.monthlyData || []).filter((m) => m && m.count > 0);
  const firstYm = valid[0]?.ym;
  const lastYm = valid[valid.length - 1]?.ym;
  const latestDeal = valid.reduce((a, m) => (m.latestDealDate && m.latestDealDate > a ? m.latestDealDate : a), '');
  const rangeTxt =
    firstYm && lastYm
      ? `집계 기간: ${firstYm.slice(0, 4)}.${firstYm.slice(4, 6)}~${lastYm.slice(0, 4)}.${lastYm.slice(4, 6)}${latestDeal ? ` (최신 계약 ${latestDeal.replace(/-/g, '.')})` : ''} · `
      : '';

  $('region-detail-title').textContent = `${reg.sido === 'seoul' ? '서울특별시' : '경기도'} ${reg.name} 실거래가 추이`;
  $('region-chart-title').textContent = `${reg.name} 최근 ${state.years}년 ${METRIC_LABELS[state.metric]} 추이`;
  $('region-chart-desc').textContent = `${rangeTxt}국토교통부 아파트 매매 실거래 월별 집계 (하단 막대: 월별 거래건수)`;

  renderTrendKpis(state.monthlyData);
  state.chart?.render(state.monthlyData, state.metric, state.years);
  renderTrendTable(state.monthlyData);
}

async function loadSelectedRegionTrend() {
  const reg = state.selectedRegion;
  if (!reg) return;

  if (state.abortCtrl) state.abortCtrl.abort();
  state.abortCtrl = new AbortController();
  const { signal } = state.abortCtrl;

  const loadingEl = $('region-trend-loading');
  const loadingTxt = $('region-trend-loading-text');
  const alertEl = $('region-trend-alert');
  if (alertEl) alertEl.hidden = true;
  if (loadingEl) loadingEl.hidden = false;
  if (loadingTxt) loadingTxt.textContent = `${reg.name} 최근 ${state.years}년 실거래가 불러오는 중…`;

  state.monthlyData = [];
  renderTrendVisuals();

  try {
    const res = await loadRegionTrend(reg, state.years, {
      signal,
      onProgress: (done, total) => {
        if (loadingTxt) {
          loadingTxt.textContent = `${reg.name} 최근 ${state.years}년 조회 중… (${done}/${total}개월)`;
        }
      },
      onPartial: (partial) => {
        if (signal.aborted) return;
        state.monthlyData = partial;
        renderTrendVisuals();
      }
    });
    if (!res || signal.aborted) return;
    state.monthlyData = res.monthly;
    renderTrendVisuals();

    if (res.failedCount > 0 && alertEl) {
      alertEl.hidden = false;
      $('region-trend-alert-msg').textContent =
        `${reg.name} 전체 ${state.years * 12}개월 중 ${res.failedCount}개월의 API 응답이 일시적으로 지연되어 제외되었습니다. 잠시 후 다시 선택하면 누락된 월을 재조회합니다.`;
    }

    // 최신 스냅샷도 함께 업데이트
    const valid = res.monthly.filter((m) => m.count > 0);
    if (valid.length) {
      const recent3 = valid.slice(-3);
      const totalCnt = recent3.reduce((s, m) => s + m.count, 0);
      const firstYm = recent3[0].ym;
      const lastYm = recent3[recent3.length - 1].ym;
      const periodLabel =
        firstYm === lastYm
          ? `${firstYm.slice(0, 4)}.${firstYm.slice(4, 6)}`
          : `${firstYm.slice(0, 4)}.${firstYm.slice(4, 6)}~${lastYm.slice(0, 4)}.${lastYm.slice(4, 6)}`;
      state.stats[reg.id] = {
        count: totalCnt,
        avgPrice: Math.round(recent3.reduce((s, m) => s + m.avgPrice * m.count, 0) / totalCnt),
        avg59Price: Math.round(recent3.reduce((s, m) => s + (m.avg59Price || 0) * m.count, 0) / totalCnt),
        avg84Price: Math.round(recent3.reduce((s, m) => s + m.avg84Price * m.count, 0) / totalCnt),
        avg114Price: Math.round(recent3.reduce((s, m) => s + (m.avg114Price || 0) * m.count, 0) / totalCnt),
        pyeongPrice: Math.round(recent3.reduce((s, m) => s + m.pyeongPrice * m.count, 0) / totalCnt),
        maxPrice: Math.max(...recent3.map((m) => m.maxPrice || 0)),
        periodLabel
      };
      state.map3d?.updateStats(state.stats);
      renderRankingList();
    }
  } catch (err) {
    if (signal.aborted) return;
    if (alertEl) {
      alertEl.hidden = false;
      $('region-trend-alert-msg').textContent = err.message || '실거래가 조회 중 오류가 발생했습니다.';
    }
  } finally {
    if (!signal.aborted && loadingEl) loadingEl.hidden = true;
  }
}

function selectRegion(region) {
  state.selectedRegion = region;
  state.map3d?.setSelected(region.id);
  renderRankingList();
  loadSelectedRegionTrend();
}

function downloadRegionCsv() {
  const reg = state.selectedRegion;
  const valid = (state.monthlyData || []).filter((m) => m && m.count > 0);
  if (!reg || !valid.length) return;

  const header = [
    '구/시',
    '계약년월',
    '20평대(59㎡)평균(원)',
    '30평대(84㎡)평균(원)',
    '40평대(114㎡)평균(원)',
    '전체평균(원)',
    '평당단가(원)',
    '최고거래가(원)',
    '거래건수'
  ];
  const lines = [
    header.join(','),
    ...valid.map((r) =>
      [
        reg.name,
        `${r.ym.slice(0, 4)}-${r.ym.slice(4, 6)}`,
        r.avg59Price || 0,
        r.avg84Price,
        r.avg114Price || 0,
        r.avgPrice,
        r.pyeongPrice,
        r.maxPrice,
        r.count
      ].join(',')
    )
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${reg.name}_실거래가추이_${state.years}년.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function bindControls() {
  // 지역 필터 (서울 / 경기 / 전체)
  document.querySelectorAll('[data-region-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filter = btn.dataset.regionFilter;
      document.querySelectorAll('[data-region-filter]').forEach((b) =>
        b.classList.toggle('is-active', b.dataset.regionFilter === state.filter)
      );
      state.map3d?.setFilter(state.filter);
      renderLegend();
      renderRankingList();
    });
  });

  // 가격 지표 전환
  document.querySelectorAll('[data-region-metric]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.metric = btn.dataset.regionMetric;
      document.querySelectorAll('[data-region-metric]').forEach((b) =>
        b.classList.toggle('is-active', b.dataset.regionMetric === state.metric)
      );
      state.map3d?.setMetric(state.metric);
      renderLegend();
      renderRankingList();
      renderTrendVisuals();
    });
  });

  // 3D 카메라 컨트롤
  $('btn-map-3d')?.addEventListener('click', () => state.map3d?.setCameraPreset('3d'));
  $('btn-map-top')?.addEventListener('click', () => state.map3d?.setCameraPreset('top'));
  $('btn-map-zoom-in')?.addEventListener('click', () => state.map3d?.zoomBy(1.2));
  $('btn-map-zoom-out')?.addEventListener('click', () => state.map3d?.zoomBy(0.83));
  $('btn-map-reset')?.addEventListener('click', () => state.map3d?.setCameraPreset('reset'));

  // 실시간 최신화 버튼
  $('btn-map-refresh')?.addEventListener('click', async () => {
    const btn = $('btn-map-refresh');
    const list = visibleRegions();
    if (!list.length) return;
    btn.disabled = true;
    const orig = btn.textContent;
    try {
      const res = await refreshRegionsLive(list, {
        onProgress: (done, total) => {
          btn.textContent = `최신화 중 (${done}/${total})`;
        }
      });
      state.stats = { ...state.stats, ...res.stats };
      state.map3d?.updateStats(state.stats);
      if (res.months?.length) {
        const first = res.months[0];
        const last = res.months[res.months.length - 1];
        const range = `${first.slice(0, 4)}.${first.slice(4, 6)}~${last.slice(0, 4)}.${last.slice(4, 6)}`;
        const now = new Date();
        const today = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`;
        state.map3d?.setPeriodLabel(`${range} 실거래`);
        if ($('region-snapshot-meta')) {
          $('region-snapshot-meta').textContent = `기준: ${range} 실거래 집계 (${today} 실시간 갱신)`;
        }
      }
      renderLegend();
      renderRankingList();
      state.onToast?.(`${list.length}개 구/시 최근 실거래가를 최신화했습니다.`);
    } catch (err) {
      state.onToast?.(`최신화 실패: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  // 구 검색 입력
  $('region-rank-search')?.addEventListener('input', (e) => {
    state.rankSearch = e.target.value || '';
    renderRankingList();
  });

  // 3년 / 5년 / 10년 기간 선택
  document.querySelectorAll('[data-region-years]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const y = parseInt(btn.dataset.regionYears, 10);
      if (y === state.years) return;
      state.years = y;
      document.querySelectorAll('[data-region-years]').forEach((b) =>
        b.classList.toggle('is-active', parseInt(b.dataset.regionYears, 10) === state.years)
      );
      loadSelectedRegionTrend();
    });
  });

  // 연도별 / 월별 표 전환
  document.querySelectorAll('[data-region-table-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tableMode = btn.dataset.regionTableMode;
      document.querySelectorAll('[data-region-table-mode]').forEach((b) =>
        b.classList.toggle('is-active', b.dataset.regionTableMode === state.tableMode)
      );
      renderTrendTable(state.monthlyData);
    });
  });

  $('btn-region-csv')?.addEventListener('click', downloadRegionCsv);
}

export function initRegionView({ onToast } = {}) {
  state.onToast = onToast;
  bindControls();
}

export async function activateRegionView() {
  if (!state.initialized && !state.loadingMap) {
    state.loadingMap = true;
    try {
      const [geo, snap] = await Promise.all([loadCapitalGeo(), loadRegionSnapshot()]);
      state.regions = geo.regions || [];
      state.stats = { ...(snap.stats || {}) };
      state.snapshotMonths = snap.months || [];

      let periodShort = '';
      if (state.snapshotMonths.length) {
        const first = state.snapshotMonths[0];
        const last = state.snapshotMonths[state.snapshotMonths.length - 1];
        periodShort = `${first.slice(0, 4)}.${first.slice(4, 6)}~${last.slice(0, 4)}.${last.slice(4, 6)}`;
        const updatedTxt = snap.updatedAt ? ` · ${snap.updatedAt.replace(/-/g, '.')} 기준` : '';
        if ($('region-snapshot-meta')) {
          $('region-snapshot-meta').textContent = `기준: ${periodShort} 실거래 집계${updatedTxt}`;
        }
      }

      state.map3d = new Capital3DMap($('capital-3d-canvas'), $('map3d-tooltip'), {
        onSelect: (region) => selectRegion(region)
      });
      if (periodShort) state.map3d.setPeriodLabel(`${periodShort} 실거래`);
      state.chart = new RegionTrendChart(
        $('region-chart-stage'),
        $('region-chart-svg'),
        $('region-chart-tooltip')
      );

      state.map3d.setData(state.regions, state.stats);
      state.initialized = true;
      renderLegend();
      renderRankingList();

      // 기본 선택: 서초구 (롯데캐슬아르떼 소재지)
      const defaultReg =
        state.regions.find((r) => r.id === '11650') || state.regions[0] || null;
      if (defaultReg) {
        selectRegion(defaultReg);
      }
    } catch (err) {
      state.onToast?.(err.message || '3D 지도 초기화에 실패했습니다.');
    } finally {
      state.loadingMap = false;
    }
  } else if (state.map3d) {
    // 탭 전환 후 캔버스 크기 재계산
    requestAnimationFrame(() => state.map3d._resize());
  }
}
