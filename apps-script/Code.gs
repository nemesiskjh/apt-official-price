/**
 * 아파트 대시보드 서버 저장소 (Google Sheets + Apps Script 웹앱)
 *
 * 설치 방법은 README.md 의 "서버 저장(Google 시트)" 참고.
 * - 빠른 단지 선택 / 내 대시보드 목록을 이 스프레드시트의 'data' 시트에 저장합니다.
 * - 열: list(quick|dashboard) · order · label · json
 */

// 선택: 값을 넣으면 같은 토큰을 앱의 "서버 저장 설정"에 입력한 사용자만 읽고 쓸 수 있습니다.
var TOKEN = '';

var SHEET_NAME = 'data';

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(['list', 'order', 'label', 'json']);
    sh.setFrozenRows(1);
  }
  return sh;
}

function authorized_(token) {
  return !TOKEN || token === TOKEN;
}

function labelOf_(it) {
  var name = it.name || it.shortName || '';
  var extra = [it.dong ? it.dong + '동' : '', it.ho ? it.ho + '호' : '', it.area ? it.area + '㎡' : '']
    .filter(Boolean)
    .join(' ');
  return (it.kind ? '[' + it.kind + '] ' : '') + name + (extra ? ' ' + extra : '');
}

function read_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('initialized') !== '1') {
    return { ok: true, quick: null, dashboard: null, updatedAt: 0 };
  }
  var sh = sheet_();
  var last = sh.getLastRow();
  var out = { quick: [], dashboard: [] };
  if (last >= 2) {
    var rows = sh.getRange(2, 1, last - 1, 4).getValues();
    rows.sort(function (a, b) { return a[1] - b[1]; });
    rows.forEach(function (r) {
      if (out[r[0]]) {
        try {
          out[r[0]].push(JSON.parse(r[3]));
        } catch (err) {}
      }
    });
  }
  return { ok: true, quick: out.quick, dashboard: out.dashboard, updatedAt: Number(props.getProperty('updatedAt') || 0) };
}

function write_(quick, dashboard) {
  var sh = sheet_();
  var rows = [];
  [['quick', quick], ['dashboard', dashboard]].forEach(function (pair) {
    (pair[1] || []).forEach(function (it, i) {
      rows.push([pair[0], i, labelOf_(it), JSON.stringify(it)]);
    });
  });
  var last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, 4).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, 4).setValues(rows);
  var props = PropertiesService.getScriptProperties();
  props.setProperty('initialized', '1');
  props.setProperty('updatedAt', String(Date.now()));
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (!authorized_(p.token)) return json_({ ok: false, error: 'unauthorized' });
  try {
    return json_(read_());
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!authorized_(body.token)) return json_({ ok: false, error: 'unauthorized' });
    if (!Array.isArray(body.quick) || !Array.isArray(body.dashboard)) {
      return json_({ ok: false, error: 'invalid payload' });
    }
    lock.waitLock(10000);
    write_(body.quick, body.dashboard);
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (err) {}
  }
}
