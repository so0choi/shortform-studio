// 지침 동기화: 프로그램 폴더의 원본 지침을 스튜디오 폴더로 복사한다 (내용 해시 기준).
// 기록 파일(.sync.json)에 "마지막으로 복사한 원본 내용의 sha256"을 적어 둔다.
import fs from 'fs/promises';
import path from 'path';
import { createHash } from 'crypto';

export const SYNC_FILE = '.sync.json';
const sha = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');
const read = (p: string) => fs.readFile(p).catch(() => null);

export interface SyncResult { copied: string[]; kept: string[]; same: string[] }

// 규칙
//  - 대상 없음 → 복사하고 기록
//  - 원본 해시 = 기록 → 아무것도 안 함
//  - 원본이 바뀜: 대상 해시 = 기록(수강생이 안 고침) → 덮어쓰고 기록 / 아니면 수강생 파일 유지
//  - 기록이 아직 없음(기존 설치) → 원본으로 덮어쓰고 기록
// skip: 읽을 수 없는 원본(iCloud 가 비운 것) — 건너뛴다
export async function syncGuideFiles(sourceDir: string, targetDir: string, skip: (sourcePath: string) => boolean | Promise<boolean> = () => false): Promise<SyncResult> {
  const res: SyncResult = { copied: [], kept: [], same: [] };
  await fs.mkdir(targetDir, { recursive: true });
  const names = (await fs.readdir(sourceDir).catch(() => [] as string[])).filter((n) => n.endsWith('.md'));
  const recordPath = path.join(targetDir, SYNC_FILE);
  let record: Record<string, string> = {};
  try {
    const parsed = JSON.parse(await fs.readFile(recordPath, 'utf-8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) record = parsed;
  } catch {}
  let changed = false;
  for (const name of names) {
    const source = path.join(sourceDir, name);
    if (await skip(source)) continue;
    const src = await read(source);
    if (!src) continue;
    const srcHash = sha(src);
    const target = path.join(targetDir, name);
    const dst = await read(target);
    const recorded = record[name];
    const write = async () => {
      await fs.writeFile(target, src);
      record[name] = srcHash;
      changed = true;
      res.copied.push(name);
    };
    if (!dst) await write();
    else if (recorded === undefined) await write(); // 기존 설치: 원본으로 맞춘다
    else if (srcHash === recorded) res.same.push(name);
    else if (sha(dst) === recorded) await write(); // 강사가 바꿨고 수강생은 안 고침
    else res.kept.push(name); // 수강생이 고친 파일은 그대로 둔다
  }
  if (changed) await fs.writeFile(recordPath, JSON.stringify(record, null, 2)).catch(() => {});
  return res;
}
