/**
 * 공동주택 공시가격 실시간 열람 웹앱 — 메인 컨트롤러
 * - 기본 로드: 방배롯데캐슬아르떼 (103동 1302호 · 111동 1501호 동시 표출)
 * - 동·호수 자유 선택 및 비교 세대 선택
 * - 전국 아파트 단지명/주소 실시간 검색 및 최근 5년(3년/10년) 테이블·차트 시각화
 */

import {
  DEFAULT_COMPLEX,
  QUICK_COMPLEXES,
  getApiConfig,
  saveApiConfig,
  resetApiConfig,
  clearDataCache,
  normDong,
  normHo,
  searchApartments,
  resolvePnuForItem,
  loadComplexDirectory,
  loadUnitsHistory,
  loadLandPriceMap
} from './vworldApi.js';

import { OfficialPriceChart, formatKoreanWon } from './chart.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDeltaBadgeHtml(diffWon, pct) {
  if (diffWon === null || diffWon === undefined || pct === null || pct === undefined) {
    return '<span class="delta-badge flat">비교 기준 없음</span>';
  }
  if (diffWon === 0) {
    return '<span class="delta-badge flat">보합 (0.0%)</span>';
  }
  const isUp = diffWon > 0;
  const cls = isUp ? 'up' : 'down';
  const arrow = isUp ? '▲' : '▼';
  const sign = isUp ? '+' : '-';
  return `<span class="delta-badge ${cls} tabular">${arrow} ${Math.abs(pct).toFixed(1)}% (${sign}${formatKoreanWon(Math.abs(diffWon)).replace(/ 원$/, '').replace(/원$/, '')})</span>`;
}

function formatCompactPctBadge(pct) {
  if (pct === null || pct === undefined) {
    return '<span class="delta-badge flat">-</span>';
  }
  if (Math.abs(pct) < 0.05) {
    return '<span class="delta-badge flat tabular">0.0%</span>';
  }
  const isUp = pct > 0;
  return `<span class="delta-badge ${isUp ? 'up' : 'down'} tabular">${isUp ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}%</span>`;
}

const state = {
  activeComplex: { ...DEFAULT_COMPLEX },
  directory: null,
  primaryDong: DEFAULT_COMPLEX.defaultPrimary.dong,
  primaryHo: DEFAULT_COMPLEX.defaultPrimary.ho,
  compareDong: DEFAULT_COMPLEX.defaultSecondary.dong,
  compareHo: DEFAULT_COMPLEX.defaultSecondary.ho,
  yearCount: 5,
  chartType: 'line',
  datasets: [],
  landPriceMap: new Map(),
  isLoading: false
};

// DOM References
const dom = {};

function initDomRefs() {
  const ids = [
    'api-status-badge',
    'api-status-text',
    'btn-open-api-modal',
    'apt-search-form',
    'apt-search-input',
    'btn-clear-search',
    'btn-submit-search',
    'quick-complex-chips',
    'search-results-dropdown',
    'search-results-count',
    'btn-close-search-results',
    'search-result-list',
    'alert-banner',
    'alert-banner-title',
    'alert-banner-msg',
    'btn-retry-load',
    'complex-name-heading',
    'complex-unit-count-badge',
    'complex-address-text',
    'land-jiga-box',
    'land-jiga-label',
    'land-jiga-value',
    'featured-units-bar',
    'btn-preset-both',
    'btn-preset-103',
    'btn-preset-111',
    'primary-dong-select',
    'primary-ho-select',
    'compare-dong-select',
    'compare-ho-select',
    'year-range-group',
    'kpi-grid',
    'chart-section-title',
    'chart-section-desc',
    'chart-legend-bar',
    'chart-type-group',
    'chart-stage',
    'price-chart-svg',
    'chart-tooltip',
    'table-section-title',
    'btn-download-csv',
    'price-table-head',
    'price-table-body',
    'api-modal-backdrop',
    'btn-close-api-modal',
    'input-vworld-key',
    'input-vworld-domain',
    'btn-reset-api-default',
    'btn-save-api-config'
  ];
  for (const id of ids) {
    dom[id] = document.getElementById(id);
  }
}

let chartInstance = null;

function setApiStatus(mode, text) {
  const badge = dom['api-status-badge'];
  badge.classList.remove('is-ok', 'is-loading', 'is-error');
  if (mode === 'ok') badge.classList.add('is-ok');
  else if (mode === 'loading') badge.classList.add('is-loading');
  else if (mode === 'error') badge.classList.add('is-error');
  dom['api-status-text'].textContent = text;
}

function showErrorBanner(title, message) {
  dom['alert-banner'].hidden = false;
  dom['alert-banner'].classList.add('is-error');
  dom['alert-banner-title'].textContent = title;
  dom['alert-banner-msg'].textContent = message;
}

function hideErrorBanner() {
  dom['alert-banner'].hidden = true;
}

function parseUrlParamsIntoState() {
  const sp = new URLSearchParams(window.location.search);
  const pnu = sp.get('pnu');
  const name = sp.get('name');
  const addr = sp.get('addr');
  const dong = sp.get('dong');
  const ho = sp.get('ho');
  const cdong = sp.get('cdong');
  const cho = sp.get('cho');
  const years = parseInt(sp.get('years') || '', 10);

  if (pnu && /^\d{19}$/.test(pnu)) {
    const matchedQuick = QUICK_COMPLEXES.find((c) => c.pnu === pnu);
    if (matchedQuick) {
      state.activeComplex = { ...matchedQuick };
    } else {
      state.activeComplex = {
        id: `custom-${pnu}`,
        name: name || '선택 단지',
        shortName: name || '선택 단지',
        pnu,
        parcelAddr: addr || '',
        roadAddr: ''
      };
    }
    if (dong) state.primaryDong = normDong(dong);
    if (ho) state.primaryHo = normHo(ho);
    if (sp.has('cdong')) {
      state.compareDong = cdong ? normDong(cdong) : '';
      state.compareHo = cho ? normHo(cho) : '';
    } else if (pnu !== DEFAULT_COMPLEX.pnu) {
      state.compareDong = '';
      state.compareHo = '';
    }
  }

  if ([3, 5, 10].includes(years)) {
    state.yearCount = years;
  }
}

function syncStateToUrl() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('pnu', state.activeComplex.pnu);
    if (state.activeComplex.shortName || state.activeComplex.name) {
      url.searchParams.set('name', state.activeComplex.shortName || state.activeComplex.name);
    }
    if (state.primaryDong) url.searchParams.set('dong', state.primaryDong);
    if (state.primaryHo) url.searchParams.set('ho', state.primaryHo);
    if (state.compareDong && state.compareHo) {
      url.searchParams.set('cdong', state.compareDong);
      url.searchParams.set('cho', state.compareHo);
    } else {
      url.searchParams.delete('cdong');
      url.searchParams.delete('cho');
    }
    url.searchParams.set('years', String(state.yearCount));
    window.history.replaceState({}, '', url.toString());
  } catch {
    // ignore history errors
  }
}

function renderQuickComplexChips() {
  const container = dom['quick-complex-chips'];
  container.innerHTML = QUICK_COMPLEXES.map((item) => {
    const isActive = item.pnu === state.activeComplex.pnu;
    const tag = item.id === DEFAULT_COMPLEX.id ? '롯데캐슬아르떼 (기본)' : item.shortName;
    return `
      <button
        type="button"
        class="preset-chip ${isActive ? 'is-active' : ''}"
        data-pnu="${escapeHtml(item.pnu)}"
      >
        ${escapeHtml(tag)}
      </button>
    `;
  }).join('');

  container.querySelectorAll('.preset-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = QUICK_COMPLEXES.find((c) => c.pnu === btn.dataset.pnu);
      if (!target) return;
      dom['search-results-dropdown'].hidden = true;
      selectComplex(target);
    });
  });
}

function updateFeaturedBarHighlight() {
  const isDefaultApt = state.activeComplex.pnu === DEFAULT_COMPLEX.pnu;
  dom['featured-units-bar'].hidden = !isDefaultApt;
  if (!isDefaultApt) return;

  const isBoth =
    state.primaryDong === '103' &&
    state.primaryHo === '1302' &&
    state.compareDong === '111' &&
    state.compareHo === '1501';

  const isOnly103 =
    state.primaryDong === '103' &&
    state.primaryHo === '1302' &&
    !state.compareDong;

  const isOnly111 =
    state.primaryDong === '111' &&
    state.primaryHo === '1501' &&
    !state.compareDong;

  dom['btn-preset-both'].classList.toggle('is-active', isBoth);
  dom['btn-preset-103'].classList.toggle('is-active', isOnly103);
  dom['btn-preset-111'].classList.toggle('is-active', isOnly111);
}

function populateDongHoSelectors() {
  const dir = state.directory;
  if (!dir) return;

  // 1. Primary Dong Select
  dom['primary-dong-select'].innerHTML = dir.dongs
    .map(
      (d) =>
        `<option value="${escapeHtml(d.normDong)}" ${d.normDong === state.primaryDong ? 'selected' : ''}>${escapeHtml(d.label)} (${d.hos.length}세대)</option>`
    )
    .join('');
  dom['primary-dong-select'].disabled = false;

  // Ensure primaryDong exists in directory
  let pDongObj = dir.dongs.find((d) => d.normDong === state.primaryDong);
  if (!pDongObj) {
    pDongObj = dir.dongs[0];
    state.primaryDong = pDongObj.normDong;
    dom['primary-dong-select'].value = state.primaryDong;
  }

  // Primary Ho Select
  let pHoObj = pDongObj.hos.find((h) => h.normHo === state.primaryHo);
  if (!pHoObj) {
    pHoObj = pDongObj.hos[0];
    state.primaryHo = pHoObj.normHo;
  }

  dom['primary-ho-select'].innerHTML = pDongObj.hos
    .map((h) => {
      const areaTxt = h.prvuseAr ? ` · 전용 ${h.prvuseAr.toFixed(2)}㎡` : '';
      const floorTxt = h.floorNm ? ` · ${h.floorNm}층` : '';
      return `<option value="${escapeHtml(h.normHo)}" ${h.normHo === state.primaryHo ? 'selected' : ''}>${escapeHtml(h.label)}${escapeHtml(areaTxt)}${escapeHtml(floorTxt)}</option>`;
    })
    .join('');
  dom['primary-ho-select'].disabled = false;

  // 2. Compare Dong Select
  const compareOptions = [
    `<option value="" ${!state.compareDong ? 'selected' : ''}>선택 안 함 (단독 조회)</option>`,
    ...dir.dongs.map(
      (d) =>
        `<option value="${escapeHtml(d.normDong)}" ${d.normDong === state.compareDong ? 'selected' : ''}>${escapeHtml(d.label)}</option>`
    )
  ];
  dom['compare-dong-select'].innerHTML = compareOptions.join('');
  dom['compare-dong-select'].disabled = false;

  const cDongObj = state.compareDong ? dir.dongs.find((d) => d.normDong === state.compareDong) : null;
  if (!cDongObj) {
    state.compareDong = '';
    state.compareHo = '';
    dom['compare-dong-select'].value = '';
    dom['compare-ho-select'].innerHTML = '<option value="">비교 동을 먼저 선택하세요</option>';
    dom['compare-ho-select'].disabled = true;
  } else {
    let cHoObj = cDongObj.hos.find((h) => h.normHo === state.compareHo);
    if (!cHoObj) {
      cHoObj = cDongObj.hos[0];
      state.compareHo = cHoObj.normHo;
    }
    dom['compare-ho-select'].innerHTML = cDongObj.hos
      .map((h) => {
        const areaTxt = h.prvuseAr ? ` · 전용 ${h.prvuseAr.toFixed(2)}㎡` : '';
        return `<option value="${escapeHtml(h.normHo)}" ${h.normHo === state.compareHo ? 'selected' : ''}>${escapeHtml(h.label)}${escapeHtml(areaTxt)}</option>`;
      })
      .join('');
    dom['compare-ho-select'].disabled = false;
  }

  updateFeaturedBarHighlight();
}

function renderLoadingSkeletons() {
  dom['kpi-grid'].innerHTML = `
    <div class="kpi-card">
      <div class="skeleton-box" style="height:22px;width:45%;"></div>
      <div class="skeleton-box" style="height:36px;width:70%;"></div>
      <div class="skeleton-box" style="height:20px;width:85%;"></div>
    </div>
  `;
  dom['price-table-body'].innerHTML = Array.from({ length: 5 })
    .map(
      () => `
      <tr>
        <td colspan="6"><div class="skeleton-box" style="height:24px;width:100%;"></div></td>
      </tr>
    `
    )
    .join('');
}

function renderComplexHeader() {
  const dir = state.directory;
  const displayName =
    state.activeComplex.pnu === DEFAULT_COMPLEX.pnu
      ? DEFAULT_COMPLEX.name
      : dir?.aphusNm || state.activeComplex.name || '선택 아파트 단지';

  dom['complex-name-heading'].textContent = displayName;

  if (dir) {
    dom['complex-unit-count-badge'].textContent = `${dir.dongs.length}개동 · 공시 ${dir.unitCount.toLocaleString('ko-KR')}세대 (${dir.latestYear}년 기준)`;
    const parcelStr =
      state.activeComplex.parcelAddr ||
      (dir.ldCodeNm && dir.mnnmSlno ? `${dir.ldCodeNm} ${dir.mnnmSlno}` : '');
    const roadStr = state.activeComplex.roadAddr || '';
    const parts = [parcelStr, roadStr, `PNU ${dir.pnu}`].filter(Boolean);
    dom['complex-address-text'].innerHTML = parts
      .map((p) => `<span>${escapeHtml(p)}</span>`)
      .join('<span class="complex-meta-sep">|</span>');
  }

  // Land price summary pill
  const latestYr = dir?.latestYear;
  const latestLand = latestYr ? state.landPriceMap.get(latestYr) : null;
  if (latestLand?.jiga) {
    dom['land-jiga-box'].hidden = false;
    dom['land-jiga-label'].textContent = `${latestYr}년 단지 토지 개별공시지가`;
    dom['land-jiga-value'].textContent = `${latestLand.jiga.toLocaleString('ko-KR')}원/㎡`;
  } else {
    dom['land-jiga-box'].hidden = true;
  }
}

function renderKpiCards() {
  const valid = state.datasets.filter(Boolean);
  if (!valid.length) {
    dom['kpi-grid'].innerHTML = '';
    return;
  }

  const dotClasses = ['primary', 'secondary'];
  dom['kpi-grid'].innerHTML = valid
    .map((ds, idx) => {
      const latestPt = [...ds.series].reverse().find((s) => s.price && s.price > 0) || ds.series[ds.series.length - 1];
      const oldestPt = ds.series.find((s) => s.price && s.price > 0);

      const latestPriceStr = latestPt?.price ? formatKoreanWon(latestPt.price) : '공시 정보 없음';
      const exactWonStr = latestPt?.price ? `${latestPt.price.toLocaleString('ko-KR')}원` : '';
      const areaFloorParts = [];
      if (ds.area) areaFloorParts.push(`전용 ${ds.area.toFixed(2)}㎡`);
      if (ds.floorNm) areaFloorParts.push(`${ds.floorNm}층`);

      let multiYearHtml = '<span class="delta-badge flat">-</span>';
      if (latestPt?.price && oldestPt?.price && latestPt.year !== oldestPt.year) {
        const diff = latestPt.price - oldestPt.price;
        const pct = (diff / oldestPt.price) * 100;
        const isUp = diff > 0;
        const cls = diff === 0 ? 'flat' : isUp ? 'up' : 'down';
        const arrow = diff === 0 ? '' : isUp ? '▲ ' : '▼ ';
        multiYearHtml = `<span class="delta-badge ${cls} tabular">${oldestPt.year}년 대비 ${arrow}${Math.abs(pct).toFixed(1)}%</span>`;
      }

      return `
        <article class="kpi-card">
          <div class="kpi-card-top">
            <div class="kpi-unit-tag">
              <span class="series-dot ${dotClasses[idx % dotClasses.length]}"></span>
              <span>${escapeHtml(ds.fullLabel)}</span>
            </div>
            <span class="kpi-area-tag tabular">${escapeHtml(areaFloorParts.join(' · ') || '공동주택')}</span>
          </div>
          <div>
            <div class="kpi-price-main">
              <span class="kpi-price-kor tabular">${escapeHtml(latestPriceStr)}</span>
              <span class="kpi-price-year">${latestPt?.year ? `${latestPt.year}.01.01 기준` : ''}</span>
            </div>
            ${exactWonStr ? `<div class="price-sub-won tabular" style="margin-top:4px;">정확 공시가: ${escapeHtml(exactWonStr)}</div>` : ''}
          </div>
          <div class="kpi-metrics-foot">
            <div class="kpi-metric-pair">
              <span class="kpi-metric-label">전년 대비</span>
              ${formatDeltaBadgeHtml(latestPt?.yoyDiff ?? null, latestPt?.yoyPct ?? null)}
            </div>
            <div class="kpi-metric-pair">
              ${multiYearHtml}
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderChartSection() {
  const valid = state.datasets.filter(Boolean);
  if (!valid.length) return;

  const firstYr = valid[0].series[0]?.year;
  const lastYr = valid[0].series[valid[0].series.length - 1]?.year;
  dom['chart-section-title'].textContent = `최근 ${state.yearCount}년 공동주택 공시가격 추이 (${firstYr}~${lastYr})`;
  dom['chart-section-desc'].textContent =
    valid.length === 2
      ? `${valid[0].fullLabel} 및 ${valid[1].fullLabel}의 연도별 국토교통부 공시가격 비교 그래프`
      : `${valid[0].fullLabel}의 연도별 국토교통부 공시가격 변동 그래프`;

  const dotClasses = ['primary', 'secondary'];
  dom['chart-legend-bar'].innerHTML = valid
    .map(
      (ds, idx) => `
        <span class="legend-item">
          <span class="series-dot ${dotClasses[idx % dotClasses.length]}"></span>
          <span>${escapeHtml(ds.fullLabel)}${ds.area ? ` (${ds.area.toFixed(2)}㎡)` : ''}</span>
        </span>
      `
    )
    .join('');

  chartInstance.render({
    datasets: valid,
    chartType: state.chartType
  });
}

function renderTableSection() {
  const valid = state.datasets.filter(Boolean);
  if (!valid.length) return;

  const firstYr = valid[0].series[0]?.year;
  const lastYr = valid[0].series[valid[0].series.length - 1]?.year;
  dom['table-section-title'].textContent = `최근 ${state.yearCount}년 연도별 공시가격 상세표 (${firstYr}~${lastYr})`;

  const isDual = valid.length === 2;
  const ds1 = valid[0];
  const ds2 = isDual ? valid[1] : null;

  if (isDual) {
    dom['price-table-head'].innerHTML = `
      <tr>
        <th>기준연도</th>
        <th><span class="series-dot primary"></span>${escapeHtml(ds1.fullLabel)} 공시가격</th>
        <th>전년 대비</th>
        <th><span class="series-dot secondary"></span>${escapeHtml(ds2.fullLabel)} 공시가격</th>
        <th>전년 대비</th>
        <th>세대 간 차이</th>
        <th>단지 토지 개별공시지가</th>
      </tr>
    `;

    // 최신 연도가 위로 오도록 정렬하여 표출
    const indices = ds1.series.map((_, i) => i).reverse();
    dom['price-table-body'].innerHTML = indices
      .map((idx, rowOrder) => {
        const p1 = ds1.series[idx];
        const p2 = ds2.series[idx];
        const land = state.landPriceMap.get(p1.year);
        const gap = p1.price && p2?.price ? Math.abs(p1.price - p2.price) : null;

        return `
          <tr class="${rowOrder === 0 ? 'is-latest-row' : ''}">
            <td class="tabular">
              ${p1.year}년
              <span class="price-sub-won">${p1.year}.${p1.stdrMt}.01 기준</span>
            </td>
            <td class="tabular">
              <span class="price-main-cell">${p1.price ? formatKoreanWon(p1.price) : '미공시'}</span>
              ${p1.price ? `<span class="price-sub-won">${p1.price.toLocaleString('ko-KR')}원</span>` : ''}
            </td>
            <td>${formatCompactPctBadge(p1.yoyPct)}</td>
            <td class="tabular">
              <span class="price-main-cell">${p2?.price ? formatKoreanWon(p2.price) : '미공시'}</span>
              ${p2?.price ? `<span class="price-sub-won">${p2.price.toLocaleString('ko-KR')}원</span>` : ''}
            </td>
            <td>${formatCompactPctBadge(p2?.yoyPct ?? null)}</td>
            <td class="tabular">
              ${gap !== null ? formatKoreanWon(gap) : '-'}
            </td>
            <td class="tabular">
              ${land?.jiga ? `${land.jiga.toLocaleString('ko-KR')}원/㎡` : '-'}
            </td>
          </tr>
        `;
      })
      .join('');
  } else {
    dom['price-table-head'].innerHTML = `
      <tr>
        <th>기준연도</th>
        <th>동·호수 (전용면적)</th>
        <th>공동주택 공시가격</th>
        <th>전년 대비 증감</th>
        <th>전용 ㎡당 공시가</th>
        <th>단지 토지 개별공시지가</th>
      </tr>
    `;

    const indices = ds1.series.map((_, i) => i).reverse();
    dom['price-table-body'].innerHTML = indices
      .map((idx, rowOrder) => {
        const pt = ds1.series[idx];
        const land = state.landPriceMap.get(pt.year);
        const perSqm = pt.price && pt.area ? Math.round(pt.price / pt.area) : null;

        return `
          <tr class="${rowOrder === 0 ? 'is-latest-row' : ''}">
            <td class="tabular">
              ${pt.year}년
              <span class="price-sub-won">${pt.year}.${pt.stdrMt}.01 기준</span>
            </td>
            <td class="tabular">
              ${escapeHtml(ds1.fullLabel)}
              <span class="price-sub-won">${pt.area ? `전용 ${pt.area.toFixed(2)}㎡` : '-'}${pt.floorNm ? ` · ${escapeHtml(pt.floorNm)}층` : ''}</span>
            </td>
            <td class="tabular">
              <span class="price-main-cell">${pt.price ? formatKoreanWon(pt.price) : '미공시'}</span>
              ${pt.price ? `<span class="price-sub-won">${pt.price.toLocaleString('ko-KR')}원</span>` : ''}
            </td>
            <td>${formatDeltaBadgeHtml(pt.yoyDiff, pt.yoyPct)}</td>
            <td class="tabular">
              ${perSqm ? `${Math.round(perSqm / 10000).toLocaleString('ko-KR')}만 원/㎡` : '-'}
              ${perSqm ? `<span class="price-sub-won">${perSqm.toLocaleString('ko-KR')}원/㎡</span>` : ''}
            </td>
            <td class="tabular">
              ${land?.jiga ? `${land.jiga.toLocaleString('ko-KR')}원/㎡` : '-'}
            </td>
          </tr>
        `;
      })
      .join('');
  }
}

async function refreshUnitSeriesData() {
  const dir = state.directory;
  if (!dir) return;

  hideErrorBanner();
  setApiStatus('loading', '실시간 공시가격 조회 중…');

  try {
    const pDongObj = dir.dongs.find((d) => d.normDong === state.primaryDong) || dir.dongs[0];
    const pHoObj = pDongObj.hos.find((h) => h.normHo === state.primaryHo) || pDongObj.hos[0];

    const unitRequests = [{ dongObj: pDongObj, hoObj: pHoObj }];

    if (state.compareDong && state.compareHo) {
      const cDongObj = dir.dongs.find((d) => d.normDong === state.compareDong);
      const cHoObj = cDongObj?.hos.find((h) => h.normHo === state.compareHo);
      if (
        cDongObj &&
        cHoObj &&
        !(cDongObj.normDong === pDongObj.normDong && cHoObj.normHo === pHoObj.normHo)
      ) {
        unitRequests.push({ dongObj: cDongObj, hoObj: cHoObj });
      }
    }

    const years = Array.from(
      { length: state.yearCount },
      (_, idx) => dir.latestYear - state.yearCount + 1 + idx
    );

    const [datasets, landMap] = await Promise.all([
      loadUnitsHistory(dir, unitRequests, state.yearCount),
      loadLandPriceMap(dir.pnu, years)
    ]);

    state.datasets = datasets;
    state.landPriceMap = landMap;

    renderComplexHeader();
    renderKpiCards();
    renderChartSection();
    renderTableSection();
    updateFeaturedBarHighlight();
    syncStateToUrl();

    setApiStatus('ok', '실시간 공공데이터 연동됨');
  } catch (err) {
    setApiStatus('error', '공공데이터 조회 오류');
    showErrorBanner('공시가격 시계열 조회 실패', err.message || '알 수 없는 오류가 발생했습니다.');
  }
}

async function selectComplex(complexMeta, overrideUnits = null) {
  state.activeComplex = { ...complexMeta };
  state.isLoading = true;
  hideErrorBanner();
  renderQuickComplexChips();
  renderLoadingSkeletons();
  setApiStatus('loading', '단지 동·호수 목록 불러오는 중…');

  dom['complex-name-heading'].textContent = complexMeta.name || '단지 정보 불러오는 중…';
  dom['complex-unit-count-badge'].textContent = '조회 중…';

  if (overrideUnits) {
    state.primaryDong = overrideUnits.primaryDong || '';
    state.primaryHo = overrideUnits.primaryHo || '';
    state.compareDong = overrideUnits.compareDong || '';
    state.compareHo = overrideUnits.compareHo || '';
  } else if (complexMeta.pnu === DEFAULT_COMPLEX.pnu) {
    state.primaryDong = DEFAULT_COMPLEX.defaultPrimary.dong;
    state.primaryHo = DEFAULT_COMPLEX.defaultPrimary.ho;
    state.compareDong = DEFAULT_COMPLEX.defaultSecondary.dong;
    state.compareHo = DEFAULT_COMPLEX.defaultSecondary.ho;
  } else {
    state.primaryDong = '';
    state.primaryHo = '';
    state.compareDong = '';
    state.compareHo = '';
  }

  try {
    const dir = await loadComplexDirectory(complexMeta.pnu);
    state.directory = dir;

    if (!state.primaryDong) {
      state.primaryDong = dir.dongs[0]?.normDong || '';
      state.primaryHo = dir.dongs[0]?.hos[0]?.normHo || '';
    }

    populateDongHoSelectors();
    await refreshUnitSeriesData();
  } catch (err) {
    setApiStatus('error', '연동 확인 필요');
    showErrorBanner(
      '공공데이터 실시간 조회 실패',
      err.message || '브이월드 API 응답을 가져오지 못했습니다. 인증키 및 등록 도메인 설정을 확인해 주세요.'
    );
  } finally {
    state.isLoading = false;
  }
}

async function handleApartmentSearch(e) {
  e.preventDefault();
  const query = dom['apt-search-input'].value.trim();
  if (!query) {
    dom['apt-search-input'].focus();
    return;
  }

  setApiStatus('loading', `"${query}" 단지 검색 중…`);
  dom['btn-submit-search'].disabled = true;
  dom['btn-submit-search'].textContent = '검색 중…';
  hideErrorBanner();

  try {
    const items = await searchApartments(query);
    dom['search-results-dropdown'].hidden = false;
    dom['search-results-count'].textContent = `"${query}" 검색 결과 ${items.length}건 — 조회할 단지를 선택하세요`;

    if (items.length === 0) {
      dom['search-result-list'].innerHTML = `
        <li style="padding:1.2rem;text-align:center;color:var(--text-muted);font-size:0.86rem;">
          일치하는 아파트 단지를 찾지 못했습니다. '반포자이', '방배동 424-28'처럼 단지명 또는 지번으로 검색해 보세요.
        </li>
      `;
    } else {
      dom['search-result-list'].innerHTML = items
        .map((it, idx) => {
          const addrLine = [it.parcelAddr, it.roadAddr].filter(Boolean).join(' · ');
          return `
            <li class="search-result-item">
              <button type="button" class="search-result-btn" data-idx="${idx}">
                <div class="search-result-main">
                  <div class="search-result-title">
                    <span>${escapeHtml(it.title)}</span>
                    <span class="search-result-cat">${escapeHtml(it.category)}</span>
                  </div>
                  <div class="search-result-addr">${escapeHtml(addrLine || '주소 정보 확인')}</div>
                </div>
                <span class="search-result-action">동·호수 선택 →</span>
              </button>
            </li>
          `;
        })
        .join('');

      dom['search-result-list'].querySelectorAll('.search-result-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const picked = items[parseInt(btn.dataset.idx, 10)];
          if (!picked) return;
          dom['search-results-dropdown'].hidden = true;
          setApiStatus('loading', '필지고유번호(PNU) 확인 중…');
          try {
            const pnu = await resolvePnuForItem(picked);
            await selectComplex({
              id: `apt-${pnu}`,
              name: picked.title,
              shortName: picked.title,
              pnu,
              parcelAddr: picked.parcelAddr,
              roadAddr: picked.roadAddr
            });
          } catch (err) {
            setApiStatus('error', '단지 식별 실패');
            showErrorBanner('단지 필지 확인 실패', err.message);
          }
        });
      });
    }

    setApiStatus('ok', '실시간 공공데이터 연동됨');
  } catch (err) {
    setApiStatus('error', '검색 오류');
    showErrorBanner('아파트 검색 중 오류 발생', err.message);
  } finally {
    dom['btn-submit-search'].disabled = false;
    dom['btn-submit-search'].textContent = '단지 검색';
  }
}

function downloadCsv() {
  const valid = state.datasets.filter(Boolean);
  if (!valid.length) return;

  const complexTitle = (state.directory?.aphusNm || state.activeComplex.shortName || '아파트').replace(/,/g, ' ');
  const lines = [];

  if (valid.length === 2) {
    const [d1, d2] = valid;
    lines.push(['기준연도', `${d1.fullLabel}_공시가격(원)`, `${d1.fullLabel}_전년대비(%)`, `${d2.fullLabel}_공시가격(원)`, `${d2.fullLabel}_전년대비(%)`, '단지_개별공시지가(원/㎡)'].join(','));
    for (let i = d1.series.length - 1; i >= 0; i--) {
      const p1 = d1.series[i];
      const p2 = d2.series[i];
      const land = state.landPriceMap.get(p1.year);
      lines.push([
        p1.year,
        p1.price ?? '',
        p1.yoyPct !== null ? p1.yoyPct.toFixed(2) : '',
        p2?.price ?? '',
        p2?.yoyPct !== null && p2?.yoyPct !== undefined ? p2.yoyPct.toFixed(2) : '',
        land?.jiga ?? ''
      ].join(','));
    }
  } else {
    const d1 = valid[0];
    lines.push(['기준연도', '동', '호', '전용면적(㎡)', '공시가격(원)', '전년대비증감(원)', '전년대비(%)', '단지_개별공시지가(원/㎡)'].join(','));
    for (let i = d1.series.length - 1; i >= 0; i--) {
      const pt = d1.series[i];
      const land = state.landPriceMap.get(pt.year);
      lines.push([
        pt.year,
        d1.dongLabel,
        d1.hoLabel,
        pt.area || '',
        pt.price ?? '',
        pt.yoyDiff ?? '',
        pt.yoyPct !== null ? pt.yoyPct.toFixed(2) : '',
        land?.jiga ?? ''
      ].join(','));
    }
  }

  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${complexTitle}_공시가격_${state.yearCount}년.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function bindEvents() {
  // 검색 폼
  dom['apt-search-form'].addEventListener('submit', handleApartmentSearch);
  dom['apt-search-input'].addEventListener('input', () => {
    dom['btn-clear-search'].hidden = !dom['apt-search-input'].value;
  });
  dom['btn-clear-search'].addEventListener('click', () => {
    dom['apt-search-input'].value = '';
    dom['btn-clear-search'].hidden = true;
    dom['search-results-dropdown'].hidden = true;
    dom['apt-search-input'].focus();
  });
  dom['btn-close-search-results'].addEventListener('click', () => {
    dom['search-results-dropdown'].hidden = true;
  });

  // 에러 배너 재시도
  dom['btn-retry-load'].addEventListener('click', () => {
    selectComplex(state.activeComplex, {
      primaryDong: state.primaryDong,
      primaryHo: state.primaryHo,
      compareDong: state.compareDong,
      compareHo: state.compareHo
    });
  });

  // 기본 관심 세대 빠른 버튼 (롯데캐슬아르떼 103동 1302호 & 111동 1501호)
  dom['btn-preset-both'].addEventListener('click', () => {
    state.primaryDong = '103';
    state.primaryHo = '1302';
    state.compareDong = '111';
    state.compareHo = '1501';
    populateDongHoSelectors();
    refreshUnitSeriesData();
  });

  dom['btn-preset-103'].addEventListener('click', () => {
    state.primaryDong = '103';
    state.primaryHo = '1302';
    state.compareDong = '';
    state.compareHo = '';
    populateDongHoSelectors();
    refreshUnitSeriesData();
  });

  dom['btn-preset-111'].addEventListener('click', () => {
    state.primaryDong = '111';
    state.primaryHo = '1501';
    state.compareDong = '';
    state.compareHo = '';
    populateDongHoSelectors();
    refreshUnitSeriesData();
  });

  // 동·호수 드롭다운 변경
  dom['primary-dong-select'].addEventListener('change', (e) => {
    state.primaryDong = e.target.value;
    const dObj = state.directory?.dongs.find((d) => d.normDong === state.primaryDong);
    state.primaryHo = dObj?.hos[0]?.normHo || '';
    populateDongHoSelectors();
    refreshUnitSeriesData();
  });

  dom['primary-ho-select'].addEventListener('change', (e) => {
    state.primaryHo = e.target.value;
    updateFeaturedBarHighlight();
    refreshUnitSeriesData();
  });

  dom['compare-dong-select'].addEventListener('change', (e) => {
    state.compareDong = e.target.value;
    if (!state.compareDong) {
      state.compareHo = '';
    } else {
      const cObj = state.directory?.dongs.find((d) => d.normDong === state.compareDong);
      state.compareHo = cObj?.hos[0]?.normHo || '';
    }
    populateDongHoSelectors();
    refreshUnitSeriesData();
  });

  dom['compare-ho-select'].addEventListener('change', (e) => {
    state.compareHo = e.target.value;
    updateFeaturedBarHighlight();
    refreshUnitSeriesData();
  });

  // 조회 기간 (5년 기본 / 3년 / 10년)
  dom['year-range-group'].querySelectorAll('.segmented-btn').forEach((btn) => {
    btn.classList.toggle('is-active', parseInt(btn.dataset.years, 10) === state.yearCount);
    btn.addEventListener('click', () => {
      const yrs = parseInt(btn.dataset.years, 10);
      if (yrs === state.yearCount) return;
      state.yearCount = yrs;
      dom['year-range-group'].querySelectorAll('.segmented-btn').forEach((b) => {
        b.classList.toggle('is-active', parseInt(b.dataset.years, 10) === yrs);
      });
      refreshUnitSeriesData();
    });
  });

  // 차트 유형 (꺾은선 / 막대)
  dom['chart-type-group'].querySelectorAll('.segmented-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.chartType;
      if (t === state.chartType) return;
      state.chartType = t;
      dom['chart-type-group'].querySelectorAll('.segmented-btn').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.chartType === t);
      });
      renderChartSection();
    });
  });

  // CSV 다운로드
  dom['btn-download-csv'].addEventListener('click', downloadCsv);

  // API 인증키 모달
  dom['btn-open-api-modal'].addEventListener('click', () => {
    const cfg = getApiConfig();
    dom['input-vworld-key'].value = cfg.key;
    dom['input-vworld-domain'].value = cfg.domain;
    dom['api-modal-backdrop'].hidden = false;
  });

  dom['btn-close-api-modal'].addEventListener('click', () => {
    dom['api-modal-backdrop'].hidden = true;
  });

  dom['api-modal-backdrop'].addEventListener('click', (e) => {
    if (e.target === dom['api-modal-backdrop']) {
      dom['api-modal-backdrop'].hidden = true;
    }
  });

  dom['btn-reset-api-default'].addEventListener('click', () => {
    resetApiConfig();
    clearDataCache();
    const cfg = getApiConfig();
    dom['input-vworld-key'].value = cfg.key;
    dom['input-vworld-domain'].value = cfg.domain;
  });

  dom['btn-save-api-config'].addEventListener('click', () => {
    saveApiConfig(dom['input-vworld-key'].value, dom['input-vworld-domain'].value);
    clearDataCache();
    dom['api-modal-backdrop'].hidden = true;
    selectComplex(state.activeComplex, {
      primaryDong: state.primaryDong,
      primaryHo: state.primaryHo,
      compareDong: state.compareDong,
      compareHo: state.compareHo
    });
  });
}

function bootstrap() {
  initDomRefs();
  chartInstance = new OfficialPriceChart(
    dom['chart-stage'],
    dom['price-chart-svg'],
    dom['chart-tooltip']
  );

  parseUrlParamsIntoState();
  bindEvents();
  renderQuickComplexChips();

  selectComplex(state.activeComplex, {
    primaryDong: state.primaryDong,
    primaryHo: state.primaryHo,
    compareDong: state.compareDong,
    compareHo: state.compareHo
  });
}

document.addEventListener('DOMContentLoaded', bootstrap);
