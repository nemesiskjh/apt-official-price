/**
 * 서울·경기 구/시별 아파트 매매 실거래가 집계 API 클라이언트
 * - 초기 3D 지도 렌더링용 정적 지오메트리(data/capitalGeo.json) + 최근 스냅샷(data/regionSnapshot.json) 로드
 * - 구/시 선택 시 국토교통부 실거래가 API를 실시간 호출하여 3·5·10년 월별·연도별 추이 산출 및 localStorage 캐시
 */

import { getTradeKey } from './tradeApi.js';

const TRADE_ENDPOINT =
  'https://apis.data.go.kr/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev';
const STORAGE_REGION_CACHE = 'apt_region_trend_v3';
const CACHE_MAX = 1400;
const CONCURRENCY = 4;
const MAX_PAGES = 3;
const SQM_PER_PYEONG = 3.305785;

let geoCache = null;
let snapshotCache = null;
const memMonthCache = new Map(); // `${regionId}:${ym}` -> { t, data }

export async function loadCapitalGeo() {
  if (geoCache) return geoCache;
  const res = await fetch('./data/capitalGeo.json');
  if (!res.ok) throw new Error('수도권 행정구역 지도를 불러오지 못했습니다.');
  geoCache = await res.json();
  return geoCache;
}

export async function loadRegionSnapshot() {
  if (snapshotCache) return snapshotCache;
  try {
    const res = await fetch('./data/regionSnapshot.json');
    if (res.ok) {
      snapshotCache = await res.json();
      return snapshotCache;
    }
  } catch {
    // ignore fallback
  }
  snapshotCache = { months: [], updatedAt: '', stats: {} };
  return snapshotCache;
}

function recentYearMonths(count) {
  const now = new Date();
  const out = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

function ttlFor(ym, count = 1) {
  if (!count) return 30 * 60 * 1000; // 빈 결과는 일시 오류·신고 지연 대비 30분만 캐시
  const cur = recentYearMonths(2);
  return cur.includes(ym) ? 6 * 3600 * 1000 : 14 * 24 * 3600 * 1000;
}

function readStorageCache() {
  try {
    const raw = localStorage.getItem(STORAGE_REGION_CACHE);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeStorageCache(obj) {
  try {
    const keys = Object.keys(obj);
    if (keys.length > CACHE_MAX) {
      keys
        .sort((a, b) => (obj[a]?.t || 0) - (obj[b]?.t || 0))
        .slice(0, keys.length - CACHE_MAX)
        .forEach((k) => delete obj[k]);
    }
    localStorage.setItem(STORAGE_REGION_CACHE, JSON.stringify(obj));
  } catch {
    try {
      localStorage.removeItem(STORAGE_REGION_CACHE);
    } catch {
      // ignore
    }
  }
}

function getCodesForYm(region, ym) {
  if (region.legacyLawd && ym < region.legacyLawd.before) {
    return region.legacyLawd.codes;
  }
  return region.lawdCodes;
}

function tagText(el, name) {
  const n = el.getElementsByTagName(name)[0];
  return n ? (n.textContent || '').trim() : '';
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchCodeMonthPage(serviceKey, lawdCd, ym, pageNo = 1) {
  const url = new URL(TRADE_ENDPOINT);
  url.searchParams.set('serviceKey', serviceKey);
  url.searchParams.set('LAWD_CD', lawdCd);
  url.searchParams.set('DEAL_YMD', ym);
  url.searchParams.set('pageNo', String(pageNo));
  url.searchParams.set('numOfRows', '1000');

  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(350 * attempt);
    try {
      const res = await fetch(url.toString());
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        if (res.status === 401 || res.status === 403) {
          err.code = 'AUTH_ERR';
          throw err;
        }
        lastErr = err;
        if (res.status === 429 || res.status >= 500) continue;
        throw err;
      }

      const text = await res.text();
      const doc = new DOMParser().parseFromString(text, 'text/xml');
      if (doc.getElementsByTagName('parsererror').length) {
        lastErr = new Error('실거래가 XML 응답 파싱 오류');
        continue;
      }

      const code = tagText(doc, 'resultCode') || tagText(doc, 'returnReasonCode');
      const authMsg = tagText(doc, 'returnAuthMsg') || tagText(doc, 'errMsg');
      if (code && code !== '00' && code !== '000') {
        const msg = tagText(doc, 'resultMsg') || authMsg || `오류(${code})`;
        const err = new Error(msg);
        if (/^(20|22|30|31|32)$/.test(code)) {
          err.code = 'AUTH_ERR';
          throw err;
        }
        lastErr = err;
        continue;
      }
      if (!code && authMsg) {
        const err = new Error(authMsg);
        err.code = 'AUTH_ERR';
        throw err;
      }
      if (!code && !doc.getElementsByTagName('header').length && !doc.getElementsByTagName('items').length) {
        lastErr = new Error('비정상 API 응답');
        continue;
      }

      const totalCount = parseInt(tagText(doc, 'totalCount'), 10) || 0;
      const items = doc.getElementsByTagName('item');
      const rows = [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (tagText(it, 'cdealType')) continue; // 해제 거래 제외
        const amtStr = tagText(it, 'dealAmount').replace(/,/g, '');
        const areaStr = tagText(it, 'excluUseAr');
        const price = parseInt(amtStr, 10) * 10000;
        const area = parseFloat(areaStr);
        if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(area) || area <= 0) continue;
        const dy = tagText(it, 'dealYear');
        const dm = tagText(it, 'dealMonth').padStart(2, '0');
        const dd = tagText(it, 'dealDay').padStart(2, '0');
        const dealDate = dy && dm && dd ? `${dy}-${dm}-${dd}` : '';
        rows.push({
          price,
          area,
          dealDate,
          aptNm: tagText(it, 'aptNm'),
          umdNm: tagText(it, 'umdNm')
        });
      }
      return { rows, totalCount, rawCount: items.length };
    } catch (err) {
      if (err.code === 'AUTH_ERR') throw err;
      lastErr = err;
    }
  }
  throw lastErr || new Error('실거래가 API 조회 실패');
}

async function fetchCodeMonthRows(serviceKey, lawdCd, ym) {
  const all = [];
  let page = 1;
  let fetchedRaw = 0;
  let totalCount = 0;
  do {
    const res = await fetchCodeMonthPage(serviceKey, lawdCd, ym, page);
    all.push(...res.rows);
    fetchedRaw += res.rawCount;
    totalCount = res.totalCount;
    page += 1;
  } while (fetchedRaw < totalCount && page <= MAX_PAGES);
  return all;
}

function aggregateRows(ym, rows) {
  if (!rows.length) {
    return {
      ym,
      count: 0,
      avgPrice: 0,
      avg59Price: 0,
      avg84Price: 0,
      avg114Price: 0,
      pyeongPrice: 0,
      maxPrice: 0,
      minPrice: 0,
      topApt: '',
      latestDealDate: ''
    };
  }
  let sumPrice = 0;
  let sumUnit = 0;
  let sum59 = 0;
  let cnt59 = 0;
  let sum84 = 0;
  let cnt84 = 0;
  let sum114 = 0;
  let cnt114 = 0;
  let maxPrice = 0;
  let minPrice = Infinity;
  let topApt = '';
  let latestDealDate = '';

  for (const r of rows) {
    sumPrice += r.price;
    sumUnit += r.price / r.area;
    if (r.area >= 50 && r.area <= 69) {
      sum59 += r.price;
      cnt59 += 1;
    }
    if (r.area >= 80 && r.area <= 89) {
      sum84 += r.price;
      cnt84 += 1;
    }
    if (r.area >= 105 && r.area <= 125) {
      sum114 += r.price;
      cnt114 += 1;
    }
    if (r.price > maxPrice) {
      maxPrice = r.price;
      topApt = r.aptNm || '';
    }
    if (r.price < minPrice) minPrice = r.price;
    if (r.dealDate && r.dealDate > latestDealDate) latestDealDate = r.dealDate;
  }

  const avgUnit = sumUnit / rows.length;
  const avgPrice = Math.round(sumPrice / rows.length);
  const avg59Price = cnt59 >= 2 ? Math.round(sum59 / cnt59) : Math.round(avgUnit * 59.9);
  const avg84Price = cnt84 >= 2 ? Math.round(sum84 / cnt84) : Math.round(avgUnit * 84.9);
  const avg114Price = cnt114 >= 2 ? Math.round(sum114 / cnt114) : Math.round(avgUnit * 114.9);
  const pyeongPrice = Math.round(avgUnit * SQM_PER_PYEONG);

  return {
    ym,
    count: rows.length,
    avgPrice,
    avg59Price,
    avg84Price,
    avg114Price,
    pyeongPrice,
    maxPrice,
    minPrice: Number.isFinite(minPrice) ? minPrice : 0,
    topApt,
    latestDealDate
  };
}

async function fetchRegionMonth(serviceKey, region, ym, storageObj, dirtyFlag) {
  const cKey = `${region.id}:${ym}`;
  const mem = memMonthCache.get(cKey);
  if (mem && Date.now() - mem.t < ttlFor(ym, mem.data?.count)) return mem.data;

  const hit = storageObj[cKey];
  if (hit && hit.d && Date.now() - hit.t < ttlFor(ym, hit.d.count)) {
    memMonthCache.set(cKey, { t: hit.t, data: hit.d });
    return hit.d;
  }

  const codes = getCodesForYm(region, ym);
  const allRows = [];
  for (const c of codes) {
    const rows = await fetchCodeMonthRows(serviceKey, c, ym);
    allRows.push(...rows);
  }
  const agg = aggregateRows(ym, allRows);
  const now = Date.now();
  memMonthCache.set(cKey, { t: now, data: agg });
  if (agg.count > 0) {
    storageObj[cKey] = { t: now, d: agg };
    dirtyFlag.changed = true;
  }
  return agg;
}

/**
 * 선택 구/시의 최근 N년(3/5/10년) 월별 실거래가 추이 조회
 */
export async function loadRegionTrend(region, years = 3, { onProgress, onPartial, signal } = {}) {
  const serviceKey = getTradeKey();
  if (!serviceKey) {
    const err = new Error('실거래가 API 인증키가 필요합니다.');
    err.code = 'AUTH_ERR';
    throw err;
  }

  const monthsCount = years * 12;
  const yms = recentYearMonths(monthsCount);
  const storageObj = readStorageCache();
  const dirtyFlag = { changed: false };
  const results = new Array(yms.length);

  let cursor = 0;
  let done = 0;
  let fatal = null;
  let lastEmit = 0;

  async function worker() {
    while (!fatal && !signal?.aborted) {
      const idx = cursor++;
      if (idx >= yms.length) return;
      try {
        results[idx] = await fetchRegionMonth(serviceKey, region, yms[idx], storageObj, dirtyFlag);
      } catch (err) {
        if (err.code === 'AUTH_ERR') {
          fatal = err;
          return;
        }
        results[idx] = null;
      }
      done += 1;
      if (onProgress) onProgress(done, yms.length);
      if (onPartial && (done - lastEmit >= 6 || done === yms.length)) {
        lastEmit = done;
        const partial = results.filter((x) => x && x.count > 0).sort((a, b) => a.ym.localeCompare(b.ym));
        onPartial(partial);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, yms.length) }, worker));

  if (dirtyFlag.changed) {
    writeStorageCache(storageObj);
  }
  if (signal?.aborted) return null;
  if (fatal) throw fatal;

  const monthly = results.filter(Boolean).sort((a, b) => a.ym.localeCompare(b.ym));
  const failedCount = results.filter((x) => x === null).length;
  return { monthly, years, failedCount };
}

/**
 * 현재 지도에 표시된 구/시들의 최근 3개월 시세를 실시간 최신화
 */
export async function refreshRegionsLive(regions, { onProgress } = {}) {
  const serviceKey = getTradeKey();
  if (!serviceKey) throw new Error('실거래가 API 인증키가 필요합니다.');

  const yms = recentYearMonths(3).reverse(); // 과거 -> 최신 순
  const storageObj = readStorageCache();
  const dirtyFlag = { changed: false };
  const updated = {};
  let cursor = 0;
  let done = 0;

  async function worker() {
    while (cursor < regions.length) {
      const idx = cursor++;
      const reg = regions[idx];
      try {
        const mList = [];
        for (const ym of yms) {
          mList.push(await fetchRegionMonth(serviceKey, reg, ym, storageObj, dirtyFlag));
        }
        const valid = mList.filter((m) => m && m.count > 0);
        if (valid.length) {
          const totalCnt = valid.reduce((s, m) => s + m.count, 0);
          const avgPrice = Math.round(valid.reduce((s, m) => s + m.avgPrice * m.count, 0) / totalCnt);
          const avg59Price = Math.round(valid.reduce((s, m) => s + (m.avg59Price || 0) * m.count, 0) / totalCnt);
          const avg84Price = Math.round(valid.reduce((s, m) => s + m.avg84Price * m.count, 0) / totalCnt);
          const avg114Price = Math.round(valid.reduce((s, m) => s + (m.avg114Price || 0) * m.count, 0) / totalCnt);
          const pyeongPrice = Math.round(valid.reduce((s, m) => s + m.pyeongPrice * m.count, 0) / totalCnt);
          const maxPrice = Math.max(...valid.map((m) => m.maxPrice));
          const latestDealDate = valid.reduce((a, m) => (m.latestDealDate && m.latestDealDate > a ? m.latestDealDate : a), '');
          const firstYm = valid[0].ym;
          const lastYm = valid[valid.length - 1].ym;
          const periodLabel =
            firstYm === lastYm
              ? `${firstYm.slice(0, 4)}.${firstYm.slice(4, 6)}`
              : `${firstYm.slice(0, 4)}.${firstYm.slice(4, 6)}~${lastYm.slice(0, 4)}.${lastYm.slice(4, 6)}`;
          updated[reg.id] = {
            count: totalCnt,
            avgPrice,
            avg59Price,
            avg84Price,
            avg114Price,
            pyeongPrice,
            maxPrice,
            periodLabel,
            latestDealDate
          };
        }
      } catch {
        // 개별 구 실패 시 기존 스냅샷 유지
      }
      done += 1;
      if (onProgress) onProgress(done, regions.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, regions.length) }, worker));
  if (dirtyFlag.changed) writeStorageCache(storageObj);
  return { stats: updated, months: yms };
}
