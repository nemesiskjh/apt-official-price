/**
 * 아파트 실거래가 · 공시가격 대시보드 — 메인 컨트롤러
 * - 최상위 탭: 실거래가(기본 롯데캐슬아르떼 전용 84㎡) / 공시가격(103동 1302호 · 111동 1501호)
 * - 전국 아파트 단지명/주소 실시간 검색 (두 화면 공유)
 * - 동·호수(공시가격) 또는 평형(실거래가)을 '대시보드' 및 '빠른 단지 선택'에 추가/삭제
 */

import {
  DEFAULT_COMPLEX,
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
import {
  getQuickComplexes,
  addQuickComplex,
  removeQuickComplex,
  hasQuickComplex,
  resetQuickComplexes,
  getDashboardItems,
  addDashboardItem,
  removeDashboardItem,
  hasDashboardItem,
  dashboardItemId,
  makeItemKey
} from './userLists.js';
import { saveTradeKey, getSavedTradeKey, hasTradeKey } from './tradeApi.js';
import {
  initTradeView,
  showTradeComplex,
  reloadTrade,
  getTradeSelection,
  fetchTradeSummary,
  areaTitle
} from './tradeView.js';
import { initTaxCalculator, updateTaxCalculatorContext } from './taxCalc.js';
import { initRegionView, activateRegionView } from './regionView.js';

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
  isLoading: false,
  view: 'official', // 'official' | 'trade'
  officialPnu: null, // 공시가격 화면에 로드된 단지
  tradeArea: null,
  pending: {} // 다른 탭에서 선택한 단지의 동·호수 / 평형 (탭 전환 시 적용)
};

const STORAGE_VIEW = 'apt_last_view_v1';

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
    'vworld-key-status',
    'input-vworld-domain',
    'btn-reset-api-default',
    'btn-save-api-config',
    'btn-reset-quick',
    'tab-trade',
    'tab-official',
    'tab-region',
    'view-official',
    'view-trade',
    'view-region',
    'search-panel-section',
    'dashboard-section',
    'dashboard-grid',
    'dashboard-count',
    'btn-official-add-dashboard',
    'btn-official-add-quick',
    'btn-trade-add-dashboard',
    'btn-trade-add-quick',
    'trade-modal-backdrop',
    'btn-close-trade-modal',
    'input-trade-key',
    'trade-key-status',
    'btn-clear-trade-key',
    'btn-save-trade-key',
    'toast'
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
  const viewParam = sp.get('view');
  const areaParam = parseInt(sp.get('area') || '', 10);

  let savedView = null;
  try {
    savedView = localStorage.getItem(STORAGE_VIEW);
  } catch {
    // ignore
  }
  const initialView = viewParam || savedView;
  if (initialView === 'trade' || initialView === 'official' || initialView === 'region') state.view = initialView;
  if (Number.isFinite(areaParam) && areaParam > 0) state.pending.area = areaParam;

  if (pnu && /^\d{19}$/.test(pnu)) {
    const matchedQuick = getQuickComplexes().find((c) => c.pnu === pnu);
    if (matchedQuick) {
      state.activeComplex = complexFields(matchedQuick);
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

  if ([3, 5, 10, 20].includes(years)) {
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
    url.searchParams.set('view', state.view);
    if (state.view === 'trade' && state.tradeArea) url.searchParams.set('area', String(state.tradeArea));
    window.history.replaceState({}, '', url.toString());
  } catch {
    // ignore history errors
  }
}

/** 단지 식별 정보만 추출 (동·호수/평형 정보 제외) */
function complexFields(c) {
  return {
    id: c.id || `apt-${c.pnu}`,
    name: c.name,
    shortName: c.shortName || c.name,
    pnu: c.pnu,
    parcelAddr: c.parcelAddr || '',
    roadAddr: c.roadAddr || ''
  };
}

function chipLabel(item) {
  const base = item.shortName || item.name || '단지';
  const parts = [];
  if (item.dong) parts.push(`${item.dong}동`);
  if (item.ho) parts.push(`${item.ho}호`);
  if (item.area) parts.push(`${item.area}㎡`);
  if (parts.length) return `${base} ${parts.join(' ')}`;
  return item.pnu === DEFAULT_COMPLEX.pnu ? `${base} (기본)` : base;
}

function isChipActive(item) {
  if (item.pnu !== state.activeComplex.pnu) return false;
  if (state.view === 'official' && item.dong) {
    return item.dong === state.primaryDong && item.ho === state.primaryHo;
  }
  if (state.view === 'trade' && item.area) {
    return Number(item.area) === Number(state.tradeArea);
  }
  return true;
}

function unitsFromItem(item) {
  return item.dong
    ? { primaryDong: item.dong, primaryHo: item.ho, compareDong: '', compareHo: '' }
    : null;
}

/** 단지 선택의 단일 진입점: 현재 탭(공시가격/실거래가)에 맞춰 로드 */
function openComplex(meta, { units = null, area = null } = {}) {
  state.activeComplex = complexFields(meta);
  dom['search-results-dropdown'].hidden = true;

  if (state.view === 'trade') {
    state.pending = { units }; // 공시가격 탭으로 전환할 때 적용
    renderQuickComplexChips();
    showTradeComplex(state.activeComplex, area);
    syncStateToUrl();
  } else {
    state.pending = {};
    selectComplex(state.activeComplex, units);
  }
}

function renderQuickComplexChips() {
  const container = dom['quick-complex-chips'];
  const list = getQuickComplexes();

  if (!list.length) {
    container.innerHTML =
      '<span class="quick-empty">목록이 비었습니다. 단지를 검색해 선택한 뒤 [빠른 단지 선택에 추가]를 눌러 보세요.</span>';
    return;
  }

  container.innerHTML = list
    .map((item) => {
      const isActive = isChipActive(item);
      return `
      <span class="preset-chip-wrap ${isActive ? 'is-active' : ''}">
        <button type="button" class="preset-chip ${isActive ? 'is-active' : ''}" data-id="${escapeHtml(item.id)}">
          ${escapeHtml(chipLabel(item))}
        </button>
        <button type="button" class="chip-remove" data-remove-id="${escapeHtml(item.id)}"
          aria-label="${escapeHtml(chipLabel(item))} 빠른 선택에서 삭제" title="삭제">×</button>
      </span>
    `;
    })
    .join('');

  container.querySelectorAll('.preset-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = getQuickComplexes().find((c) => c.id === btn.dataset.id);
      if (!target) return;
      openComplex(target, { units: unitsFromItem(target), area: target.area || null });
    });
  });

  container.querySelectorAll('.chip-remove').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const target = getQuickComplexes().find((c) => c.id === btn.dataset.removeId);
      removeQuickComplex(btn.dataset.removeId);
      renderQuickComplexChips();
      updateAddButtons();
      if (target) showToast(`'${chipLabel(target)}'을(를) 빠른 단지 선택에서 삭제했습니다.`);
    });
  });
}

function updateFeaturedBarHighlight() {
  updateAddButtons();
  renderQuickComplexChips();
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
    const landMt = latestLand.stdrMt || '01';
    const landDateTxt = `${latestYr}.${landMt}.01 기준`;
    const pubTxt = latestLand.pblntfDe ? ` (공시 ${latestLand.pblntfDe.replace(/-/g, '.')})` : '';
    dom['land-jiga-label'].textContent = `단지 토지 개별공시지가 (${landDateTxt}${pubTxt})`;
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

      const refDateTxt = latestPt?.year
        ? `${latestPt.year}.${latestPt.stdrMt || '01'}.01 기준`
        : '';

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
              <span class="kpi-price-year">${refDateTxt}</span>
            </div>
            ${exactWonStr ? `<div class="price-sub-won tabular" style="margin-top:4px;">정확 공시가: ${escapeHtml(exactWonStr)}${latestPt?.lastUpdtDt ? ` · 갱신 ${escapeHtml(latestPt.lastUpdtDt.replace(/-/g, '.'))}` : ''}</div>` : ''}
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
              ${land?.jiga ? `${land.jiga.toLocaleString('ko-KR')}원/㎡<span class="price-sub-won">${p1.year}.${land.stdrMt || '01'}.01 기준</span>` : '-'}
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
              ${land?.jiga ? `${land.jiga.toLocaleString('ko-KR')}원/㎡<span class="price-sub-won">${pt.year}.${land.stdrMt || '01'}.01 기준</span>` : '-'}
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
    syncTaxCalculator();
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

    state.officialPnu = complexMeta.pnu;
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
                <span class="search-result-action">${state.view === 'trade' ? '평형 선택 →' : '동·호수 선택 →'}</span>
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
            openComplex({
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

/* ==========================================================================
 * 토스트 / 추가 버튼 / 내 대시보드 / 탭 전환
 * ======================================================================== */

let toastTimer = null;
function showToast(message) {
  const el = dom['toast'];
  el.textContent = message;
  el.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.hidden = true;
  }, 2600);
}

/** 공시가격 화면에서 현재 선택된 단지 + 동·호수 */
function currentOfficialSelection() {
  const dir = state.directory;
  if (!dir || dir.pnu !== state.activeComplex.pnu) return null;
  if (!state.primaryDong || !state.primaryHo) return null;
  return { ...complexFields(state.activeComplex), dong: state.primaryDong, ho: state.primaryHo };
}

/** 실거래가 화면에서 현재 선택된 단지 + 평형 */
function currentTradeSelection() {
  const ts = getTradeSelection();
  if (!ts || !ts.area) return null;
  return { ...complexFields(ts.complex), area: ts.area };
}

function setToggleBtn(btn, { on, disabled, offText, onText }) {
  btn.disabled = Boolean(disabled);
  btn.classList.toggle('is-on', Boolean(on));
  btn.textContent = on ? onText : offText;
}

function updateAddButtons() {
  if (!dom['btn-official-add-dashboard']) return;

  const osel = currentOfficialSelection();
  setToggleBtn(dom['btn-official-add-dashboard'], {
    on: osel && hasDashboardItem({ ...osel, kind: 'official' }),
    disabled: !osel,
    offText: '＋ 대시보드에 추가',
    onText: '✓ 대시보드에 추가됨 (해제)'
  });
  setToggleBtn(dom['btn-official-add-quick'], {
    on: osel && hasQuickComplex(osel),
    disabled: !osel,
    offText: '＋ 빠른 단지 선택에 추가',
    onText: '✓ 빠른 단지 선택에 추가됨 (해제)'
  });

  const tsel = currentTradeSelection();
  setToggleBtn(dom['btn-trade-add-dashboard'], {
    on: tsel && hasDashboardItem({ ...tsel, kind: 'trade' }),
    disabled: !tsel,
    offText: '＋ 대시보드에 추가',
    onText: '✓ 대시보드에 추가됨 (해제)'
  });
  setToggleBtn(dom['btn-trade-add-quick'], {
    on: tsel && hasQuickComplex(tsel),
    disabled: !tsel,
    offText: '＋ 빠른 단지 선택에 추가',
    onText: '✓ 빠른 단지 선택에 추가됨 (해제)'
  });
}

function toggleQuick(sel) {
  if (!sel) return;
  if (hasQuickComplex(sel)) {
    removeQuickComplex(makeItemKey(sel));
    showToast(`'${chipLabel(sel)}'을(를) 빠른 단지 선택에서 삭제했습니다.`);
  } else {
    addQuickComplex(sel);
    showToast(`'${chipLabel(sel)}'을(를) 빠른 단지 선택에 추가했습니다.`);
  }
  renderQuickComplexChips();
  updateAddButtons();
}

function toggleDashboard(sel, kind) {
  if (!sel) return;
  const item = { ...sel, kind };
  const id = dashboardItemId(item);
  const label = `${sel.shortName} ${kind === 'trade' ? `${sel.area}㎡ 실거래가` : `${sel.dong}동 ${sel.ho}호 공시가격`}`;
  if (hasDashboardItem(item)) {
    removeDashboardItem(id);
    dashCache.delete(id);
    showToast(`'${label}'을(를) 대시보드에서 삭제했습니다.`);
  } else {
    addDashboardItem(item);
    showToast(`'${label}'을(를) 대시보드에 추가했습니다.`);
  }
  renderDashboard();
  updateAddButtons();
}

/* ---------- 내 대시보드 ---------- */

const dashCache = new Map(); // id -> { status: 'loading' | 'ok' | 'error', data?, message? }

async function loadOfficialDashData(item) {
  const dir = await loadComplexDirectory(item.pnu);
  const dongObj = dir.dongs.find((d) => d.normDong === normDong(item.dong));
  const hoObj = dongObj?.hos.find((h) => h.normHo === normHo(item.ho));
  if (!dongObj || !hoObj) throw new Error('저장한 동·호수를 단지 정보에서 찾지 못했습니다.');
  const [ds] = await loadUnitsHistory(dir, [{ dongObj, hoObj }], 5);
  const withPrice = ds.series.filter((p) => p.price);
  return { latest: withPrice[withPrice.length - 1] || null, area: ds.area, floorNm: ds.floorNm };
}

function dashBodyHtml(item) {
  const c = dashCache.get(item.id);
  if (!c || c.status === 'loading') {
    return `
      <div class="skeleton-box" style="height:30px;width:70%;"></div>
      <div class="skeleton-box" style="height:16px;width:85%;margin-top:8px;"></div>`;
  }
  if (c.status === 'error') {
    return `<div class="dash-error">${escapeHtml(c.message)}</div>`;
  }

  if (item.kind === 'trade') {
    const st = c.data.stats;
    if (!st.latest) {
      return '<div class="dash-error">최근 12개월 이 평형의 거래가 없습니다.</div>';
    }
    const L = st.latest;
    const unit = [L.dong ? `${L.dong}${/동$/.test(L.dong) ? '' : '동'}` : '', L.floor ? `${L.floor}층` : '']
      .filter(Boolean)
      .join(' ');
    let delta = '<span class="delta-badge flat">직전 거래 없음</span>';
    if (st.prev?.price) {
      const pct = ((L.price - st.prev.price) / st.prev.price) * 100;
      delta = formatCompactPctBadge(pct).replace('</span>', ' <small>직전 거래 대비</small></span>');
    }
    return `
      <div class="dash-price tabular">${escapeHtml(formatKoreanWon(L.price))}</div>
      <div class="dash-meta">${escapeHtml(L.date.replace(/-/g, '.'))} 계약${unit ? ` · ${escapeHtml(unit)}` : ''}</div>
      <div class="dash-foot">${delta}
        ${st.recentAvg ? `<span class="dash-sub-metric">3개월 평균 ${escapeHtml(formatKoreanWon(Math.round(st.recentAvg)))}</span>` : ''}
      </div>`;
  }

  const { latest, area, floorNm } = c.data;
  if (!latest) return '<div class="dash-error">공시가격 정보가 없습니다.</div>';
  return `
    <div class="dash-price tabular">${escapeHtml(formatKoreanWon(latest.price))}</div>
    <div class="dash-meta">${latest.year}.${latest.stdrMt || '01'}.01 기준${area ? ` · 전용 ${area.toFixed(2)}㎡` : ''}${floorNm ? ` · ${escapeHtml(floorNm)}층` : ''}</div>
    <div class="dash-foot">${formatCompactPctBadge(latest.yoyPct ?? null)}<span class="dash-sub-metric">전년 대비</span></div>`;
}

function dashCardHtml(item) {
  const isTrade = item.kind === 'trade';
  const unitText = isTrade ? areaTitle(item.area) : `${item.dong}동 ${item.ho}호`;
  const id = escapeHtml(item.id);
  return `
    <article class="dash-card ${isTrade ? 'is-trade' : 'is-official'}" data-id="${id}">
      <button type="button" class="dash-remove" data-dash-remove="${id}" aria-label="대시보드에서 삭제" title="대시보드에서 삭제">×</button>
      <div class="dash-open" role="button" tabindex="0" data-dash-open="${id}">
        <span class="dash-kind ${isTrade ? 'is-trade' : 'is-official'}">${isTrade ? '실거래가' : '공시가격'}</span>
        <div class="dash-title">${escapeHtml(item.shortName || item.name)}</div>
        <div class="dash-unit">${escapeHtml(unitText)}</div>
        <div class="dash-body">${dashBodyHtml(item)}</div>
      </div>
    </article>`;
}

function updateDashCard(item) {
  const body = dom['dashboard-grid'].querySelector(`[data-id="${CSS.escape(item.id)}"] .dash-body`);
  if (body) body.innerHTML = dashBodyHtml(item);
}

async function loadDashItem(item) {
  if (dashCache.has(item.id)) return;
  dashCache.set(item.id, { status: 'loading' });

  try {
    let data;
    if (item.kind === 'trade') {
      if (!hasTradeKey()) {
        dashCache.set(item.id, {
          status: 'error',
          message: '실거래가 API 인증키를 입력하면 최근 거래가 표시됩니다.'
        });
        updateDashCard(item);
        return;
      }
      data = await fetchTradeSummary(complexFields(item), Number(item.area), 12);
    } else {
      data = await loadOfficialDashData(item);
    }
    dashCache.set(item.id, { status: 'ok', data });
  } catch (err) {
    dashCache.set(item.id, { status: 'error', message: err.message || '조회에 실패했습니다.' });
  }
  if (getDashboardItems().some((d) => d.id === item.id)) updateDashCard(item);
}

function renderDashboard() {
  const items = getDashboardItems();
  dom['dashboard-count'].textContent = `${items.length}개`;

  if (!items.length) {
    dom['dashboard-grid'].innerHTML = `
      <div class="dashboard-empty">
        아직 추가한 항목이 없습니다. 단지를 검색해 동·호수(공시가격) 또는 평형(실거래가)을 고른 뒤
        <strong>＋ 대시보드에 추가</strong> 버튼을 눌러 보세요.
      </div>`;
    return;
  }

  dom['dashboard-grid'].innerHTML = items.map(dashCardHtml).join('');
  items.forEach((item) => {
    loadDashItem(item);
  });
}

function openDashItem(item) {
  const meta = complexFields(item);
  const isTrade = item.kind === 'trade';
  const targetView = isTrade ? 'trade' : 'official';
  const units = isTrade ? null : unitsFromItem(item);
  const area = isTrade ? Number(item.area) : null;

  if (state.view === targetView) {
    openComplex(meta, { units, area });
  } else {
    state.activeComplex = meta;
    state.pending = { units, area };
    setView(targetView);
  }
  dom[`view-${targetView}`].scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- 탭 전환 ---------- */

function applyViewUi() {
  const isTrade = state.view === 'trade';
  const isOfficial = state.view === 'official';
  const isRegion = state.view === 'region';

  dom['tab-trade'].classList.toggle('is-active', isTrade);
  dom['tab-official'].classList.toggle('is-active', isOfficial);
  dom['tab-region'].classList.toggle('is-active', isRegion);

  dom['tab-trade'].setAttribute('aria-selected', String(isTrade));
  dom['tab-official'].setAttribute('aria-selected', String(isOfficial));
  dom['tab-region'].setAttribute('aria-selected', String(isRegion));

  dom['view-trade'].hidden = !isTrade;
  dom['view-official'].hidden = !isOfficial;
  dom['view-region'].hidden = !isRegion;

  if (dom['search-panel-section']) dom['search-panel-section'].hidden = isRegion;
  if (dom['dashboard-section']) dom['dashboard-section'].hidden = isRegion;
}

/** 현재 탭에 맞는 데이터를 (필요 시) 불러온다 */
function activateView() {
  const pending = state.pending || {};

  if (state.view === 'region') {
    activateRegionView();
  } else if (state.view === 'trade') {
    state.pending = { units: pending.units || null };
    showTradeComplex(state.activeComplex, pending.area || null);
  } else {
    state.pending = {};
    if (state.officialPnu !== state.activeComplex.pnu || pending.units) {
      selectComplex(state.activeComplex, pending.units || null);
    }
  }
  renderQuickComplexChips();
  updateAddButtons();
  syncStateToUrl();
}

function setView(view) {
  if (view !== 'official' && view !== 'trade' && view !== 'region') return;
  state.view = view;
  try {
    localStorage.setItem(STORAGE_VIEW, view);
  } catch {
    // ignore
  }
  applyViewUi();
  activateView();
}

/* ---------- 실거래가 API 키 모달 ---------- */

function updateTradeKeyStatus() {
  if (!dom['trade-key-status']) return;
  const hasCustom = Boolean(getSavedTradeKey());
  dom['trade-key-status'].textContent = hasCustom
    ? '현재 상태: 사용자 인증키 저장됨 (보안상 표시하지 않음 · 변경 시에만 새 키 입력)'
    : '현재 상태: 기본 제공 인증키 사용 중 (보안상 표시하지 않음)';
}

function openTradeKeyModal() {
  dom['input-trade-key'].value = '';
  updateTradeKeyStatus();
  dom['trade-modal-backdrop'].hidden = false;
  dom['input-trade-key'].focus();
}

function bindNewEvents() {
  // 최상위 탭
  [dom['tab-trade'], dom['tab-official'], dom['tab-region']].forEach((tab) => {
    tab.addEventListener('click', () => setView(tab.dataset.view));
  });

  // 공시가격 화면: 현재 동·호수를 대시보드 / 빠른 단지 선택에 추가
  dom['btn-official-add-dashboard'].addEventListener('click', () =>
    toggleDashboard(currentOfficialSelection(), 'official')
  );
  dom['btn-official-add-quick'].addEventListener('click', () => toggleQuick(currentOfficialSelection()));

  // 빠른 단지 선택 기본 목록 복원
  dom['btn-reset-quick'].addEventListener('click', () => {
    resetQuickComplexes();
    renderQuickComplexChips();
    updateAddButtons();
    showToast('빠른 단지 선택을 기본 목록으로 복원했습니다.');
  });

  // 대시보드 카드: 열기 / 삭제 (이벤트 위임)
  dom['dashboard-grid'].addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-dash-remove]');
    if (removeBtn) {
      const id = removeBtn.dataset.dashRemove;
      removeDashboardItem(id);
      dashCache.delete(id);
      renderDashboard();
      updateAddButtons();
      showToast('대시보드에서 삭제했습니다.');
      return;
    }
    const openEl = e.target.closest('[data-dash-open]');
    if (openEl) {
      const item = getDashboardItems().find((d) => d.id === openEl.dataset.dashOpen);
      if (item) openDashItem(item);
    }
  });
  dom['dashboard-grid'].addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const openEl = e.target.closest('[data-dash-open]');
    if (!openEl) return;
    e.preventDefault();
    const item = getDashboardItems().find((d) => d.id === openEl.dataset.dashOpen);
    if (item) openDashItem(item);
  });

  // 실거래가 API 키 모달
  dom['btn-close-trade-modal'].addEventListener('click', () => {
    dom['input-trade-key'].value = '';
    dom['trade-modal-backdrop'].hidden = true;
  });
  dom['trade-modal-backdrop'].addEventListener('click', (e) => {
    if (e.target === dom['trade-modal-backdrop']) {
      dom['input-trade-key'].value = '';
      dom['trade-modal-backdrop'].hidden = true;
    }
  });
  dom['btn-save-trade-key'].addEventListener('click', () => {
    const entered = dom['input-trade-key'].value.trim();
    if (entered) {
      saveTradeKey(entered);
    }
    dom['input-trade-key'].value = '';
    dom['trade-modal-backdrop'].hidden = true;
    for (const [id, c] of [...dashCache.entries()]) {
      if (id.startsWith('trade:') && c.status === 'error') dashCache.delete(id);
    }
    renderDashboard();
    if (state.view === 'trade') reloadTrade();
    showToast(entered ? '새 실거래가 API 인증키를 저장했습니다.' : '기존 실거래가 API 인증키 설정을 유지합니다.');
  });
  dom['btn-clear-trade-key'].addEventListener('click', () => {
    saveTradeKey('');
    dom['input-trade-key'].value = '';
    updateTradeKeyStatus();
    showToast('저장된 인증키를 삭제하고 기본 키를 사용합니다.');
  });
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
  const updateVworldKeyStatus = () => {
    if (!dom['vworld-key-status']) return;
    const cfg = getApiConfig();
    dom['vworld-key-status'].textContent = cfg.isCustom
      ? '현재 상태: 사용자 인증키 저장됨 (보안상 표시하지 않음 · 변경 시에만 새 키 입력)'
      : '현재 상태: 기본 제공 인증키 사용 중 (보안상 표시하지 않음)';
  };

  dom['btn-open-api-modal'].addEventListener('click', () => {
    const cfg = getApiConfig();
    dom['input-vworld-key'].value = '';
    dom['input-vworld-domain'].value = cfg.domain;
    updateVworldKeyStatus();
    dom['api-modal-backdrop'].hidden = false;
  });

  dom['btn-close-api-modal'].addEventListener('click', () => {
    dom['input-vworld-key'].value = '';
    dom['api-modal-backdrop'].hidden = true;
  });

  dom['api-modal-backdrop'].addEventListener('click', (e) => {
    if (e.target === dom['api-modal-backdrop']) {
      dom['input-vworld-key'].value = '';
      dom['api-modal-backdrop'].hidden = true;
    }
  });

  dom['btn-reset-api-default'].addEventListener('click', () => {
    resetApiConfig();
    clearDataCache();
    const cfg = getApiConfig();
    dom['input-vworld-key'].value = '';
    dom['input-vworld-domain'].value = cfg.domain;
    updateVworldKeyStatus();
    showToast('브이월드 API 설정을 기본값으로 복원했습니다.');
  });

  dom['btn-save-api-config'].addEventListener('click', () => {
    const enteredKey = dom['input-vworld-key'].value.trim();
    saveApiConfig(enteredKey, dom['input-vworld-domain'].value);
    dom['input-vworld-key'].value = '';
    clearDataCache();
    dom['api-modal-backdrop'].hidden = true;
    selectComplex(state.activeComplex, {
      primaryDong: state.primaryDong,
      primaryHo: state.primaryHo,
      compareDong: state.compareDong,
      compareHo: state.compareHo
    });
    showToast(enteredKey ? '새 브이월드 API 인증키를 저장했습니다.' : '브이월드 API 도메인 설정을 저장했습니다.');
  });
}

function syncTaxCalculator() {
  const valid = (state.datasets || []).filter(Boolean);
  const extractLatest = (ds) => {
    if (!ds?.series?.length) return null;
    for (let i = ds.series.length - 1; i >= 0; i--) {
      if (ds.series[i]?.price) {
        return { label: ds.label, price: ds.series[i].price, year: ds.series[i].year };
      }
    }
    return null;
  };
  updateTaxCalculatorContext({
    primary: extractLatest(valid[0]),
    compare: extractLatest(valid[1]),
    complexName: state.activeComplex?.shortName || state.activeComplex?.name || ''
  });
}

function bootstrap() {
  initDomRefs();
  initTaxCalculator('tax-calc-section');
  initRegionView({ onToast: showToast });
  chartInstance = new OfficialPriceChart(
    dom['chart-stage'],
    dom['price-chart-svg'],
    dom['chart-tooltip']
  );

  initTradeView({
    onToggleDashboard: (sel) => {
      if (!sel?.area) {
        showToast('추가할 평형을 먼저 선택해 주세요.');
        return;
      }
      toggleDashboard({ ...complexFields(sel.complex), area: sel.area }, 'trade');
    },
    onToggleQuick: (sel) => {
      if (!sel?.area) {
        showToast('추가할 평형을 먼저 선택해 주세요.');
        return;
      }
      toggleQuick({ ...complexFields(sel.complex), area: sel.area });
    },
    onOpenKeySettings: openTradeKeyModal,
    onStateChanged: () => {
      state.tradeArea = getTradeSelection()?.area ?? null;
      renderQuickComplexChips();
      updateAddButtons();
      syncStateToUrl();
    }
  });

  parseUrlParamsIntoState();
  bindEvents();
  bindNewEvents();

  // URL/기본값으로 정해진 동·호수는 공시가격 화면이 처음 열릴 때 적용
  state.pending = {
    area: state.pending.area || null,
    units: {
      primaryDong: state.primaryDong,
      primaryHo: state.primaryHo,
      compareDong: state.compareDong,
      compareHo: state.compareHo
    }
  };

  applyViewUi();
  renderQuickComplexChips();
  renderDashboard();
  updateAddButtons();
  activateView();
}

document.addEventListener('DOMContentLoaded', bootstrap);
