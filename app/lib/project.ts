// 단계별 제작 프로젝트의 기억.
// 채팅 한 마디마다 두뇌를 새로 부르기 때문에, 지금 몇 단계인지·무엇을 골랐는지·어떤 파일을 만들었는지를
// 파일 하나에 적어 두고 매번 두뇌에게 보여 준다.
import fs from 'fs/promises';
import path from 'path';
import { STUDIO_PATH } from './paths';

export const PROJECT_FILE = path.join(STUDIO_PATH, '프로젝트.json');

export type Project = Record<string, unknown> & { stage?: number };

export async function loadProject(): Promise<Project | null> {
  try {
    const data = JSON.parse(await fs.readFile(PROJECT_FILE, 'utf-8'));
    return data && typeof data === 'object' && Object.keys(data).length > 0 ? (data as Project) : null;
  } catch {
    return null;
  }
}

// patch 를 덮어쓴다. null 을 주면 프로젝트를 끝낸다(비운다).
export async function updateProject(patch: Record<string, unknown> | null): Promise<Project | null> {
  await fs.mkdir(STUDIO_PATH, { recursive: true });
  if (patch === null) {
    await fs.rm(PROJECT_FILE, { force: true });
    return null;
  }
  const next = { ...((await loadProject()) || {}), ...patch, updatedAt: new Date().toISOString() };
  await fs.writeFile(PROJECT_FILE, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}
