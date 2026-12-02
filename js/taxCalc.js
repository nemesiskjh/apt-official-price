/**
 * 재산세 · 종합부동산세 예상 보유세 모의계산기 (현행 세법 기준)
 * - 1세대 1주택(단독명의 / 부부 공동명의 50:50), 2주택(일반), 3주택 이상 지원
 * - 공시가격 화면에서 조회된 주 세대 / 비교 세대 / 합산 금액 자동 연동 및 수동 수정 지원
 */

import { formatKoreanWon } from './chart.js';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtWon(n) {
  if (!Number.isFinite(n)) return '-';
  return `${Math.round(n).toLocaleString('ko-KR')}원`;
}

function fmtMan(n) {
  if (!Number.isFinite(n) || n <= 0) return '0원';
  const rounded = Math.round(n);
  if (rounded >= 10000) {
    return `${formatKoreanWon(rounded)} (${rounded.toLocaleString('ko-KR')}원)`;
  }
  return `${rounded.toLocaleString('ko-KR')}원`;
}

/** 1세대 1주택 재산세 공정시장가액비율 (2024~ 현행) */
function propFairRatio(price, isSingleHome) {
  if (!isSingleHome) return 0.6;
  if (price <= 300_000_000) return 0.43;
  if (price <= 600_000_000) return 0.44;
  return 0.45;
}

/** 주택분 재산세 본세 (표준세율 / 1세대1주택 9억 이하 특례세율) */
function calcPropertyBaseTax(taxBase, useSpecialRate) {
  if (taxBase <= 0) return 0;
  if (useSpecialRate) {
    if (taxBase <= 60_000_000) return taxBase * 0.0005;
    if (taxBase <= 150_000_000) return 30_000 + (taxBase - 60_000_000) * 0.001;
    if (taxBase <= 300_000_000) return 120_000 + (taxBase - 150_000_000) * 0.002;
    return 420_000 + (taxBase - 300_000_000) * 0.0035;
  }
  if (taxBase <= 60_000_000) return taxBase * 0.001;
  if (taxBase <= 150_000_000) return 60_000 + (taxBase - 60_000_000) * 0.0015;
  if (taxBase <= 300_000_000) return 195_000 + (taxBase - 150_000_000) * 0.0025;
  return 570_000 + (taxBase - 300_000_000) * 0.004;
}

/** 주택분 종합부동산세 산출세액 (2023 개정 이후 현행 누진세율) */
function calcJongbuGrossTax(taxBase, isHeavy3Plus) {
  if (taxBase <= 0) return 0;
  if (isHeavy3Plus) {
    if (taxBase <= 300_000_000) return taxBase * 0.005;
    if (taxBase <= 600_000_000) return taxBase * 0.007 - 600_000;
    if (taxBase <= 1_200_000_000) return taxBase * 0.01 - 2_400_000;
    if (taxBase <= 2_500_000_000) return taxBase * 0.02 - 14_400_000;
    if (taxBase <= 5_000_000_000) return taxBase * 0.03 - 39_400_000;
    if (taxBase <= 9_400_000_000) return taxBase * 0.04 - 89_400_000;
    return taxBase * 0.05 - 183_400_000;
  }
  if (taxBase <= 300_000_000) return taxBase * 0.005;
  if (taxBase <= 600_000_000) return taxBase * 0.007 - 600_000;
  if (taxBase <= 1_200_000_000) return taxBase * 0.01 - 2_400_000;
  if (taxBase <= 2_500_000_000) return taxBase * 0.013 - 6_000_000;
  if (taxBase <= 5_000_000_000) return taxBase * 0.015 - 11_000_000;
  if (taxBase <= 9_400_000_000) return taxBase * 0.02 - 36_000_000;
  return taxBase * 0.027 - 101_800_000;
}

/**
 * 보유세 계산 순수 함수
 * @param {object} opts
 * @param {number} opts.officialPrice 공시가격 합계 (원)
 * @param {'single'|'joint'|'multi2'|'multi3'} opts.ownershipType 보유 형태
 * @param {number} opts.ageCredit 연령 공제율 (0, 0.2, 0.3, 0.4) — 1주택 단독명의만 적용
 * @param {number} opts.holdCredit 보유기간 공제율 (0, 0.2, 0.4, 0.5) — 1주택 단독명의만 적용
 * @param {boolean} opts.includeUrban 도시지역분(0.14%) 포함 여부
 */
export function calculateHoldingTax({
  officialPrice = 0,
  ownershipType = 'single',
  ageCredit = 0,
  holdCredit = 0,
  includeUrban = true
}) {
  const price = Math.max(0, Number(officialPrice) || 0);
  const isSingleHome = ownershipType === 'single' || ownershipType === 'joint';
  const isJoint = ownershipType === 'joint';
  const isHeavy3Plus = ownershipType === 'multi3';

  // 1. 재산세 (주택 단위 과세)
  const pFairRatio = propFairRatio(price, isSingleHome);
  const propTaxBase = Math.floor(price * pFairRatio);
  const useSpecialPropRate = isSingleHome && price <= 900_000_000;
  const propBaseTax = Math.floor(calcPropertyBaseTax(propTaxBase, useSpecialPropRate));
  const urbanTax = includeUrban ? Math.floor(propTaxBase * 0.0014) : 0;
  const localEduTax = Math.floor(propBaseTax * 0.2);
  const propertyTotal = propBaseTax + urbanTax + localEduTax;

  // 2. 종합부동산세 (인별 합산 과세)
  const jongbuFairRatio = 0.6;
  const deductionPerPerson = ownershipType === 'single' ? 1_200_000_000 : 900_000_000;
  const personCount = isJoint ? 2 : 1;
  const pricePerPerson = price / personCount;

  const excessPerPerson = Math.max(0, pricePerPerson - deductionPerPerson);
  const jongbuTaxBasePerPerson = Math.floor(excessPerPerson * jongbuFairRatio);
  const jongbuGrossPerPerson = Math.floor(calcJongbuGrossTax(jongbuTaxBasePerPerson, isHeavy3Plus));

  // 공제할 재산세액 (시행령 제4조의3): 종부세 과세표준 × 재산세 공정시장가액비율 × 0.4%
  const propDeductPerPerson =
    jongbuTaxBasePerPerson > 0 ? Math.floor(jongbuTaxBasePerPerson * pFairRatio * 0.004) : 0;
  const jongbuAfterPropPerPerson = Math.max(0, jongbuGrossPerPerson - propDeductPerPerson);

  // 1세대 1주택 단독명의 세액공제 (연령 + 장기보유, 합산 최대 80%)
  const creditRate = ownershipType === 'single' ? Math.min(0.8, (ageCredit || 0) + (holdCredit || 0)) : 0;
  const taxCreditPerPerson = Math.floor(jongbuAfterPropPerPerson * creditRate);
  const jongbuBaseTax = (jongbuAfterPropPerPerson - taxCreditPerPerson) * personCount;
  const ruralTax = Math.floor(jongbuBaseTax * 0.2);
  const jongbuTotal = jongbuBaseTax + ruralTax;

  return {
    officialPrice: price,
    ownershipType,
    isSingleHome,
    isJoint,
    property: {
      fairRatio: pFairRatio,
      taxBase: propTaxBase,
      useSpecialRate: useSpecialPropRate,
      baseTax: propBaseTax,
      urbanTax,
      localEduTax,
      total: propertyTotal,
      halfPayment: Math.round(propertyTotal / 2)
    },
    jongbu: {
      fairRatio: jongbuFairRatio,
      deductionTotal: deductionPerPerson * personCount,
      deductionPerPerson,
      personCount,
      taxBaseTotal: jongbuTaxBasePerPerson * personCount,
      grossTaxTotal: jongbuGrossPerPerson * personCount,
      propDeductTotal: propDeductPerPerson * personCount,
      creditRate,
      creditAmountTotal: taxCreditPerPerson * personCount,
      baseTax: jongbuBaseTax,
      ruralTax,
      total: jongbuTotal
    },
    totalHoldingTax: propertyTotal + jongbuTotal
  };
}

/* -------------------------------------------------------------------------
 * UI 컨트롤러
 * ---------------------------------------------------------------------- */

const uiState = {
  container: null,
  context: {
    primary: null, // { label, price, year }
    compare: null, // { label, price, year }
    complexName: ''
  },
  sourceMode: 'primary', // 'primary' | 'compare' | 'both' | 'custom'
  customPriceWon: 0,
  ownershipType: 'single',
  ageCredit: 0,
  holdCredit: 0,
  includeUrban: true
};

function currentInputPrice() {
  const { primary, compare } = uiState.context;
  if (uiState.sourceMode === 'primary' && primary?.price) return primary.price;
  if (uiState.sourceMode === 'compare' && compare?.price) return compare.price;
  if (uiState.sourceMode === 'both' && primary?.price && compare?.price) return primary.price + compare.price;
  return uiState.customPriceWon;
}

function renderTaxCalculator() {
  const root = uiState.container;
  if (!root) return;

  const { primary, compare, complexName } = uiState.context;
  const price = currentInputPrice();
  const res = calculateHoldingTax({
    officialPrice: price,
    ownershipType: uiState.ownershipType,
    ageCredit: uiState.ageCredit,
    holdCredit: uiState.holdCredit,
    includeUrban: uiState.includeUrban
  });

  const priceMan = price > 0 ? Math.round(price / 10_000) : '';
  const showCredits = uiState.ownershipType === 'single';

  const sourceChips = [];
  if (primary?.price) {
    sourceChips.push({
      id: 'primary',
      label: `${primary.label} (${formatKoreanWon(primary.price)})`
    });
  }
  if (compare?.price) {
    sourceChips.push({
      id: 'compare',
      label: `${compare.label} (${formatKoreanWon(compare.price)})`
    });
  }
  if (primary?.price && compare?.price) {
    sourceChips.push({
      id: 'both',
      label: `두 세대 합산 (${formatKoreanWon(primary.price + compare.price)})`
    });
  }

  const yearTag = primary?.year ? `${primary.year}년 공시가격 기준` : '공시가격 기준';

  root.innerHTML = `
    <div class="section-card-header">
      <div class="section-heading-group">
        <h2 id="tax-calc-title" class="section-title">재산세 · 종부세 예상 보유세 모의계산</h2>
        <p class="section-desc">
          ${esc(complexName ? `${complexName} · ` : '')}${esc(yearTag)} · 현행 세법(공정시장가액비율·누진세율) 기준 간이 추산
        </p>
      </div>
      <span class="tax-badge">참고용 모의계산</span>
    </div>

    ${
      sourceChips.length
        ? `<div class="tax-source-row">
            <span class="tax-source-label">기준 공시가격</span>
            <div class="tax-chip-list">
              ${sourceChips
                .map(
                  (c) => `
                <button type="button" class="tax-source-chip ${uiState.sourceMode === c.id ? 'is-active' : ''}" data-tax-source="${c.id}">
                  ${esc(c.label)}
                </button>`
                )
                .join('')}
            </div>
          </div>`
        : ''
    }

    <div class="tax-controls-grid">
      <div class="control-field">
        <label for="tax-price-man" class="control-label">공시가격 합계 (만원)</label>
        <input
          type="number"
          id="tax-price-man"
          class="control-select tax-number-input tabular"
          min="0"
          step="1000"
          value="${priceMan}"
          placeholder="예: 150000 (15억)"
        />
        <span class="tax-input-hint">${price > 0 ? formatKoreanWon(price) : '공시가격을 입력하세요'}</span>
      </div>

      <div class="control-field">
        <label for="tax-ownership" class="control-label">보유 형태</label>
        <select id="tax-ownership" class="control-select">
          <option value="single" ${uiState.ownershipType === 'single' ? 'selected' : ''}>1세대 1주택 (단독명의 · 공제 12억)</option>
          <option value="joint" ${uiState.ownershipType === 'joint' ? 'selected' : ''}>1세대 1주택 (부부 공동 50:50 · 각 9억)</option>
          <option value="multi2" ${uiState.ownershipType === 'multi2' ? 'selected' : ''}>2주택 (일반 · 공제 9억)</option>
          <option value="multi3" ${uiState.ownershipType === 'multi3' ? 'selected' : ''}>3주택 이상 (중과 · 공제 9억)</option>
        </select>
      </div>

      <div class="control-field ${showCredits ? '' : 'is-disabled-field'}">
        <label for="tax-age-credit" class="control-label">연령 공제 (1주택 단독)</label>
        <select id="tax-age-credit" class="control-select" ${showCredits ? '' : 'disabled'}>
          <option value="0" ${uiState.ageCredit === 0 ? 'selected' : ''}>만 60세 미만 (0%)</option>
          <option value="0.2" ${uiState.ageCredit === 0.2 ? 'selected' : ''}>만 60~64세 (20%)</option>
          <option value="0.3" ${uiState.ageCredit === 0.3 ? 'selected' : ''}>만 65~69세 (30%)</option>
          <option value="0.4" ${uiState.ageCredit === 0.4 ? 'selected' : ''}>만 70세 이상 (40%)</option>
        </select>
      </div>

      <div class="control-field ${showCredits ? '' : 'is-disabled-field'}">
        <label for="tax-hold-credit" class="control-label">장기보유 공제 (1주택 단독)</label>
        <select id="tax-hold-credit" class="control-select" ${showCredits ? '' : 'disabled'}>
          <option value="0" ${uiState.holdCredit === 0 ? 'selected' : ''}>5년 미만 (0%)</option>
          <option value="0.2" ${uiState.holdCredit === 0.2 ? 'selected' : ''}>5~9년 (20%)</option>
          <option value="0.4" ${uiState.holdCredit === 0.4 ? 'selected' : ''}>10~14년 (40%)</option>
          <option value="0.5" ${uiState.holdCredit === 0.5 ? 'selected' : ''}>15년 이상 (50%)</option>
        </select>
      </div>
    </div>

    <div class="tax-options-bar">
      <label class="tax-checkbox-label">
        <input type="checkbox" id="tax-urban-check" ${uiState.includeUrban ? 'checked' : ''} />
        <span>재산세 도시지역분(0.14%) 포함 (서울·수도권 등 도시지역 아파트)</span>
      </label>
    </div>

    <div class="tax-summary-grid">
      <div class="tax-summary-card is-total">
        <div class="tax-summary-label">예상 총 보유세 (연간)</div>
        <div class="tax-summary-value tabular">${fmtWon(res.totalHoldingTax)}</div>
        <div class="tax-summary-sub">월 환산 약 ${fmtWon(res.totalHoldingTax / 12)}</div>
      </div>

      <div class="tax-summary-card">
        <div class="tax-summary-label">재산세 합계 (7월 · 9월 분납)</div>
        <div class="tax-summary-value tabular">${fmtWon(res.property.total)}</div>
        <div class="tax-summary-sub">회당 약 ${fmtWon(res.property.halfPayment)} · 공정비율 ${Math.round(res.property.fairRatio * 100)}%${res.property.useSpecialRate ? ' (특례)' : ''}</div>
      </div>

      <div class="tax-summary-card">
        <div class="tax-summary-label">종합부동산세 합계 (12월 납부)</div>
        <div class="tax-summary-value tabular">${fmtWon(res.jongbu.total)}</div>
        <div class="tax-summary-sub">${
          res.jongbu.total > 0
            ? `기본공제 ${formatKoreanWon(res.jongbu.deductionTotal)}${res.jongbu.creditRate > 0 ? ` · 세액공제 ${Math.round(res.jongbu.creditRate * 100)}%` : ''}`
            : `기본공제 ${formatKoreanWon(res.jongbu.deductionTotal)} 이하 (비과세)`
        }</div>
      </div>
    </div>

    <details class="tax-breakdown-details">
      <summary class="tax-breakdown-summary">상세 산출 내역 보기</summary>
      <div class="tax-breakdown-grid">
        <div class="tax-breakdown-box">
          <h4>재산세 산출 내역</h4>
          <dl class="tax-dl">
            <div><dt>과세표준 (공정비율 ${Math.round(res.property.fairRatio * 100)}%)</dt><dd class="tabular">${fmtMan(res.property.taxBase)}</dd></div>
            <div><dt>재산세 본세${res.property.useSpecialRate ? ' (1주택 특례세율)' : ''}</dt><dd class="tabular">${fmtWon(res.property.baseTax)}</dd></div>
            <div><dt>도시지역분 (0.14%)</dt><dd class="tabular">${fmtWon(res.property.urbanTax)}</dd></div>
            <div><dt>지방교육세 (본세의 20%)</dt><dd class="tabular">${fmtWon(res.property.localEduTax)}</dd></div>
            <div class="is-sum"><dt>재산세 합계</dt><dd class="tabular">${fmtWon(res.property.total)}</dd></div>
          </dl>
        </div>

        <div class="tax-breakdown-box">
          <h4>종합부동산세 산출 내역${res.isJoint ? ' (부부 합산)' : ''}</h4>
          <dl class="tax-dl">
            <div><dt>기본공제 (${res.isJoint ? '인별 9억 × 2' : formatKoreanWon(res.jongbu.deductionTotal)})</dt><dd class="tabular">${formatKoreanWon(res.jongbu.deductionTotal)}</dd></div>
            <div><dt>과세표준 (공정비율 60%)</dt><dd class="tabular">${fmtMan(res.jongbu.taxBaseTotal)}</dd></div>
            <div><dt>종부세 산출세액</dt><dd class="tabular">${fmtWon(res.jongbu.grossTaxTotal)}</dd></div>
            <div><dt>재산세 중복분 공제</dt><dd class="tabular">-${fmtWon(res.jongbu.propDeductTotal)}</dd></div>
            ${
              res.jongbu.creditRate > 0
                ? `<div><dt>연령·장기보유 세액공제 (${Math.round(res.jongbu.creditRate * 100)}%)</dt><dd class="tabular">-${fmtWon(res.jongbu.creditAmountTotal)}</dd></div>`
                : ''
            }
            <div><dt>농어촌특별세 (결정세액의 20%)</dt><dd class="tabular">${fmtWon(res.jongbu.ruralTax)}</dd></div>
            <div class="is-sum"><dt>종부세 합계</dt><dd class="tabular">${fmtWon(res.jongbu.total)}</dd></div>
          </dl>
        </div>
      </div>
    </details>

    <p class="tax-disclaimer">
      ※ 세부담 상한(전년 대비 상한), 지자체 탄력세율, 임대주택 합산배제·감면 등은 반영되지 않은 참고용 모의계산입니다.
      실제 고지·납부내역은 <a href="https://www.wetax.go.kr" target="_blank" rel="noopener">위택스</a> ·
      <a href="https://etax.seoul.go.kr" target="_blank" rel="noopener">서울시 ETAX</a>(재산세) 및
      <a href="https://www.hometax.go.kr" target="_blank" rel="noopener">국세청 홈택스</a>(종부세)에서 본인 인증 후 확인하세요.
    </p>
  `;

  bindEvents(root);
}

function bindEvents(root) {
  root.querySelectorAll('[data-tax-source]').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiState.sourceMode = btn.dataset.taxSource;
      if (uiState.sourceMode === 'both' && (uiState.ownershipType === 'single' || uiState.ownershipType === 'joint')) {
        uiState.ownershipType = 'multi2';
      }
      renderTaxCalculator();
    });
  });

  const priceInput = root.querySelector('#tax-price-man');
  if (priceInput) {
    priceInput.addEventListener('change', () => {
      const val = Math.max(0, Number(priceInput.value) || 0);
      uiState.sourceMode = 'custom';
      uiState.customPriceWon = Math.round(val * 10_000);
      renderTaxCalculator();
    });
  }

  const ownerSel = root.querySelector('#tax-ownership');
  if (ownerSel) {
    ownerSel.addEventListener('change', () => {
      uiState.ownershipType = ownerSel.value;
      renderTaxCalculator();
    });
  }

  const ageSel = root.querySelector('#tax-age-credit');
  if (ageSel) {
    ageSel.addEventListener('change', () => {
      uiState.ageCredit = parseFloat(ageSel.value) || 0;
      renderTaxCalculator();
    });
  }

  const holdSel = root.querySelector('#tax-hold-credit');
  if (holdSel) {
    holdSel.addEventListener('change', () => {
      uiState.holdCredit = parseFloat(holdSel.value) || 0;
      renderTaxCalculator();
    });
  }

  const urbanCheck = root.querySelector('#tax-urban-check');
  if (urbanCheck) {
    urbanCheck.addEventListener('change', () => {
      uiState.includeUrban = urbanCheck.checked;
      renderTaxCalculator();
    });
  }
}

export function initTaxCalculator(containerId = 'tax-calc-section') {
  uiState.container = document.getElementById(containerId);
  renderTaxCalculator();
}

export function updateTaxCalculatorContext({ primary = null, compare = null, complexName = '' } = {}) {
  uiState.context = { primary, compare, complexName };
  if (uiState.sourceMode === 'compare' && !compare?.price) {
    uiState.sourceMode = 'primary';
  }
  if (uiState.sourceMode === 'both' && (!primary?.price || !compare?.price)) {
    uiState.sourceMode = 'primary';
  }
  if (uiState.sourceMode === 'custom' && uiState.customPriceWon === 0 && primary?.price) {
    uiState.sourceMode = 'primary';
  }
  renderTaxCalculator();
}
