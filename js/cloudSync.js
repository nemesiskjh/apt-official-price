/**
 * 서버(Google Sheets + Apps Script 웹앱) 동기화
 * - 빠른 단지 선택 / 내 대시보드 목록을 구글 시트에 저장하고 어느 기기에서든 불러옵니다.
 * - 서버 주소가 없으면 기존처럼 이 브라우저(localStorage)에만 저장됩니다.
 * - 시작할 때: 서버에 데이터가 있으면 서버 값을 사용, 없으면 현재 값을 서버로 올립니다.
 *   (아직 서버에 못 올린 변경이 있으면 서버 값 대신 내 변경을 올립니다.)
 * - 변경할 때마다 잠시 뒤 서버로 저장합니다.
 *
 * 서버 코드는 apps-script/Code.gs 참고.
 */

const KEY_URL = 'apt_sync_url_v1';
const KEY_TOKEN = 'apt_sync_token_v1';
const KEY_DIRTY = 'apt_sync_dirty_v1';

/** 기본 서버 주소 (Apps Script 웹앱 배포 URL). 비워 두면 설정 화면에서 입력한 값만 사용 */
export const DEFAULT_SYNC_URL = '';

const PUSH_DELAY_MS = 700;

let statusListener = () => {};
let pushTimer = 0;
let pushing = false;
let pushAgain = false;
let getPayload = null;

function read(key) {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function write(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function getSyncUrl() {
  return (read(KEY_URL) || DEFAULT_SYNC_URL).trim();
}

export function getSavedSyncUrl() {
  return read(KEY_URL).trim();
}

export function getSyncToken() {
  return read(KEY_TOKEN);
}

export function isSyncConfigured() {
  return /^https:\/\/script\.google(usercontent)?\.com\//.test(getSyncUrl());
}

export function saveSyncConfig({ url, token }) {
  write(KEY_URL, (url || '').trim());
  write(KEY_TOKEN, (token || '').trim());
}

export function onSyncStatus(fn) {
  statusListener = fn;
}

function emit(state, message = '') {
  statusListener(state, message);
}

function setDirty(flag) {
  write(KEY_DIRTY, flag ? '1' : '');
}

function isDirty() {
  return read(KEY_DIRTY) === '1';
}

async function request(init) {
  const base = getSyncUrl();
  const token = getSyncToken();
  let res;
  if (init) {
    res = await fetch(base, {
      method: 'POST',
      // text/plain: CORS preflight 없이 전송 (Apps Script 웹앱 요구사항)
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...init, token }),
      redirect: 'follow'
    });
  } else {
    const url = `${base}${base.includes('?') ? '&' : '?'}action=get&token=${encodeURIComponent(token)}`;
    res = await fetch(url, { redirect: 'follow' });
  }
  if (!res.ok) throw new Error(`서버 응답 오류 (HTTP ${res.status})`);
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error('서버 응답을 읽을 수 없습니다. 웹앱 접근 권한이 "모든 사용자"인지 확인하세요.');
  }
  if (!data.ok) throw new Error(data.error === 'unauthorized' ? '토큰이 올바르지 않습니다.' : data.error || '서버 오류');
  return data;
}

/** 서버 값 조회 → { quick: Array|null, dashboard: Array|null } */
export async function pullRemote() {
  const data = await request(null);
  return {
    quick: Array.isArray(data.quick) ? data.quick : null,
    dashboard: Array.isArray(data.dashboard) ? data.dashboard : null
  };
}

async function pushNow() {
  if (!isSyncConfigured() || !getPayload) return;
  if (pushing) {
    pushAgain = true;
    return;
  }
  pushing = true;
  emit('syncing');
  try {
    const { quick, dashboard } = getPayload();
    await request({ action: 'save', quick, dashboard });
    setDirty(false);
    emit('ok');
  } catch (err) {
    emit('error', err.message || String(err));
  } finally {
    pushing = false;
    if (pushAgain) {
      pushAgain = false;
      pushNow();
    }
  }
}

/** 목록이 바뀌었을 때 호출 → 잠시 뒤 서버에 저장 */
export function markChanged() {
  setDirty(true);
  if (!isSyncConfigured()) {
    emit('off');
    return;
  }
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(pushNow, PUSH_DELAY_MS);
}

/**
 * 동기화 시작 / 재시작
 * @param {() => {quick:Array, dashboard:Array}} payloadFn 현재 로컬 목록
 * @param {(remote:{quick:Array|null,dashboard:Array|null}) => void} applyRemote 서버 값 적용
 * @returns {Promise<boolean>} 서버 값을 적용했으면 true
 */
export async function startSync(payloadFn, applyRemote) {
  getPayload = payloadFn;
  if (!isSyncConfigured()) {
    emit('off');
    return false;
  }
  emit('syncing');
  try {
    const remote = await pullRemote();
    const remoteHasData = remote.quick !== null || remote.dashboard !== null;
    if (remoteHasData && !isDirty()) {
      applyRemote(remote);
      emit('ok');
      return true;
    }
    await pushNow();
    return false;
  } catch (err) {
    emit('error', err.message || String(err));
    return false;
  }
}
