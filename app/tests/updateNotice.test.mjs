import test from 'node:test';
import assert from 'node:assert/strict';
import { autoUpdatedNotice } from '../lib/updateNotice.ts';

test('켤 때 자동으로 새 버전이 됐으면 "바뀌었어요" 를 알려 준다 (버튼을 기다리지 않게)', () => {
  const text = autoUpdatedNotice({ current: 'v7', latest: 'v7', notes: '자막 고침', lastResult: { version: 'v7', ok: true } }, '');
  assert.match(text, /새 버전\(v7\)으로 바뀌었어요/);
  assert.match(text, /버튼을 누르지 않아도/);
  assert.match(text, /바뀐 점: 자막 고침/);
});

test('한 번 보여 준 버전은 다시 띄우지 않는다', () => {
  assert.equal(autoUpdatedNotice({ current: 'v7', lastResult: { version: 'v7', ok: true } }, 'v7'), null);
});

test('업데이트가 실패했거나, 기록이 다른 버전이거나, 기록이 없으면 띄우지 않는다', () => {
  assert.equal(autoUpdatedNotice({ current: 'v6', lastResult: { version: 'v7', ok: false } }, ''), null, '실패 → 지금 버전 그대로');
  assert.equal(autoUpdatedNotice({ current: 'v7', lastResult: { version: 'v6', ok: true } }, ''), null);
  assert.equal(autoUpdatedNotice({ current: 'v7' }, ''), null, '처음 설치(업데이트 기록 없음)');
});

test('최신 안내를 아직 못 받았으면 바뀐 점 없이 알려 준다', () => {
  assert.equal(autoUpdatedNotice({ current: 'v7', lastResult: { version: 'v7', ok: true } }, 'v6'), '새 버전(v7)으로 바뀌었어요! 업데이트 버튼을 누르지 않아도 돼요.');
});
