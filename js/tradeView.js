/**
 * 실거래가 보기 컨트롤러
 *  - 선택 단지의 최근 N개월 아파트 매매 실거래를 조회해 평형(전용면적)별로 표시
 *  - 기본: 롯데캐슬아르떼 전용 84㎡ / 다른 평형 선택 가능 / 단지 검색은 공시가격 화면과 공유
 */

import { DEFAULT_COMPLEX } from './vworldApi.js';
import {
  hasTradeKey,
  loadComplexTrades,
  summarizeAreaGroups,
  sqmToPyeong
} from './tradeApi.js';
import { TradeChart } from './tradeChart.js';
import { formatKoreanWon } from './chart.js';

const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PERIODS = [
  { months: 12, label: '1년' },
  { months: 24, label: '2년 (기본)' },
  { months: 36, label: '3년' },
  { months: 60, label: '5년' },
  { months: 120, label: '10년' }
];

const view = {
  complex: null,
  months: 24,
  area: null,
  areaPref: null,
  allTrades: [],
  loadedMonths: 0,
  failedMonths: [],
  loading: false,
  seq: 0,
  visibleRows: 50,
  hooks: null,
  chart: null
};

export function pyeongLabel(areaGroup) {
  return `${sqmToPyeong(areaGroup).toFixed(1)}평`;
}

export function areaTitle(areaGroup) {
  return `전용 ${areaGroup}㎡ (약 ${pyeongLabel(areaGroup)})`;
}

function formatDate(d) {
  return d ? d.replace(/-/g, '.') : '-';
}

function dongFloor(t) {
  const dong = t.dong ? `${t.dong}${/동$/.test(t.dong) ? '' : '동'}` : '';
  const floor = t.floor ? `${t.floor}층` : '';
  return [dong, floor].filter(Boolean).join(' ') || '-';
}

function deltaBadge(cur, prev, suffix = '') {
  if (!cur || !prev) return '<span class="delta-badge flat">비교 기준 없음</span>';
  const diff = cur - prev;
  const pct = (diff / prev) * 100;
  if (diff === 0) return `<span class="delta-badge flat">보합 (0.0%)${suffix}</span>`;
  const up = diff > 0;
  return `<span class="delta-badge ${up ? 'up' : 'down'} tabular">${up ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}% (${up ? '+' : '-'}${formatKoreanWon(Math.abs(diff)).replace(/ 원$/, '')})${suffix}</span>`;
}

/** 최근 3개월 / 직전 3개월 평균 등 통계 */
export function computeTradeStats(trades) {
  const valid = trades.filter((t) => !t.cancelled);
  const sorted = [...valid].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const latest = sorted[0] || null;
  const prev = sorted[1] || null;

  const now = new Date();
  const cutoff = (monthsAgo) => {
    const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, now.getDate());
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const c3 = cutoff(3);
  const c6 = cutoff(6);
  const recent = valid.filter((t) => t.date >= c3);
  const before = valid.filter((t) => t.date >= c6 && t.date < c3);
  const avg = (arr) => (arr.length ? arr.reduce((s, t) => s + t.price, 0) / arr.length : null);

  const max = valid.reduce((a, t) => (!a || t.price > a.price ? t : a), null);
  const min = valid.reduce((a, t) => (!a || t.price < a.price ? t : a), null);

  return {
    latest,
    prev,
    count: valid.length,
    recentAvg: avg(recent),
    recentCount: recent.length,
    beforeAvg: avg(before),
    beforeCount: before.length,
    max,
    min
  };
}

/**
 * 대시보드 카드용: 단지·평형의 최신 실거래 요약
 * @returns {{stats:Object, areaGroup:number}}
 */
export async function fetchTradeSummary(complex, areaGroup, months = 12) {
  const { trades } = await loadComplexTrades(complex, months);
  const rows = trades.filter((t) => !t.cancelled && t.areaGroup === areaGroup);
  return { stats: computeTradeStats(rows), areaGroup };
}

/* -------------------------------------------------------------------------
 * 렌더링
 * ---------------------------------------------------------------------- */

function setAlert(title, msg, show = true) {
  $('trade-alert').hidden = !show;
  if (show) {
    $('trade-alert-title').textContent = title;
    $('trade-alert-msg').textContent = msg;
  }
}

function selectedTrades() {
  return view.allTrades.filter((t) => t.areaGroup === view.area);
}

function withinMonths(trades, months) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - months + 1, 1);
  const cut = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
  return trades.filter((t) => t.ym >= cut);
}

function renderHeader() {
  const c = view.complex;
  $('trade-complex-name').textContent = c.shortName || c.name || '선택 단지';
  const parts = [c.parcelAddr, c.roadAddr].filter(Boolean);
  $('trade-address-text').innerHTML = parts.length
    ? parts.map((p) => `<span>${esc(p)}</span>`).join('<span class="complex-meta-sep">|</span>')
    : '';
}

function renderPeriodButtons() {
  const group = $('trade-period-group');
  group.innerHTML = PERIODS.map(
    (p) =>
      `<button type="button" class="segmented-btn ${p.months === view.months ? 'is-active' : ''}" data-months="${p.months}">${p.label}</button>`
  ).join('');
  group.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = parseInt(btn.dataset.months, 10);
      if (m === view.months) return;
      view.months = m;
      renderPeriodButtons();
      load();
    });
  });
}

function renderAreaChips(groups) {
  const wrap = $('trade-area-chips');
  if (!groups.length) {
    wrap.innerHTML = '<span class="trade-muted">조회 기간 내 거래된 평형이 없습니다.</span>';
    return;
  }
  wrap.innerHTML = groups
    .map(
      (g) => `
      <button type="button" class="area-chip ${g.group === view.area ? 'is-active' : ''}" data-area="${g.group}">
        <span class="area-chip-main">${g.group}㎡</span>
        <span class="area-chip-sub">${pyeongLabel(g.group)} · ${g.count}건</span>
      </button>`
    )
    .join('');
  wrap.querySelectorAll('.area-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      view.area = parseInt(btn.dataset.area, 10);
      view.visibleRows = 50;
      renderAll();
      view.hooks?.onAreaChanged?.(view.area);
    });
  });
}

function renderKpis(rows) {
  const s = computeTradeStats(rows);
  const grid = $('trade-kpi-grid');
  if (!s.latest) {
    grid.innerHTML = '';
    return;
  }
  const tag = esc(areaTitle(view.area));
  const L = s.latest;

  const card = (label, main, sub, foot) => `
    <article class="kpi-card">
      <div class="kpi-card-top">
        <div class="kpi-unit-tag">${label}</div>
        <span class="kpi-area-tag tabular">${tag}</span>
      </div>
      <div>
        <div class="kpi-price-main">${main}</div>
        ${sub ? `<div class="price-sub-won" style="margin-top:4px;">${sub}</div>` : ''}
      </div>
      <div class="kpi-metrics-foot">${foot}</div>
    </article>`;

  const perPyeong = (t) => Math.round(t.price / sqmToPyeong(t.area) / 10_000);
  const now = new Date();
  const c3Date = new Date(now.getFullYear(), now.getMonth() - 3, now.getDate());
  const recent3Range = `${c3Date.getFullYear()}.${String(c3Date.getMonth() + 1).padStart(2, '0')}~${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}`;

  grid.innerHTML = [
    card(
      '<span class="series-dot primary"></span>최근 실거래가',
      `<span class="kpi-price-kor tabular">${formatKoreanWon(L.price)}</span><span class="kpi-price-year">${formatDate(L.date)} 계약</span>`,
      `${esc(dongFloor(L))} · 전용 ${L.area.toFixed(2)}㎡ · 평당 ${perPyeong(L).toLocaleString('ko-KR')}만 원`,
      `<div class="kpi-metric-pair"><span class="kpi-metric-label">직전 거래 대비</span>${deltaBadge(L.price, s.prev?.price)}</div>`
    ),
    card(
      '<span class="series-dot secondary"></span>최근 3개월 평균',
      s.recentAvg
        ? `<span class="kpi-price-kor tabular">${formatKoreanWon(Math.round(s.recentAvg))}</span><span class="kpi-price-year">${s.recentCount}건</span>`
        : '<span class="kpi-price-kor tabular">거래 없음</span>',
      `기준 기간: ${recent3Range}`,
      `<div class="kpi-metric-pair"><span class="kpi-metric-label">직전 3개월 대비</span>${deltaBadge(s.recentAvg, s.beforeAvg)}</div>`
    ),
    card(
      '기간 내 최고가',
      `<span class="kpi-price-kor tabular">${formatKoreanWon(s.max.price)}</span><span class="kpi-price-year">${formatDate(s.max.date)}</span>`,
      esc(dongFloor(s.max)),
      `<div class="kpi-metric-pair"><span class="kpi-metric-label">최근가 대비</span>${deltaBadge(L.price, s.max.price)}</div>`
    ),
    card(
      '기간 내 최저가',
      `<span class="kpi-price-kor tabular">${formatKoreanWon(s.min.price)}</span><span class="kpi-price-year">${formatDate(s.min.date)}</span>`,
      esc(dongFloor(s.min)),
      `<div class="kpi-metric-pair"><span class="kpi-metric-label">최근가 대비</span>${deltaBadge(L.price, s.min.price)}</div>`
    )
  ].join('');
}

function renderChart(rows) {
  const valid = rows.filter((t) => !t.cancelled);
  const latestDate = valid[0]?.date ? formatDate(valid[0].date) : '';
  const oldestDate = valid[valid.length - 1]?.date ? formatDate(valid[valid.length - 1].date) : '';
  const rangeTxt = oldestDate && latestDate ? `기준 기간: ${oldestDate}~${latestDate} · ` : '';
  $('trade-chart-title').textContent = `최근 ${view.months % 12 === 0 ? `${view.months / 12}년` : `${view.months}개월`} 실거래가 추이 · ${areaTitle(view.area)}`;
  $('trade-chart-desc').textContent = `${rangeTxt}개별 실거래(점)와 월평균(선) · 총 ${valid.length}건 · 해제(취소) 거래 제외`;
  view.chart.render(valid, view.months);
}

function renderTable(rows) {
  $('trade-table-head').innerHTML = `
    <tr>
      <th>계약일</th>
      <th>거래금액</th>
      <th>동·층</th>
      <th>전용면적</th>
      <th>평당가</th>
      <th>거래유형</th>
      <th>비고</th>
    </tr>`;
  const shown = rows.slice(0, view.visibleRows);
  $('trade-table-body').innerHTML = shown.length
    ? shown
        .map((t, i) => {
          const perPy = Math.round(t.price / sqmToPyeong(t.area) / 10_000);
          const note = t.cancelled
            ? `<span class="delta-badge flat">해제${t.cancelDay ? ` ${esc(t.cancelDay)}` : ''}</span>`
            : t.buyerGbn && t.buyerGbn !== '개인'
              ? `<span class="delta-badge flat">매수 ${esc(t.buyerGbn)}</span>`
              : '';
          return `
            <tr class="${i === 0 && !t.cancelled ? 'is-latest-row' : ''} ${t.cancelled ? 'is-cancelled-row' : ''}">
              <td class="tabular">${formatDate(t.date)}</td>
              <td class="tabular"><span class="price-main-cell">${formatKoreanWon(t.price)}</span><span class="price-sub-won">${t.price.toLocaleString('ko-KR')}원</span></td>
              <td>${esc(dongFloor(t))}</td>
              <td class="tabular">${t.area.toFixed(2)}㎡</td>
              <td class="tabular">${perPy.toLocaleString('ko-KR')}만 원/평</td>
              <td>${esc(t.dealingGbn || '-')}</td>
              <td>${note}</td>
            </tr>`;
        })
        .join('')
    : '<tr><td colspan="7" style="text-align:center;padding:1.4rem;color:var(--text-muted);">거래 내역이 없습니다.</td></tr>';

  const more = $('btn-trade-more');
  more.hidden = rows.length <= view.visibleRows;
  more.textContent = `거래 ${Math.min(50, rows.length - view.visibleRows)}건 더 보기 (${rows.length - view.visibleRows}건 남음)`;
}

function renderAll() {
  const inRange = withinMonths(view.allTrades, view.months);
  const groups = summarizeAreaGroups(inRange);
  view.allTrades = inRange;

  if (!groups.some((g) => g.group === view.area)) {
    const pref = view.areaPref && groups.find((g) => g.group === view.areaPref);
    const best = [...groups].sort((a, b) => b.count - a.count)[0];
    view.area = (pref || best)?.group ?? null;
  }

  const validAll = inRange.filter((t) => !t.cancelled);
  const latestAllDate = validAll[0]?.date ? formatDate(validAll[0].date) : '';
  $('trade-count-badge').textContent = groups.length
    ? `${groups.length}개 평형 · 최근 ${view.months}개월 ${validAll.length}건${latestAllDate ? ` (최신 계약 ${latestAllDate})` : ''}`
    : '거래 내역 없음';

  renderAreaChips(groups);
  view.hooks?.onStateChanged?.();

  if (view.area === null) {
    $('trade-kpi-grid').innerHTML = '';
    view.chart.render([], view.months);
    $('trade-table-body').innerHTML = '';
    $('trade-table-head').innerHTML = '';
    $('btn-trade-more').hidden = true;
    setAlert(
      '실거래 내역을 찾지 못했습니다',
      '조회 기간 내 이 단지의 매매 신고 내역이 없거나, 지번·단지명이 실거래 자료와 일치하지 않을 수 있습니다. 조회 기간을 늘려 보세요.'
    );
    return;
  }
  setAlert('', '', false);

  const rows = selectedTrades();
  renderKpis(rows);
  renderChart(rows);
  renderTable(rows);
}

function showKeyPrompt(show) {
  $('trade-key-prompt').hidden = !show;
  $('trade-content').hidden = show;
}

/* -------------------------------------------------------------------------
 * 데이터 로드
 * ---------------------------------------------------------------------- */

async function load() {
  if (!view.complex) return;
  renderHeader();

  if (!hasTradeKey()) {
    showKeyPrompt(true);
    view.hooks?.onStateChanged?.();
    return;
  }
  showKeyPrompt(false);
  setAlert('', '', false);

  const seq = ++view.seq;
  view.loading = true;
  $('trade-loading').hidden = false;
  $('trade-loading-text').textContent = '실거래가 불러오는 중…';
  $('trade-kpi-grid').innerHTML = '';

  try {
    const { trades, failedMonths } = await loadComplexTrades(view.complex, view.months, (done, total) => {
      if (seq === view.seq) $('trade-loading-text').textContent = `실거래가 불러오는 중… ${done}/${total}개월`;
    });
    if (seq !== view.seq) return;
    view.allTrades = trades;
    view.failedMonths = failedMonths;
    view.loadedMonths = view.months;
    renderAll();
    if (failedMonths.length) {
      setAlert(
        '일부 월의 실거래 조회에 실패했습니다',
        `${failedMonths.slice(0, 6).join(', ')}${failedMonths.length > 6 ? ' 외' : ''} 데이터를 가져오지 못해 표시에서 제외되었습니다. 잠시 후 다시 시도해 주세요.`
      );
    }
    view.hooks?.onStatus?.('ok');
  } catch (err) {
    if (seq !== view.seq) return;
    view.allTrades = [];
    $('trade-kpi-grid').innerHTML = '';
    view.chart.render([], view.months);
    $('trade-table-body').innerHTML = '';
    $('trade-table-head').innerHTML = '';
    $('btn-trade-more').hidden = true;
    $('trade-area-chips').innerHTML = '';
    setAlert('실거래가 조회 실패', err.message || '알 수 없는 오류가 발생했습니다.');
    view.hooks?.onStatus?.('error');
  } finally {
    if (seq === view.seq) {
      view.loading = false;
      $('trade-loading').hidden = true;
    }
  }
}

function downloadCsv() {
  const rows = selectedTrades();
  if (!rows.length) return;
  const header = ['계약일', '거래금액(원)', '동', '층', '전용면적(㎡)', '평당가(만원)', '거래유형', '해제여부', '해제일', '건축년도'];
  const lines = [header.join(',')];
  for (const t of rows) {
    lines.push(
      [
        t.date,
        t.price,
        `"${t.dong}"`,
        t.floor,
        t.area,
        Math.round(t.price / sqmToPyeong(t.area) / 10_000),
        t.dealingGbn,
        t.cancelled ? 'Y' : '',
        t.cancelDay,
        t.buildYear || ''
      ].join(',')
    );
  }
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(view.complex.shortName || view.complex.name || '아파트').replace(/[,\s]/g, '_')}_${view.area}㎡_실거래가.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/* -------------------------------------------------------------------------
 * 공개 API
 * ---------------------------------------------------------------------- */

export function initTradeView(hooks) {
  view.hooks = hooks;
  view.chart = new TradeChart($('trade-chart-stage'), $('trade-chart-svg'), $('trade-chart-tooltip'));
  renderPeriodButtons();

  $('btn-trade-more').addEventListener('click', () => {
    view.visibleRows += 50;
    renderTable(selectedTrades());
  });
  $('btn-trade-csv').addEventListener('click', downloadCsv);
  $('btn-trade-retry').addEventListener('click', load);
  $('btn-trade-add-dashboard').addEventListener('click', () => hooks.onToggleDashboard?.(getTradeSelection()));
  $('btn-trade-add-quick').addEventListener('click', () => hooks.onToggleQuick?.(getTradeSelection()));
  [$('btn-trade-open-key'), $('btn-trade-settings')].forEach((b) =>
    b.addEventListener('click', () => hooks.onOpenKeySettings?.())
  );
}

/** 현재 선택된 단지 + 평형 (대시보드/빠른 선택 추가용) */
export function getTradeSelection() {
  if (!view.complex) return null;
  return { complex: view.complex, area: view.area };
}

/** 단지(및 선택적 평형)를 실거래가 화면에 표시 */
export function showTradeComplex(complex, areaPref = null) {
  const same = view.complex?.pnu === complex.pnu;
  view.complex = { ...complex };
  view.areaPref =
    areaPref || (complex.pnu === DEFAULT_COMPLEX.pnu ? DEFAULT_COMPLEX.defaultArea : null) || null;
  if (!same || areaPref) view.area = view.areaPref;
  view.visibleRows = 50;

  const needFetch = !same || view.loadedMonths < view.months || view.allTrades.length === 0;
  if (needFetch) {
    load();
  } else {
    renderHeader();
    if (!hasTradeKey()) showKeyPrompt(true);
    else renderAll();
  }
}

/** 인증키 저장 후 재조회 */
export function reloadTrade() {
  view.loadedMonths = 0;
  view.allTrades = [];
  load();
}

export function getTradeViewComplex() {
  return view.complex;
}
