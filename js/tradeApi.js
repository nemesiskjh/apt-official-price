/**
 * 국토교통부 아파트 매매 실거래가 상세 자료 API 클라이언트
 *  - 공공데이터포털(data.go.kr) RTMSDataSvcAptTradeDev / getRTMSDataSvcAptTradeDev
 *  - 시군구(LAWD_CD 5자리) + 계약년월(DEAL_YMD) 단위 조회 → 선택 단지(PNU) 거래만 추출
 *  - 브라우저에서 직접 호출(CORS 허용) / XML 응답을 DOMParser 로 파싱
 *  - 인증키는 사용자가 [실거래가 API 설정]에서 입력하며 브라우저(localStorage)에만 저장됩니다.
 */

const TRADE_ENDPOINT =
  'https://apis.data.go.kr/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev';
/**
 * 기본 공공데이터포털 인증키 (V-World 기본키와 같은 방식으로 내장).
 * 화면의 [실거래가 API 설정]에서 다른 키를 저장하면 그 키가 우선합니다.
 */
export const DEFAULT_TRADE_KEY = 'ca0e55da35269dc995c6b063a44b9e14f6b153a1c734db2b04d5b1a03df6479c';
const STORAGE_KEY_TRADE = 'apt_trade_molit_key_v1';
const STORAGE_CACHE = 'apt_trade_cache_v1';
const PAGE_SIZE = 1000;
const MAX_PAGES = 6;
const CONCURRENCY = 5;
const CACHE_MAX_ENTRIES = 1000;
const SQM_PER_PYEONG = 3.305785;

/* -------------------------------------------------------------------------
 * 인증키 설정
 * ---------------------------------------------------------------------- */

/** 포털에서 복사한 Encoding 키(%2B 등 포함)와 Decoding 키 모두 허용 */
function normalizeServiceKey(raw) {
  const key = String(raw || '').trim();
  if (!key) return '';
  if (/%[0-9A-Fa-f]{2}/.test(key)) {
    try {
      return decodeURIComponent(key);
    } catch {
      return key;
    }
  }
  return key;
}

/** 사용자가 저장한 키 (없으면 빈 문자열) */
export function getSavedTradeKey() {
  try {
    return String(localStorage.getItem(STORAGE_KEY_TRADE) || '').trim();
  } catch {
    return '';
  }
}

/** 실제 호출에 쓰는 키: 사용자 저장 키 > 기본 키 */
export function getTradeKey() {
  return normalizeServiceKey(getSavedTradeKey() || DEFAULT_TRADE_KEY);
}

export function saveTradeKey(key) {
  try {
    const clean = String(key || '').trim();
    if (clean) localStorage.setItem(STORAGE_KEY_TRADE, clean);
    else localStorage.removeItem(STORAGE_KEY_TRADE);
  } catch {
    // ignore
  }
}

export function hasTradeKey() {
  return Boolean(getTradeKey());
}

/* -------------------------------------------------------------------------
 * 유틸
 * ---------------------------------------------------------------------- */

export function sqmToPyeong(sqm) {
  return sqm / SQM_PER_PYEONG;
}

/** 19자리 PNU → 실거래가 매칭용 키 (시군구 · 읍면동 · 본번 · 부번) */
export function parsePnu(pnu) {
  const s = String(pnu || '');
  if (!/^\d{19}$/.test(s)) return null;
  return {
    sggCd: s.slice(0, 5),
    umdCd: s.slice(5, 10),
    bon: parseInt(s.slice(11, 15), 10),
    bu: parseInt(s.slice(15, 19), 10)
  };
}

function normName(name) {
  return String(name || '')
    .replace(/\([^)]*\)/g, '')
    .replace(/[\s\-_·.,]/g, '')
    .toLowerCase();
}

/** 단지명 후보 목록 → 정규화 (실거래 단지명 보조 매칭용) */
function buildNameCandidates(names) {
  const set = new Set();
  for (const n of names) {
    const nn = normName(n);
    if (nn.length >= 3) set.add(nn);
  }
  return [...set];
}

function nameMatches(aptNm, candidates) {
  const target = normName(aptNm);
  if (target.length < 3) return false;
  return candidates.some((c) => target === c || target.includes(c) || c.includes(target));
}

function xmlText(node, tag) {
  const el = node.getElementsByTagName(tag)[0];
  return el ? (el.textContent || '').trim() : '';
}

function toInt(v) {
  const n = parseInt(String(v ?? '').replace(/[^\d-]/g, ''), 10);
  return Number.isFinite(n) ? n : 0;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 최근 N개월 계약년월 목록 (최신 → 과거) */
export function recentYearMonths(count, base = new Date()) {
  const list = [];
  let y = base.getFullYear();
  let m = base.getMonth() + 1;
  for (let i = 0; i < count; i++) {
    list.push(`${y}${pad2(m)}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return list;
}

/* -------------------------------------------------------------------------
 * 로컬 캐시 (월 단위 · 단지 단위)
 * ---------------------------------------------------------------------- */

const memCache = new Map();

function currentYm() {
  const d = new Date();
  return d.getFullYear() * 12 + d.getMonth();
}

function ymIndex(ym) {
  return parseInt(ym.slice(0, 4), 10) * 12 + (parseInt(ym.slice(4, 6), 10) - 1);
}

/** 최근 3개월은 신고 지연으로 거래가 추가되므로 캐시 수명을 짧게 */
function ttlFor(ym) {
  const age = currentYm() - ymIndex(ym);
  return age <= 2 ? 3 * 3600_000 : 7 * 24 * 3600_000;
}

function readDiskCache() {
  try {
    const raw = localStorage.getItem(STORAGE_CACHE);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeDiskCache(obj) {
  try {
    const keys = Object.keys(obj);
    if (keys.length > CACHE_MAX_ENTRIES) {
      keys
        .sort((a, b) => obj[a].t - obj[b].t)
        .slice(0, keys.length - CACHE_MAX_ENTRIES)
        .forEach((k) => delete obj[k]);
    }
    localStorage.setItem(STORAGE_CACHE, JSON.stringify(obj));
  } catch {
    // 용량 초과 시 캐시 초기화
    try {
      localStorage.removeItem(STORAGE_CACHE);
    } catch {
      // ignore
    }
  }
}

export function clearTradeCache() {
  memCache.clear();
  try {
    localStorage.removeItem(STORAGE_CACHE);
  } catch {
    // ignore
  }
}

/* -------------------------------------------------------------------------
 * API 호출
 * ---------------------------------------------------------------------- */

function makeError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

async function fetchPage(serviceKey, sggCd, ym, pageNo) {
  const url = new URL(TRADE_ENDPOINT);
  url.searchParams.set('serviceKey', serviceKey);
  url.searchParams.set('LAWD_CD', sggCd);
  url.searchParams.set('DEAL_YMD', ym);
  url.searchParams.set('pageNo', String(pageNo));
  url.searchParams.set('numOfRows', String(PAGE_SIZE));

  let res;
  try {
    res = await fetch(url.toString());
  } catch {
    throw makeError(
      '공공데이터포털 서버에 연결하지 못했습니다. 네트워크 상태를 확인해 주세요.',
      'NETWORK_ERROR'
    );
  }

  const text = await res.text();
  const doc = new DOMParser().parseFromString(text, 'text/xml');

  if (doc.getElementsByTagName('parsererror').length) {
    throw makeError(`실거래가 API 응답을 해석하지 못했습니다. (HTTP ${res.status})`, 'PARSE_ERROR');
  }

  // 인증/쿼터 오류 형식: <OpenAPI_ServiceResponse><cmmMsgHeader>…
  const authMsg = xmlText(doc, 'returnAuthMsg') || xmlText(doc, 'errMsg');
  const reasonCode = xmlText(doc, 'returnReasonCode');
  if (authMsg && !doc.getElementsByTagName('item').length && !xmlText(doc, 'resultCode')) {
    throw makeError(describeAuthError(authMsg, reasonCode), `AUTH_${reasonCode || 'ERR'}`);
  }

  const resultCode = xmlText(doc, 'resultCode');
  if (resultCode && !['00', '000'].includes(resultCode)) {
    throw makeError(
      `실거래가 API 오류: ${xmlText(doc, 'resultMsg') || resultCode}`,
      `API_${resultCode}`
    );
  }

  const items = [...doc.getElementsByTagName('item')].map((item) => {
    const obj = {};
    for (const child of item.children) obj[child.tagName] = (child.textContent || '').trim();
    return obj;
  });

  return { items, totalCount: toInt(xmlText(doc, 'totalCount')) };
}

function describeAuthError(msg, code) {
  const m = `${msg} ${code}`.toUpperCase();
  if (m.includes('NOT_REGISTERED') || code === '30') {
    return '등록되지 않은 인증키입니다. 공공데이터포털에서 「국토교통부_아파트 매매 실거래가 상세 자료」 활용신청 후 발급된 인증키를 입력해 주세요.';
  }
  if (m.includes('LIMITED_NUMBER') || code === '22') {
    return '실거래가 API 일일 호출 한도를 초과했습니다. 내일 다시 시도하거나 조회 기간을 줄여 주세요.';
  }
  if (m.includes('ACCESS_DENIED') || code === '20') {
    return '해당 API 사용 권한이 없습니다. 공공데이터포털 활용신청 승인 상태를 확인해 주세요.';
  }
  if (m.includes('EXPIRED') || code === '32') {
    return '인증키 사용 기한이 만료되었습니다. 공공데이터포털에서 갱신해 주세요.';
  }
  return `실거래가 API 인증 오류: ${msg}${code ? ` (${code})` : ''}`;
}

/** 시군구·월 전체 거래를 페이지 순회하며 수집 */
async function fetchMonthAll(serviceKey, sggCd, ym) {
  const all = [];
  let page = 1;
  let total = 0;
  do {
    const { items, totalCount } = await fetchPage(serviceKey, sggCd, ym, page);
    all.push(...items);
    total = totalCount;
    page += 1;
  } while (all.length < total && page <= MAX_PAGES);
  return all;
}

function normalizeTrade(raw) {
  const year = toInt(raw.dealYear);
  const month = toInt(raw.dealMonth);
  const day = toInt(raw.dealDay);
  const area = parseFloat(raw.excluUseAr) || 0;
  return {
    date: `${year}-${pad2(month)}-${pad2(day)}`,
    ym: `${year}${pad2(month)}`,
    year,
    month,
    day,
    price: toInt(raw.dealAmount) * 10_000,
    area,
    // 전용면적 '타입' 표기: 84.97㎡ → 84㎡ 타입 (소수점 버림)
    areaGroup: Math.floor(area + 0.0001),
    floor: toInt(raw.floor),
    dong: raw.aptDong || '',
    aptNm: raw.aptNm || '',
    buildYear: toInt(raw.buildYear),
    dealingGbn: raw.dealingGbn || '',
    buyerGbn: raw.buyerGbn || '',
    sellerGbn: raw.slerGbn || '',
    cancelled: String(raw.cdealType || '').toUpperCase() === 'O',
    cancelDay: raw.cdealDay || '',
    registered: raw.rgstDate || ''
  };
}

/** 월 데이터에서 선택 단지의 거래만 추출 (지번 일치 또는 같은 동네 + 단지명 일치) */
function pickComplexRows(rawItems, keys, nameCandidates) {
  return rawItems
    .filter((r) => {
      if (r.umdCd && r.umdCd !== keys.umdCd) return false;
      const byLot = toInt(r.bonbun) === keys.bon && toInt(r.bubun) === keys.bu;
      return byLot || nameMatches(r.aptNm, nameCandidates);
    })
    .map(normalizeTrade);
}

async function loadMonth(serviceKey, cplx, ym) {
  const cacheKey = `${cplx.pnu}:${ym}`;
  const mem = memCache.get(cacheKey);
  if (mem && Date.now() - mem.t < ttlFor(ym)) return mem.rows;

  const disk = readDiskCache();
  const hit = disk[cacheKey];
  if (hit && Date.now() - hit.t < ttlFor(ym)) {
    memCache.set(cacheKey, hit);
    return hit.rows;
  }

  const raw = await fetchMonthAll(serviceKey, cplx.keys.sggCd, ym);
  const rows = pickComplexRows(raw, cplx.keys, cplx.nameCandidates);
  const entry = { t: Date.now(), rows };
  memCache.set(cacheKey, entry);

  const latest = readDiskCache();
  latest[cacheKey] = entry;
  writeDiskCache(latest);
  return rows;
}

/**
 * 선택 단지의 최근 N개월 매매 실거래 전체 조회
 * @param {{pnu:string,name?:string,shortName?:string}} complex
 * @param {number} months
 * @param {(done:number,total:number)=>void} [onProgress]
 */
export async function loadComplexTrades(complex, months = 24, onProgress) {
  const serviceKey = getTradeKey();
  if (!serviceKey) {
    throw makeError('실거래가 API 인증키가 설정되지 않았습니다.', 'NO_KEY');
  }
  const keys = parsePnu(complex.pnu);
  if (!keys) {
    throw makeError('단지의 지번(PNU) 정보가 올바르지 않아 실거래가를 조회할 수 없습니다.', 'BAD_PNU');
  }

  const cplx = {
    pnu: complex.pnu,
    keys,
    nameCandidates: buildNameCandidates([complex.shortName, complex.name, complex.aphusNm])
  };

  const yms = recentYearMonths(months);
  const results = new Array(yms.length);
  let cursor = 0;
  let done = 0;
  let fatal = null;

  async function worker() {
    while (!fatal) {
      const idx = cursor++;
      if (idx >= yms.length) return;
      try {
        results[idx] = await loadMonth(serviceKey, cplx, yms[idx]);
      } catch (err) {
        // 인증·한도 오류는 즉시 중단, 일시적 오류는 해당 월만 건너뜀
        if (/^(AUTH_|NO_KEY|BAD_PNU)/.test(err.code || '')) {
          fatal = err;
          return;
        }
        results[idx] = null;
        cplx.partialError = err;
      }
      done += 1;
      if (onProgress) onProgress(done, yms.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, yms.length) }, worker));
  if (fatal) throw fatal;

  const failedMonths = yms.filter((_, i) => results[i] === null);
  const trades = dedupeTrades(results.filter(Boolean).flat())
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.price - a.price));

  return { trades, months, failedMonths };
}

/**
 * 동일 거래가 '동 정보 없음'/'동 정보 있음' 두 행으로 내려오는 경우(등기 후 동 정보 보완)가 있어
 * 같은 계약일·금액·면적·층의 거래에 동 정보가 있는 행이 있으면 동 정보 없는 행은 제거한다.
 */
function dedupeTrades(trades) {
  const groups = new Map();
  for (const t of trades) {
    const k = `${t.date}|${t.price}|${t.area}|${t.floor}|${t.cancelled ? 1 : 0}`;
    const g = groups.get(k) || [];
    g.push(t);
    groups.set(k, g);
  }
  const out = [];
  for (const g of groups.values()) {
    const withDong = g.filter((t) => t.dong);
    out.push(...(withDong.length ? withDong : g));
  }
  return out;
}

/** 거래 목록에서 전용면적 타입(㎡, 소수점 버림)별 건수 집계 */
export function summarizeAreaGroups(trades) {
  const map = new Map();
  for (const t of trades) {
    if (t.cancelled || !t.areaGroup) continue;
    const g = map.get(t.areaGroup) || { group: t.areaGroup, count: 0, areaSum: 0, latest: '' };
    g.count += 1;
    g.areaSum += t.area;
    if (t.date > g.latest) g.latest = t.date;
    map.set(t.areaGroup, g);
  }
  return [...map.values()]
    .map((g) => ({ ...g, avgArea: g.areaSum / g.count }))
    .sort((a, b) => a.group - b.group);
}
