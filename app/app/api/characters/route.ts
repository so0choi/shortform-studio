import fs from 'fs/promises';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { OUT_DIR, STUDIO_PATH } from '@/lib/paths';
import { runTool } from '@/lib/tools';

type Saved = { name: string; file: string; style?: string; desc?: string; savedAt: string };

async function loadSaved(): Promise<Saved[]> {
  try {
    return JSON.parse(await fs.readFile(path.join(STUDIO_PATH, '캐릭터', '캐릭터.json'), 'utf-8')) as Saved[];
  } catch {
    return [];
  }
}

// 캐릭터 보관함 창: 저장한 캐릭터와, 영상을 만들면서 생긴 인물 시트(아직 보관하지 않은 것)를 알려 준다
export async function GET() {
  const saved = await loadSaved();
  const names = await fs.readdir(OUT_DIR).catch(() => [] as string[]);
  const sheets: Array<{ name: string; file: string; madeAt: number }> = [];
  for (const name of names) {
    if (name.startsWith('.') || !/시트/.test(name) || !/\.(png|jpe?g|webp)$/i.test(name)) continue;
    const file = path.join(OUT_DIR, name);
    const stat = await fs.stat(file).catch(() => null);
    if (stat?.isFile()) sheets.push({ name, file, madeAt: stat.mtimeMs });
  }
  sheets.sort((a, b) => b.madeAt - a.madeAt);
  return NextResponse.json({ saved, sheets: sheets.slice(0, 40) });
}

// 저장({action:'save', file, name, desc}) · 지우기({action:'delete', name})
export async function POST(request: NextRequest) {
  const host = request.headers.get('host') || '';
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return NextResponse.json({ ok: false, message: '이 Mac 에서만 쓸 수 있어요' }, { status: 403 });
  const body = await request.json().catch(() => null);
  if (body?.action === 'save' && typeof body.file === 'string' && typeof body.name === 'string' && body.name.trim()) {
    return NextResponse.json(await runTool({ op: 'character_save', file: body.file, name: body.name.trim(), desc: typeof body.desc === 'string' ? body.desc : undefined }, () => {}));
  }
  if (body?.action === 'delete' && typeof body.name === 'string') {
    return NextResponse.json(await runTool({ op: 'character_delete', name: body.name }, () => {}));
  }
  return NextResponse.json({ ok: false, message: '무엇을 할지 알 수 없어요' }, { status: 400 });
}
