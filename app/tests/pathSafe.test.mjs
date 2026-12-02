import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { insideStudio, resolveAttachPath, parseAgentJson } from '../lib/pathSafe.ts';

const W = path.win32;
const P = path.posix;
const WIN_STUDIO = 'C:\\Users\\sy\\Videos\\숏폼스튜디오';
const MAC_STUDIO = '/Users/sy/Movies/숏폼스튜디오';
const winOk = (p) => insideStudio(resolveAttachPath(p, 'C:\\Users\\sy', W), WIN_STUDIO, W);
const macOk = (p) => insideStudio(resolveAttachPath(p, '/Users/sy', P), MAC_STUDIO, P);

test('윈도우: 슬래시 경로 C:/... 를 받아들인다', () => {
  assert.equal(winOk('C:/Users/sy/Videos/숏폼스튜디오/완성본/a.mp4'), true);
});
test('윈도우: 역슬래시 경로 C:\\... 를 받아들인다', () => {
  assert.equal(winOk('C:\\Users\\sy\\Videos\\숏폼스튜디오\\완성본\\a.mp4'), true);
});
test('윈도우: 소문자 드라이브 c:/ 도 받아들인다', () => {
  assert.equal(winOk('c:/users/sy/videos/숏폼스튜디오/완성본/a.mp4'), true);
});
test('윈도우: 옆 폴더(숏폼스튜디오2)·.. 탈출·바깥 경로·다른 드라이브·폴더 자신은 거부', () => {
  assert.equal(winOk('C:/Users/sy/Videos/숏폼스튜디오2/a.mp4'), false);
  assert.equal(winOk('C:/Users/sy/Videos/숏폼스튜디오/../secret.txt'), false);
  assert.equal(winOk('C:/Users/sy/Videos/숏폼스튜디오/완성본/../../x.txt'), false);
  assert.equal(winOk('C:/Windows/System32/a.dll'), false);
  assert.equal(winOk('D:/Users/sy/Videos/숏폼스튜디오/a.mp4'), false);
  assert.equal(winOk('C:/Users/sy/Videos/숏폼스튜디오'), false);
  assert.equal(winOk('C:/Users/sy/Videos/숏폼스튜디오/'), false);
});
test('윈도우: ~ 는 홈 폴더로 풀린다', () => {
  assert.equal(winOk('~/Videos/숏폼스튜디오/완성본/a.mp4'), true);
  assert.equal(winOk('~/Documents/a.txt'), false);
});
test('맥: 안쪽 파일 허용, 옆 폴더·..·바깥·자기 자신 거부', () => {
  assert.equal(macOk('/Users/sy/Movies/숏폼스튜디오/완성본/a.mp4'), true);
  assert.equal(macOk('~/Movies/숏폼스튜디오/완성본/a.mp4'), true);
  assert.equal(macOk('/Users/sy/Movies/숏폼스튜디오2/a.mp4'), false);
  assert.equal(macOk('/Users/sy/Movies/숏폼스튜디오/../x'), false);
  assert.equal(macOk('/etc/passwd'), false);
  assert.equal(macOk('/Users/sy/Movies/숏폼스튜디오'), false);
});
test('맥: ..로 시작하는 이름의 파일은 안쪽이면 허용한다', () => {
  assert.equal(macOk('/Users/sy/Movies/숏폼스튜디오/..메모.txt'), true);
});

test('JSON: 정상 JSON 은 그대로 읽는다', () => {
  assert.deepEqual(parseAgentJson('{"stage":2,"files":["C:/a/b.mp4"]}'), { stage: 2, files: ['C:/a/b.mp4'] });
});
test('JSON: 끝 쉼표는 지우고 읽는다', () => {
  assert.deepEqual(parseAgentJson('{"chips":["가","나",],}'), { chips: ['가', '나'] });
});
test('JSON: 역슬래시 한 겹 윈도우 경로도 대비책으로 읽는다', () => {
  const raw = '{"files":["C:\\Users\\sy\\Videos\\숏폼스튜디오\\완성본\\a.mp4"],}';
  assert.throws(() => JSON.parse(raw)); // 그냥은 못 읽는다
  const got = parseAgentJson(raw);
  assert.deepEqual(got.files, ['C:\\Users\\sy\\Videos\\숏폼스튜디오\\완성본\\a.mp4']);
  assert.equal(winOk(got.files[0]), true);
});
test('JSON: 이미 두 겹으로 쓴 역슬래시는 망가뜨리지 않는다', () => {
  const raw = '{"files":["C:\\\\Users\\\\sy\\\\a.mp4"]}';
  assert.deepEqual(parseAgentJson(raw).files, ['C:\\Users\\sy\\a.mp4']);
});
test('JSON: 읽을 수 없으면 빈 객체', () => {
  assert.deepEqual(parseAgentJson('이건 JSON 이 아님'), {});
});
