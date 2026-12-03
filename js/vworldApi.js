/**
 * V-World (국토교통부 디지털트윈국토) 실시간 공공데이터 API 클라이언트
 * - 공동주택가격속성조회: /ned/data/getApartHousingPriceAttr
 * - 개별공시지가속성조회: /ned/data/getIndvdLandPriceAttr
 * - 장소/주소 통합검색:   /req/search
 * - 지적도 필지(PNU) 조회: /req/data (LP_PA_CBND_BUBUN) & /req/address
 */

export const DEFAULT_API_KEY = '0FC2D7AB-392B-41E9-9FA3-1DA1F444B22E';
export const DEFAULT_DOMAIN = 'https://nemesiskjh.github.io';

const STORAGE_KEY_API = 'apt_official_vworld_key_v1';
const STORAGE_KEY_DOMAIN = 'apt_official_vworld_domain_v1';
const VWORLD_BASE = 'https://api.vworld.kr';

export const DEFAULT_COMPLEX = {
  id: 'bangbae-lotte-arte',
  name: '롯데캐슬아르떼 (방배롯데캐슬아르떼)',
  shortName: '롯데캐슬아르떼',
  pnu: '1165010100104240028',
  parcelAddr: '서울특별시 서초구 방배동 424-28',
  roadAddr: '서울특별시 서초구 방배천로18길 11',
  defaultPrimary: { dong: '103', ho: '1302' },
  defaultSecondary: { dong: '111', ho: '1501' },
  // 실거래가 화면 기본 평형 (전용면적 84㎡ 타입)
  defaultArea: 84
};

/** 기본 제공 단지 (빠른 단지 선택 · 내 대시보드 기본값) */
export const HILLSTATE_CLASSYAN = {
  id: 'singil-hillstate-classyan',
  name: '힐스테이트 클래시안',
  shortName: '힐스테이트 클래시안',
  pnu: '1156013200149690000',
  parcelAddr: '서울특별시 영등포구 신길동 4969',
  roadAddr: '서울특별시 영등포구 신길로28길 9'
};

export const SINGIL_CENTRAL_XI = {
  id: 'singil-central-xi',
  name: '신길센트럴자이',
  shortName: '신길센트럴자이',
  pnu: '1156013200149640000',
  parcelAddr: '서울특별시 영등포구 신길동 4964',
  roadAddr: '서울특별시 영등포구 신길로29길 17'
};

/** 빠른 단지 선택 기본 목록: 롯데캐슬아르떼 + 힐스테이트 클래시안 103동 2001호 + 신길센트럴자이 111동 402호 */
export const QUICK_COMPLEXES = [
  DEFAULT_COMPLEX,
  { ...HILLSTATE_CLASSYAN, dong: '103', ho: '2001' },
  { ...SINGIL_CENTRAL_XI, dong: '111', ho: '402' }
];

/** 내 대시보드 기본 카드 (공시가격 + 실거래가) */
export const DEFAULT_DASHBOARD_ITEMS = [
  { ...DEFAULT_COMPLEX, kind: 'official', dong: '103', ho: '1302' },
  { ...DEFAULT_COMPLEX, kind: 'official', dong: '111', ho: '1501' },
  { ...HILLSTATE_CLASSYAN, kind: 'official', dong: '103', ho: '2001' },
  { ...SINGIL_CENTRAL_XI, kind: 'official', dong: '111', ho: '402' },
  { ...DEFAULT_COMPLEX, kind: 'trade', area: 84 },
  { ...DEFAULT_COMPLEX, kind: 'trade', area: 147 },
  { ...HILLSTATE_CLASSYAN, kind: 'trade', area: 84 },
  { ...SINGIL_CENTRAL_XI, kind: 'trade', area: 59 }
];

let resolvedWorkingDomain = null;
let jsonpSeq = 0;
const inflightMap = new Map();

// Complex & Price In-Memory Session Cache (실시간 조회 후 동·호 전환 즉시 응답용)
const complexDirectoryCache = new Map(); // pnu -> { latestYear, totalCount, units, dongMap, aphusNm, ldCodeNm, mnnmSlno }
const fullYearRowsCache = new Map();     // `${pnu}:${year}` -> Array<row>
const unitYearRowCache = new Map();      // `${pnu}:${year}:${normDong}:${normHo}` -> row | null
const landPriceCache = new Map();        // pnu -> Map<year, { jiga, stdDate }>

export function getApiConfig() {
  try {
    const savedKey = (localStorage.getItem(STORAGE_KEY_API) || '').trim();
    const savedDomain = localStorage.getItem(STORAGE_KEY_DOMAIN);
    return {
      key: savedKey || DEFAULT_API_KEY,
      domain: savedDomain !== null ? savedDomain.trim() : DEFAULT_DOMAIN,
      isCustom: Boolean(savedKey && savedKey !== DEFAULT_API_KEY)
    };
  } catch {
    return { key: DEFAULT_API_KEY, domain: DEFAULT_DOMAIN, isCustom: false };
  }
}

export function saveApiConfig(key, domain) {
  resolvedWorkingDomain = null;
  try {
    const cleanKey = (key || '').trim();
    const cleanDomain = (domain || '').trim();
    if (cleanKey) localStorage.setItem(STORAGE_KEY_API, cleanKey);
    localStorage.setItem(STORAGE_KEY_DOMAIN, cleanDomain);
  } catch {
    // ignore storage errors in private browsing
  }
}

export function resetApiConfig() {
  resolvedWorkingDomain = null;
  try {
    localStorage.removeItem(STORAGE_KEY_API);
    localStorage.removeItem(STORAGE_KEY_DOMAIN);
  } catch {
    // ignore
  }
}

export function clearDataCache() {
  complexDirectoryCache.clear();
  fullYearRowsCache.clear();
  unitYearRowCache.clear();
  landPriceCache.clear();
}

/**
 * 동/호 문자열 정규화 유틸리티 ("제103동" / "103동" / "103" -> "103")
 */
export function normDong(val) {
  const raw = String(val ?? '').trim().replace(/\s+/g, '');
  if (!raw) return '';
  let core = raw.replace(/^제/, '').replace(/동$/, '');
  if (/^\d+$/.test(core)) {
    core = String(parseInt(core, 10));
  }
  return core || raw;
}

export function normHo(val) {
  const raw = String(val ?? '').trim().replace(/\s+/g, '');
  if (!raw) return '';
  let core = raw.replace(/^제/, '').replace(/호$/, '');
  if (/^\d+$/.test(core)) {
    core = String(parseInt(core, 10));
  }
  return core || raw;
}

export function formatDongLabel(val) {
  const raw = String(val ?? '').trim();
  if (!raw) return '-';
  if (raw.endsWith('동')) return raw.replace(/^제/, '');
  return `${normDong(raw)}동`;
}

export function formatHoLabel(val) {
  const raw = String(val ?? '').trim();
  if (!raw) return '-';
  if (raw.endsWith('호')) return raw.replace(/^제/, '');
  return `${normHo(raw)}호`;
}

/**
 * 후보 도메인 목록 생성 (브이월드 서비스 URL 등록 형태 자동 호환)
 */
function getCandidateDomains() {
  const { domain } = getApiConfig();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const host = typeof window !== 'undefined' ? window.location.host : '';

  const list = [
    resolvedWorkingDomain,
    domain,
    DEFAULT_DOMAIN,
    'nemesiskjh.github.io',
    origin,
    host,
    hostname,
    'http://localhost',
    'localhost',
    ''
  ];
  const unique = [];
  for (const item of list) {
    if (item === undefined || item === null) continue;
    const trimmed = String(item).trim();
    if (!unique.includes(trimmed)) unique.push(trimmed);
  }
  return unique;
}

/**
 * 저수준 JSONP 호출
 */
function rawJsonp(urlStr, timeoutMs = 9500) {
  if (inflightMap.has(urlStr)) {
    return inflightMap.get(urlStr);
  }

  const promise = new Promise((resolve, reject) => {
    const cbName = `__vw_cb_${Date.now()}_${++jsonpSeq}`;
    const script = document.createElement('script');
    let settled = false;

    const cleanup = () => {
      try {
        delete window[cbName];
      } catch {
        window[cbName] = undefined;
      }
      if (script.parentNode) {
        script.parentNode.removeChild(script);
      }
      inflightMap.delete(urlStr);
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      const err = new Error('브이월드 공공데이터 서버 응답 시간이 초과되었습니다.');
      err.code = 'TIMEOUT';
      reject(err);
    }, timeoutMs);

    window[cbName] = (payload) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve(payload);
    };

    script.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      const err = new Error('브이월드 공공데이터 서버에 연결하지 못했습니다. (네트워크 또는 해외 IP 제한 확인)');
      err.code = 'NETWORK_ERROR';
      reject(err);
    };

    const sep = urlStr.includes('?') ? '&' : '?';
    script.src = `${urlStr}${sep}callback=${cbName}`;
    script.async = true;
    document.head.appendChild(script);
  });

  inflightMap.set(urlStr, promise);
  return promise;
}

function extractVworldError(data) {
  const err = data?.response?.error;
  if (data?.response?.status === 'ERROR' && err) {
    return { code: String(err.code || 'API_ERROR'), text: String(err.text || 'API 오류') };
  }
  return null;
}

/**
 * 도메인 자동 보정 포함 V-World API 요청
 */
export async function vworldCall(path, params = {}, timeoutMs = 9500) {
  const { key } = getApiConfig();
  if (!key) {
    const err = new Error('브이월드(V-World) API 인증키가 설정되지 않았습니다.');
    err.code = 'NO_KEY';
    throw err;
  }

  const candidates = getCandidateDomains();
  let lastError = null;

  for (const dom of candidates) {
    const url = new URL(path, VWORLD_BASE);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v));
      }
    }
    url.searchParams.set('key', key);
    if (dom) {
      url.searchParams.set('domain', dom);
    }

    const data = await rawJsonp(url.toString(), timeoutMs);
    const apiErr = extractVworldError(data);

    if (!apiErr) {
      resolvedWorkingDomain = dom;
      return data;
    }

    const isDomainMismatch =
      apiErr.code === 'INCORRECT_KEY' ||
      /domain|도메인|URL/i.test(apiErr.text || '');

    if (isDomainMismatch) {
      lastError = apiErr;
      continue;
    }

    if (apiErr.code === 'INVALID_KEY' || apiErr.code === 'UNAVAILABLE_KEY') {
      const e = new Error(`${apiErr.text} (${apiErr.code})`);
      e.code = apiErr.code;
      throw e;
    }

    // 데이터 없음 류 에러는 정상 빈 응답으로 처리 가능하도록 그대로 반환
    if (resolvedWorkingDomain === null) {
      resolvedWorkingDomain = dom;
    }
    return data;
  }

  const domainErr = new Error(
    lastError?.text ||
      '인증키에 등록된 서비스 URL(도메인)과 현재 접속 주소가 일치하지 않습니다. 우측 상단 [API 설정]에서 등록 도메인을 확인해 주세요.'
  );
  domainErr.code = lastError?.code || 'INCORRECT_KEY';
  throw domainErr;
}

/**
 * NED 응답에서 field 배열 안전 추출
 */
function extractNedFields(data) {
  if (!data || typeof data !== 'object') return [];
  const candidates = [
    data?.apartHousingPrices?.field,
    data?.apHousingPrices?.field,
    data?.indvdLandPrices?.field,
    data?.indvdHousingPrices?.field
  ];
  for (const c of candidates) {
    if (c) return Array.isArray(c) ? c : [c];
  }
  for (const val of Object.values(data)) {
    if (val && typeof val === 'object' && val.field) {
      return Array.isArray(val.field) ? val.field : [val.field];
    }
  }
  return [];
}

function stripHtml(str) {
  return String(str ?? '').replace(/<[^>]*>/g, '').trim();
}

function cleanComplexTitle(rawTitle) {
  let t = stripHtml(rawTitle);
  // "방배롯데캐슬아르떼 103동" -> "방배롯데캐슬아르떼"
  t = t.replace(/\s+(제?\d+동|[가-힣A-Z]동|정문|후문|북문|남문|동문|서문|관리사무소|관리실|입구)$/u, '').trim();
  return t || stripHtml(rawTitle);
}

const EXCLUDE_POI_REGEX = /(편의점|세탁|약국|공인중개|부동산|어린이집|유치원|학원|미용실|세차|커피|카페|베이커리|마트|슈퍼|치킨|피자|은행|우체국|경비실|주차장|전기차|충전소)/u;
const BOOST_POI_REGEX = /(아파트|공동주택|주상복합|주거|맨션|타운|캐슬|래미안|자이|푸르지오|힐스테이트|아이파크|더샵|이편한|e편한|아크로|디에이치|엘스|리센츠|트리지움|파크리오|헬리오)/u;

/**
 * 전국 아파트 이름 / 주소 실시간 통합 검색
 */
export async function searchApartments(rawQuery) {
  const query = String(rawQuery ?? '').trim();
  if (!query) return [];

  const commonParams = {
    service: 'search',
    request: 'search',
    version: '2.0',
    crs: 'EPSG:4326',
    size: '25',
    page: '1',
    format: 'json',
    errorformat: 'json'
  };

  const [placeRes, parcelRes, roadRes] = await Promise.allSettled([
    vworldCall('/req/search', { ...commonParams, query, type: 'place' }),
    vworldCall('/req/search', { ...commonParams, query, type: 'address', category: 'parcel', size: '10' }),
    vworldCall('/req/search', { ...commonParams, query, type: 'address', category: 'road', size: '10' })
  ]);

  const results = [];
  const seenParcels = new Set();

  // 내장 기본 단지 빠른 매칭 보조 (롯데캐슬아르떼 등 검색 시 최상단 정확 매칭 보장)
  const compactQ = query.replace(/\s+/g, '');
  for (const preset of QUICK_COMPLEXES) {
    if (
      preset.name.replace(/\s+/g, '').includes(compactQ) ||
      preset.parcelAddr.replace(/\s+/g, '').includes(compactQ)
    ) {
      seenParcels.add(preset.parcelAddr);
      results.push({
        title: preset.shortName || preset.name,
        category: '아파트',
        parcelAddr: preset.parcelAddr,
        roadAddr: preset.roadAddr,
        pnu: preset.pnu,
        point: null,
        score: 200
      });
    }
  }

  // 1. Place(POI) 결과 정제 및 지번 중복 제거
  if (placeRes.status === 'fulfilled') {
    const items = placeRes.value?.response?.result?.items || [];
    for (const it of items) {
      const rawTitle = stripHtml(it.title);
      const cat = stripHtml(it.category);
      const parcelAddr = stripHtml(it.address?.parcel);
      const roadAddr = stripHtml(it.address?.road);
      const keyAddr = parcelAddr || roadAddr || rawTitle;
      if (!keyAddr) continue;

      const isExcludedFacility = EXCLUDE_POI_REGEX.test(rawTitle) || EXCLUDE_POI_REGEX.test(cat);
      const isAptCategory = /아파트|공동주택|주상복합|오피스텔|주택|건물/u.test(cat);
      const isBoostedName = BOOST_POI_REGEX.test(rawTitle);

      if (isExcludedFacility && !cat.includes('아파트단지')) continue;

      const cleanedTitle = cleanComplexTitle(rawTitle);
      if (parcelAddr && seenParcels.has(parcelAddr)) continue;
      if (parcelAddr) seenParcels.add(parcelAddr);

      let score = 50;
      if (cat.includes('아파트')) score += 60;
      else if (isAptCategory) score += 30;
      if (isBoostedName) score += 25;
      if (!/\d+동$/.test(rawTitle)) score += 10;

      results.push({
        title: cleanedTitle,
        category: cat.split('>').pop()?.trim() || '공동주택',
        parcelAddr,
        roadAddr,
        pnu: /^\d{19}$/.test(String(it.id || '')) ? String(it.id) : '',
        point: it.point ? { x: it.point.x, y: it.point.y } : null,
        score
      });
    }
  }

  // 2. 지번 주소 검색 결과 병합 (id가 곧 19자리 PNU)
  if (parcelRes.status === 'fulfilled') {
    const items = parcelRes.value?.response?.result?.items || [];
    for (const it of items) {
      const pnu = String(it.id || '');
      const parcelAddr = stripHtml(it.address?.parcel || it.title);
      const roadAddr = stripHtml(it.address?.road);
      const bldnm = stripHtml(it.address?.bldnm);
      if (!parcelAddr || seenParcels.has(parcelAddr)) continue;
      seenParcels.add(parcelAddr);
      results.push({
        title: bldnm || parcelAddr,
        category: '지번주소',
        parcelAddr,
        roadAddr,
        pnu: /^\d{19}$/.test(pnu) ? pnu : '',
        point: it.point ? { x: it.point.x, y: it.point.y } : null,
        score: bldnm ? 95 : 45
      });
    }
  }

  // 3. 도로명 주소 검색 결과 병합
  if (roadRes.status === 'fulfilled') {
    const items = roadRes.value?.response?.result?.items || [];
    for (const it of items) {
      const parcelAddr = stripHtml(it.address?.parcel);
      const roadAddr = stripHtml(it.address?.road || it.title);
      const bldnm = stripHtml(it.address?.bldnm);
      const dedupKey = parcelAddr || roadAddr;
      if (!dedupKey || seenParcels.has(dedupKey)) continue;
      seenParcels.add(dedupKey);
      results.push({
        title: bldnm || roadAddr,
        category: '도로명주소',
        parcelAddr,
        roadAddr,
        pnu: '',
        point: it.point ? { x: it.point.x, y: it.point.y } : null,
        score: bldnm ? 90 : 40
      });
    }
  }

  // 모든 호출이 인증/네트워크 에러로 실패했는지 점검
  if (
    results.length === 0 &&
    placeRes.status === 'rejected' &&
    parcelRes.status === 'rejected'
  ) {
    throw placeRes.reason;
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, 15);
}

/**
 * 검색 항목에서 19자리 필지고유번호(PNU) 3단계 자동 해석
 */
export async function resolvePnuForItem(item) {
  if (item?.pnu && /^\d{19}$/.test(item.pnu)) {
    return item.pnu;
  }

  // Stage 1: 지번 주소로 /req/search (type=address, category=parcel) 호출 -> item.id가 19자리 PNU
  if (item?.parcelAddr) {
    try {
      const res = await vworldCall('/req/search', {
        service: 'search',
        request: 'search',
        version: '2.0',
        crs: 'EPSG:4326',
        size: '5',
        page: '1',
        query: item.parcelAddr,
        type: 'address',
        category: 'parcel',
        format: 'json',
        errorformat: 'json'
      });
      const addrItems = res?.response?.result?.items || [];
      for (const cand of addrItems) {
        const id = String(cand.id || '');
        if (/^\d{19}$/.test(id)) {
          return id;
        }
      }
    } catch {
      // continue to Stage 2
    }
  }

  // Stage 2: 좌표 기반 연속지적도(LP_PA_CBND_BUBUN) 공간 조회 -> properties.pnu
  if (item?.point?.x && item?.point?.y) {
    try {
      const spatialRes = await vworldCall('/req/data', {
        service: 'data',
        request: 'GetFeature',
        version: '2.0',
        data: 'LP_PA_CBND_BUBUN',
        geomFilter: `POINT(${item.point.x} ${item.point.y})`,
        geometry: 'false',
        size: '5',
        page: '1',
        crs: 'EPSG:4326',
        format: 'json',
        errorFormat: 'json'
      });
      const features = spatialRes?.response?.result?.featureCollection?.features || [];
      for (const f of features) {
        const pnu = String(f?.properties?.pnu || '');
        if (/^\d{19}$/.test(pnu)) {
          return pnu;
        }
      }
    } catch {
      // continue to Stage 3
    }

    // Stage 3: 역지오코딩 /req/address (request=getAddress, type=PARCEL)
    try {
      const revRes = await vworldCall('/req/address', {
        service: 'address',
        request: 'getAddress',
        version: '2.0',
        crs: 'EPSG:4326',
        point: `${item.point.x},${item.point.y}`,
        type: 'PARCEL',
        format: 'json',
        errorFormat: 'json'
      });
      const rList = revRes?.response?.result;
      const first = Array.isArray(rList) ? rList[0] : rList;
      const st = first?.structure;
      const ldCode = st?.level4LC || st?.level4AC;
      const jibunText = String(st?.level5 || st?.detail || '').trim();
      if (ldCode && /^\d{10}$/.test(ldCode) && jibunText) {
        const isSan = /^산/.test(jibunText);
        const clean = jibunText.replace(/^산\s*/, '');
        const m = clean.match(/^(\d+)(?:-(\d+))?/);
        if (m) {
          const bon = m[1].padStart(4, '0');
          const bu = (m[2] || '0').padStart(4, '0');
          return `${ldCode}${isSan ? '2' : '1'}${bon}${bu}`;
        }
      }
    } catch {
      // ignore
    }
  }

  throw new Error('선택한 단지의 19자리 필지고유번호(PNU)를 확인할 수 없습니다. 도로명 대신 지번 또는 정확한 단지명으로 다시 검색해 주세요.');
}

/**
 * 한국 시간(KST) 기준 현재 연도 반환
 */
export function getCurrentKstYear() {
  try {
    return parseInt(
      new Intl.DateTimeFormat('en', { timeZone: 'Asia/Seoul', year: 'numeric' }).format(new Date()),
      10
    );
  } catch {
    return new Date().getFullYear();
  }
}

/**
 * 특정 PNU + 연도의 전체 세대 페이지 로드 (최대 maxPages 페이지, 1페이지=1000세대)
 */
async function fetchAllComplexRowsForYear(pnu, year, maxPages = 15) {
  const cacheKey = `${pnu}:${year}`;
  if (fullYearRowsCache.has(cacheKey)) {
    return {
      rows: fullYearRowsCache.get(cacheKey),
      totalCount: fullYearRowsCache.get(cacheKey).length
    };
  }

  const allRows = [];
  let totalCount = 0;

  for (let page = 1; page <= maxPages; page++) {
    const res = await vworldCall('/ned/data/getApartHousingPriceAttr', {
      pnu,
      stdrYear: String(year),
      format: 'json',
      numOfRows: '1000',
      pageNo: String(page)
    });

    const wrapper = res?.apartHousingPrices || res?.apHousingPrices || {};
    if (wrapper.totalCount !== undefined) {
      totalCount = parseInt(wrapper.totalCount, 10) || totalCount;
    }

    const items = extractNedFields(res);
    if (!items.length) break;
    allRows.push(...items);

    if (items.length < 1000 || (totalCount > 0 && allRows.length >= totalCount)) {
      break;
    }
  }

  if (allRows.length > 0) {
    fullYearRowsCache.set(cacheKey, allRows);
    // 개별 세대 캐시에도 동시 기록
    for (const r of allRows) {
      const uKey = `${pnu}:${year}:${normDong(r.dongNm)}:${normHo(r.hoNm)}`;
      const prev = unitYearRowCache.get(uKey);
      if (!prev || String(r.stdrMt || '') >= String(prev.stdrMt || '')) {
        unitYearRowCache.set(uKey, r);
      }
    }
  }

  return { rows: allRows, totalCount: totalCount || allRows.length };
}

/**
 * 단지 동·호수 디렉토리 실시간 구성 (최신 공시연도 자동 탐색)
 */
export async function loadComplexDirectory(pnu) {
  if (complexDirectoryCache.has(pnu)) {
    return complexDirectoryCache.get(pnu);
  }

  const curYear = getCurrentKstYear();
  const candidateYears = [curYear, curYear - 1, curYear - 2];

  let latestYear = null;
  let latestRows = [];
  let totalCount = 0;

  for (const yr of candidateYears) {
    const res = await fetchAllComplexRowsForYear(pnu, yr, 15);
    if (res.rows.length > 0) {
      latestYear = yr;
      latestRows = res.rows;
      totalCount = res.totalCount;
      break;
    }
  }

  if (!latestYear || latestRows.length === 0) {
    const err = new Error('해당 지번(PNU)에 공시된 공동주택 가격 데이터가 없습니다. 아파트 단지 본번·부번인지 확인해 주세요.');
    err.code = 'NO_APT_DATA';
    throw err;
  }

  // 동 -> 호 트리 정리
  const dongMap = new Map(); // normDong -> { normDong, label, rawDongNm, hos: Map<normHo, unitMeta> }
  let aphusNm = '';
  let ldCodeNm = '';
  let mnnmSlno = '';

  for (const row of latestRows) {
    if (!aphusNm && row.aphusNm) aphusNm = String(row.aphusNm).trim();
    if (!ldCodeNm && row.ldCodeNm) ldCodeNm = String(row.ldCodeNm).trim();
    if (!mnnmSlno && row.mnnmSlno) mnnmSlno = String(row.mnnmSlno).trim();

    const dNorm = normDong(row.dongNm) || '단일';
    const hNorm = normHo(row.hoNm);
    if (!hNorm) continue;

    if (!dongMap.has(dNorm)) {
      dongMap.set(dNorm, {
        normDong: dNorm,
        rawDongNm: String(row.dongNm || '').trim(),
        label: row.dongNm ? formatDongLabel(row.dongNm) : '단일동',
        hosMap: new Map()
      });
    }

    const dEntry = dongMap.get(dNorm);
    const existingHo = dEntry.hosMap.get(hNorm);
    if (!existingHo || String(row.stdrMt || '') >= String(existingHo.stdrMt || '')) {
      dEntry.hosMap.set(hNorm, {
        normHo: hNorm,
        rawHoNm: String(row.hoNm || '').trim(),
        label: formatHoLabel(row.hoNm),
        prvuseAr: parseFloat(row.prvuseAr) || 0,
        floorNm: String(row.floorNm || '').trim(),
        latestPrice: parseInt(String(row.pblntfPc || '0').replace(/,/g, ''), 10) || 0,
        stdrMt: String(row.stdrMt || '01')
      });
    }
  }

  // 자연 정렬 (숫자 동/호 우선)
  const naturalCompare = (a, b) => {
    const na = parseInt(a, 10);
    const nb = parseInt(b, 10);
    const aNum = /^\d+$/.test(a);
    const bNum = /^\d+$/.test(b);
    if (aNum && bNum) return na - nb;
    if (aNum) return -1;
    if (bNum) return 1;
    return a.localeCompare(b, 'ko');
  };

  const sortedDongs = Array.from(dongMap.values())
    .sort((a, b) => naturalCompare(a.normDong, b.normDong))
    .map((d) => ({
      normDong: d.normDong,
      rawDongNm: d.rawDongNm,
      label: d.label,
      hos: Array.from(d.hosMap.values()).sort((a, b) => naturalCompare(a.normHo, b.normHo))
    }));

  const unitCount = sortedDongs.reduce((acc, d) => acc + d.hos.length, 0);

  const directory = {
    pnu,
    latestYear,
    totalCount: Math.max(totalCount, unitCount),
    unitCount,
    aphusNm,
    ldCodeNm,
    mnnmSlno,
    dongs: sortedDongs
  };

  complexDirectoryCache.set(pnu, directory);
  return directory;
}

/**
 * 대형 단지(> 1000세대)에서 단일 세대 특정 연도 조회 (표기 차이 폴백 포함)
 */
async function fetchSingleUnitYear(pnu, year, dongObj, hoObj) {
  const uKey = `${pnu}:${year}:${dongObj.normDong}:${hoObj.normHo}`;
  if (unitYearRowCache.has(uKey)) {
    return unitYearRowCache.get(uKey);
  }

  // 시도할 dongNm 후보 (예: "103" 및 "103동")
  const dongCandidates = [];
  if (dongObj.rawDongNm) dongCandidates.push(dongObj.rawDongNm);
  if (!dongCandidates.includes(dongObj.normDong)) dongCandidates.push(dongObj.normDong);
  if (!dongCandidates.includes(`${dongObj.normDong}동`)) dongCandidates.push(`${dongObj.normDong}동`);

  const hoCandidates = [];
  if (hoObj.rawHoNm) hoCandidates.push(hoObj.rawHoNm);
  if (!hoCandidates.includes(hoObj.normHo)) hoCandidates.push(hoObj.normHo);

  for (const dCand of dongCandidates) {
    for (const hCand of hoCandidates) {
      const res = await vworldCall('/ned/data/getApartHousingPriceAttr', {
        pnu,
        stdrYear: String(year),
        dongNm: dCand,
        hoNm: hCand,
        format: 'json',
        numOfRows: '20',
        pageNo: '1'
      });
      const items = extractNedFields(res);
      const matched = items.filter(
        (it) => normDong(it.dongNm) === dongObj.normDong && normHo(it.hoNm) === hoObj.normHo
      );
      if (matched.length > 0) {
        matched.sort((a, b) => String(b.stdrMt || '').localeCompare(String(a.stdrMt || '')));
        unitYearRowCache.set(uKey, matched[0]);
        return matched[0];
      }
    }
  }

  unitYearRowCache.set(uKey, null);
  return null;
}

async function runPool(items, limit, fn) {
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      await fn(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * 선택된 세대(1~2개)의 최근 N년(기본 5년, 최대 20년) 공동주택 공시가격 시계열 조회
 */
export async function loadUnitsHistory(directory, unitRequests, yearCount = 5) {
  const { pnu, latestYear, totalCount } = directory;
  const years = Array.from({ length: yearCount }, (_, idx) => latestYear - yearCount + 1 + idx);

  // 1,000세대 이하 단지는 연도당 1회 호출로 단지 전체 세대가 한 번에 수신됨 -> 동·호 변경 시 0ms 즉시 전환!
  if (totalCount <= 1000) {
    await runPool(years, 6, (yr) => fetchAllComplexRowsForYear(pnu, yr, 2));
  } else {
    const tasks = [];
    for (const req of unitRequests) {
      if (!req?.dongObj || !req?.hoObj) continue;
      for (const yr of years) {
        tasks.push({ yr, req });
      }
    }
    await runPool(tasks, 6, ({ yr, req }) => fetchSingleUnitYear(pnu, yr, req.dongObj, req.hoObj));
  }

  return unitRequests.map((req) => {
    if (!req?.dongObj || !req?.hoObj) return null;
    const dNorm = req.dongObj.normDong;
    const hNorm = req.hoObj.normHo;

    const series = years.map((yr) => {
      const uKey = `${pnu}:${yr}:${dNorm}:${hNorm}`;
      const row = unitYearRowCache.get(uKey) || null;
      const price = row ? parseInt(String(row.pblntfPc || '0').replace(/,/g, ''), 10) || null : null;
      const area = row ? parseFloat(row.prvuseAr) || req.hoObj.prvuseAr || 0 : req.hoObj.prvuseAr || 0;
      const stdrMt = row?.stdrMt ? String(row.stdrMt).padStart(2, '0') : '01';
      const lastUpdtDt = row?.lastUpdtDt ? String(row.lastUpdtDt).trim() : '';
      return {
        year: yr,
        price,
        area,
        stdrMt,
        lastUpdtDt,
        floorNm: row?.floorNm || req.hoObj.floorNm || ''
      };
    });

    // 전년 대비 변동액 및 변동률 계산
    for (let i = 0; i < series.length; i++) {
      const cur = series[i];
      const prev = i > 0 ? series[i - 1] : null;
      if (cur.price && prev?.price) {
        cur.yoyDiff = cur.price - prev.price;
        cur.yoyPct = ((cur.price - prev.price) / prev.price) * 100;
      } else {
        cur.yoyDiff = null;
        cur.yoyPct = null;
      }
    }

    return {
      dongNorm: dNorm,
      hoNorm: hNorm,
      dongLabel: req.dongObj.label,
      hoLabel: req.hoObj.label,
      fullLabel: `${req.dongObj.label} ${req.hoObj.label}`,
      area: req.hoObj.prvuseAr,
      floorNm: req.hoObj.floorNm,
      series
    };
  });
}

/**
 * 단지 토지 개별공시지가(원/㎡) 연도별 조회 (보조 지표)
 */
export async function loadLandPriceMap(pnu, years = []) {
  if (landPriceCache.has(pnu)) {
    const cached = landPriceCache.get(pnu);
    const missing = years.filter((y) => !cached.has(y));
    if (missing.length === 0) return cached;
  }

  const map = landPriceCache.get(pnu) || new Map();
  try {
    // 연도별 개별 호출(동시성 제한)로 오래된 연도만 반환되거나 20년 조회 시 과부하 방지
    const targetYears = years.length > 0 ? years : [getCurrentKstYear()];
    await runPool(targetYears, 6, async (yr) => {
      if (map.has(yr)) return;
      const res = await vworldCall('/ned/data/getIndvdLandPriceAttr', {
        pnu,
        stdrYear: String(yr),
        format: 'json',
        numOfRows: '10',
        pageNo: '1'
      });
      const fields = extractNedFields(res);
      if (fields.length > 0) {
        fields.sort((a, b) => String(b.stdrMt || '').localeCompare(String(a.stdrMt || '')));
        const jiga = parseInt(String(fields[0].pblntfPclnd || '0').replace(/,/g, ''), 10);
        if (jiga > 0) {
          map.set(yr, {
            jiga,
            stdrMt: String(fields[0].stdrMt || '01').padStart(2, '0'),
            pblntfDe: String(fields[0].pblntfDe || '').trim(),
            lastUpdtDt: String(fields[0].lastUpdtDt || '').trim()
          });
        }
      }
    });
  } catch {
    // 개별공시지가 미제공 필지(대지권 미분리 등)인 경우 조용히 생략
  }

  landPriceCache.set(pnu, map);
  return map;
}
