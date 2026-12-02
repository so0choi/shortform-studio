import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeBody } from '../lib/bodyText.ts';

const utf8 = (s) => new TextEncoder().encode(s);

const SAMPLE = '{"op":"motion","cuts":[{"title":"스킬 *찾기* 🎁","lines":["프롬프트 한 줄 차이"]}]}';
// 윈도우 curl 이 한글을 CP949 로 바꿔 보낸 것과 같은 바이트 (macOS 의 iconv -f UTF-8 -t CP949 로 미리 만들어 둠 — 윈도우 시험에서도 돌게)
// 원문: {"title":"스킬 *찾기*","lines":["프롬프트 한 줄 차이","나쁜 예","좋은 예"]}
const CP949_TEXT = '{"title":"스킬 *찾기*","lines":["프롬프트 한 줄 차이","나쁜 예","좋은 예"]}';
const CP949_BYTES = Uint8Array.from(Buffer.from('7b227469746c65223a22bdbac5b3202ac3a3b1e22a222c226c696e6573223a5b22c7c1b7d2c7c1c6ae20c7d120c1d920c2f7c0cc222c22b3aabbdb20bfb9222c22c1c1c0ba20bfb9225d7d', 'hex'));
// 원문: {"t":"똠방각하"}  — '똠' 은 CP949 확장 글자(8C 63)
const RARE_BYTES = Uint8Array.from(Buffer.from('7b2274223a228c63b9e6b0a2c7cf227d', 'hex'));

test('UTF-8 로 온 요청(맥·정상)은 그대로 읽는다 — 이모지 포함', () => {
  const r = decodeBody(utf8(SAMPLE));
  assert.equal(r.encoding, 'utf-8');
  assert.equal(JSON.parse(r.text).cuts[0].title, '스킬 *찾기* 🎁');
});

test('CP949 로 온 요청(윈도우 curl -d)은 원래 한글로 되살린다', () => {
  // 고치기 전 모습: UTF-8 로 읽으면 스크린샷처럼 깨진다
  assert.match(new TextDecoder().decode(CP949_BYTES), /ų \*ã/);
  const r = decodeBody(CP949_BYTES);
  assert.equal(r.encoding, 'cp949');
  assert.deepEqual(JSON.parse(r.text), JSON.parse(CP949_TEXT));
});

test('한계: CP949 확장 글자(똠)는 못 살리지만 나머지 글자와 JSON 모양은 살아남는다', () => {
  const r = decodeBody(RARE_BYTES);
  assert.equal(r.encoding, 'cp949');
  const t = JSON.parse(r.text).t;
  assert.ok(t.endsWith('방각하'), t);
  assert.notEqual(t, '똠방각하'); // Node 가 확장 글자를 알게 되면 이 줄이 실패한다 → 그때 이 시험을 고친다
});

test('영어만 있는 요청은 UTF-8 로 본다', () => {
  assert.equal(decodeBody(utf8('{"op":"mute","file":"C:/a.mp4"}')).encoding, 'utf-8');
});

test('빈 요청도 오류 없이 빈 글자', () => {
  assert.deepEqual(decodeBody(new Uint8Array(0)), { text: '', encoding: 'utf-8' });
});

