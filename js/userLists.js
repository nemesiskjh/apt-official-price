/**
 * 사용자 목록 저장소 (localStorage)
 * - 빠른 단지 선택 칩: 추가 / 삭제 / 기본값 복원
 * - 내 대시보드 카드: 공시가격(동·호수) 또는 실거래가(평형) 항목 추가 / 삭제
 */

import { QUICK_COMPLEXES } from './vworldApi.js';

const KEY_QUICK = 'apt_quick_complexes_v1';
const KEY_DASH = 'apt_dashboard_items_v1';

let changeListener = () => {};

/** 목록이 사용자 조작으로 바뀔 때마다 호출될 콜백 등록 (서버 동기화용) */
export function onListsChanged(fn) {
  changeListener = fn;
}

function readJson(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 저장 불가 환경(사생활 보호 모드 등)에서는 세션 동안만 유지
  }
}

/** 항목 고유키: 단지(PNU) + 동·호수 + 평형 */
export function makeItemKey({ pnu, dong = '', ho = '', area = '' }) {
  return [pnu, dong || '', ho || '', area || ''].join('|');
}

/* -------------------------------------------------------------------------
 * 빠른 단지 선택
 * ---------------------------------------------------------------------- */

let quickMemory = null;

function withKeys(list) {
  return list.map((it) => ({ ...it, id: makeItemKey(it) }));
}

export function getQuickComplexes() {
  if (quickMemory) return quickMemory;
  const saved = readJson(KEY_QUICK);
  quickMemory = saved ? withKeys(saved) : withKeys(QUICK_COMPLEXES);
  return quickMemory;
}

function persistQuick(list) {
  quickMemory = withKeys(list);
  writeJson(KEY_QUICK, quickMemory);
  changeListener();
}

export function hasQuickComplex(item) {
  const key = makeItemKey(item);
  return getQuickComplexes().some((c) => c.id === key);
}

/** @returns {boolean} 새로 추가되었으면 true (이미 있으면 false) */
export function addQuickComplex(item) {
  if (hasQuickComplex(item)) return false;
  persistQuick([...getQuickComplexes(), item]);
  return true;
}

export function removeQuickComplex(id) {
  persistQuick(getQuickComplexes().filter((c) => c.id !== id));
}

export function resetQuickComplexes() {
  quickMemory = null;
  try {
    localStorage.removeItem(KEY_QUICK);
  } catch {
    // ignore
  }
  changeListener();
  return getQuickComplexes();
}

/* -------------------------------------------------------------------------
 * 내 대시보드
 * kind: 'official' (동·호수 공시가격) | 'trade' (평형 실거래가)
 * ---------------------------------------------------------------------- */

let dashMemory = null;

function dashKey(it) {
  return `${it.kind}:${makeItemKey(it)}`;
}

export function getDashboardItems() {
  if (dashMemory) return dashMemory;
  const saved = readJson(KEY_DASH);
  dashMemory = (saved || []).map((it) => ({ ...it, id: dashKey(it) }));
  return dashMemory;
}

function persistDash(list) {
  dashMemory = list.map((it) => ({ ...it, id: dashKey(it) }));
  writeJson(KEY_DASH, dashMemory);
  changeListener();
}

export function hasDashboardItem(item) {
  const id = dashKey(item);
  return getDashboardItems().some((d) => d.id === id);
}

export function addDashboardItem(item) {
  if (hasDashboardItem(item)) return false;
  persistDash([...getDashboardItems(), item]);
  return true;
}

export function removeDashboardItem(id) {
  persistDash(getDashboardItems().filter((d) => d.id !== id));
}

export function dashboardItemId(item) {
  return dashKey(item);
}

/* -------------------------------------------------------------------------
 * 서버 동기화 연동
 * ---------------------------------------------------------------------- */

/** 서버에 저장할 현재 목록 */
export function getListsPayload() {
  const strip = ({ id, ...rest }) => rest;
  return {
    quick: getQuickComplexes().map(strip),
    dashboard: getDashboardItems().map(strip)
  };
}

/** 서버에서 받은 목록으로 교체 (변경 콜백은 호출하지 않음) */
export function replaceLists({ quick, dashboard }) {
  if (quick) {
    quickMemory = withKeys(quick);
    writeJson(KEY_QUICK, quickMemory);
  }
  if (dashboard) {
    dashMemory = dashboard.map((it) => ({ ...it, id: dashKey(it) }));
    writeJson(KEY_DASH, dashMemory);
  }
}
