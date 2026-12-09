// 프로그램 화면의 [업데이트] 버튼.
// 새 버전이 있는지는 실행기가 켤 때 쓰는 것과 같은 latest.json 으로 확인한다.
// 버튼을 누르면 ROOT/.update-requested 를 만들고 서버가 스스로 꺼진다. 그러면 실행기(실행하기 파일)가
// 그 파일을 보고 업데이터(scripts/update.mjs)를 돌린 뒤 새 버전으로 다시 켠다. 수강생은 창을 만질 필요가 없다.
import fs from 'fs';
import path from 'path';
import { runningJobs } from './jobs';
import { currentTask } from './connect';

const APP = process.cwd(); // 실행기가 app 폴더 안에서 서버를 켠다
const ROOT = path.dirname(APP);
const FLAG = path.join(ROOT, '.update-requested');
const STATE = path.join(ROOT, '.update-state.json');
const CHECK_EVERY_MS = 15 * 60 * 1000;
const RECENT_MS = 24 * 60 * 60 * 1000;

export interface UpdateInfo {
  current: string;
  latest?: string;
  notes?: string;
  available: boolean; // 새 버전이 있고 받을 수 있음
  canRestart: boolean; // 새 실행기로 켜져 있어서 버튼으로 바로 업데이트할 수 있음
  blocked?: string; // 자동으로 받을 수 없는 큰 변경일 때 안내 문구
  failed?: string; // 이 버전은 지난번에 실패해서 다시 시도하지 않음 (원인)
  lastResult?: { version: string; ok: boolean; reason: string; retry: boolean; at: string };
  skipped?: 'dev' | 'off' | 'offline';
  desktop?: boolean; // 맥 앱(desktop/)으로 켰음 — 까만 창이 없으니 안내 문구가 다르다
}

interface Latest { version?: unknown; notes?: unknown; minUpdater?: unknown; message?: unknown }
interface State { failed?: Record<string, { reason?: string }>; last?: { version: string; ok: boolean; reason: string; retry: boolean; at: string; ts: number } }

const store = globalThis as unknown as { __shortsLatest?: { at: number; data: Latest | null } };

const readTrim = (p: string) => { try { return fs.readFileSync(p, 'utf8').trim(); } catch { return ''; } };
const exists = (p: string) => fs.existsSync(p);
const label = (v: string) => (/^\d+$/.test(v) ? `v${v}` : v);

function readState(): State {
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')) as State; } catch { return {}; }
}

// 이 폴더의 업데이터가 몇 번째 판인지 (latest.json 의 minUpdater 와 비교)
function updaterVersion(): number {
  const m = readTrim(path.join(APP, 'scripts', 'update.mjs')).match(/const UPDATER_VERSION = (\d+)/);
  return m ? Number(m[1]) : 0;
}

function latestUrl(): string {
  if (process.env.SHORTS_UPDATE_URL) return process.env.SHORTS_UPDATE_URL;
  try {
    const repo = JSON.parse(fs.readFileSync(path.join(APP, 'release.json'), 'utf8')).repo;
    return repo ? `https://github.com/${repo}/releases/latest/download/latest.json` : '';
  } catch { return ''; }
}

async function fetchLatest(force: boolean): Promise<Latest | null> {
  const cached = store.__shortsLatest;
  if (!force && cached && Date.now() - cached.at < CHECK_EVERY_MS) return cached.data;
  const url = latestUrl();
  let data: Latest | null = null;
  if (url) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'follow', cache: 'no-store' });
      if (res.ok) data = (await res.json()) as Latest;
    } catch {}
  }
  store.__shortsLatest = { at: Date.now(), data };
  return data;
}

export async function updateInfo(force = false): Promise<UpdateInfo> {
  const current = readTrim(path.join(APP, 'VERSION'));
  const canRestart = process.env.SHORTS_LAUNCHER === '2';
  const state = readState();
  const last = state.last && Date.now() - (state.last.ts || 0) < RECENT_MS ? { version: state.last.version, ok: state.last.ok, reason: state.last.reason, retry: state.last.retry, at: state.last.at } : undefined;
  const base: UpdateInfo = { current: label(current), available: false, canRestart, desktop: process.env.SHORTS_DESKTOP === '1', lastResult: last ? { ...last, version: label(last.version) } : undefined };

  // 업데이터가 건너뛰는 경우와 똑같이 맞춘다
  if (exists(path.join(ROOT, '.git')) || exists(path.join(APP, '.git'))) return { ...base, skipped: 'dev' };
  if (exists(path.join(ROOT, '.no-update')) || process.env.SHORTS_NO_UPDATE === '1') return { ...base, skipped: 'off' };

  const latest = await fetchLatest(force);
  const version = String(latest?.version ?? '');
  if (!latest || !/^[0-9A-Za-z._-]{1,40}$/.test(version)) return { ...base, skipped: 'offline' };
  const info: UpdateInfo = { ...base, latest: label(version), notes: typeof latest.notes === 'string' ? latest.notes.split('\n')[0] : undefined };
  if (version === current) return info;
  if (state.failed?.[version]) return { ...info, failed: state.failed[version].reason || '알 수 없는 이유' };
  if (latest.minUpdater !== undefined && Number(latest.minUpdater) > updaterVersion()) {
    return { ...info, blocked: typeof latest.message === 'string' ? latest.message : '이번 새 버전은 자동으로 받을 수 없어요. 새 압축 파일을 다시 받아 설치해 주세요.' };
  }
  return { ...info, available: true };
}

// [업데이트] 버튼: 확인한 뒤 표시 파일을 만들고 잠시 뒤 서버를 끈다. 실행기가 업데이트하고 다시 켠다.
export async function requestUpdate(): Promise<{ ok: boolean; message?: string }> {
  const info = await updateInfo(true);
  if (!info.available) return { ok: false, message: info.failed || info.blocked || '받을 새 버전이 없어요.' };
  if (!info.canRestart) return { ok: false, message: '프로그램을 껐다가 다시 켜면 새 버전을 받아요.' };
  if (runningJobs() > 0) return { ok: false, message: '지금 만들고 있는 작업이 있어요. 끝난 뒤에 다시 눌러 주세요.' };
  if (currentTask()?.running) return { ok: false, message: '설정 화면에서 진행 중인 연결이 끝난 뒤에 다시 눌러 주세요.' };
  try { fs.writeFileSync(FLAG, new Date().toISOString()); } catch (e) {
    return { ok: false, message: `업데이트를 시작하지 못했어요. (${e instanceof Error ? e.message : String(e)})` };
  }
  console.log('[업데이트] 버튼을 눌러서 프로그램을 잠깐 끄고 새 버전으로 바꿔요.');
  setTimeout(() => process.exit(0), 500); // 응답이 브라우저에 닿을 시간을 준다
  return { ok: true };
}
