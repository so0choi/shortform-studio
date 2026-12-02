import { NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { STUDIO_PATH } from '@/lib/paths';

// 지난 대화 보관함: "새 채팅"을 누를 때마다 그때까지의 대화를 파일 하나로 쌓아 둔다.
// 위치: ~/Movies/숏폼스튜디오/대화기록/<id>.json
const HISTORY_DIR = path.join(STUDIO_PATH, '대화기록');

interface SavedMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  files?: Array<{ name: string }>;
}
interface Saved {
  id: string;
  title: string;
  savedAt: string;
  messages: SavedMessage[];
}

const safeId = (id: string) => /^[0-9A-Za-z_-]{6,40}$/.test(id);

async function loadAll(): Promise<Saved[]> {
  const names = await fs.readdir(HISTORY_DIR).catch(() => [] as string[]);
  const out: Saved[] = [];
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    try {
      out.push(JSON.parse(await fs.readFile(path.join(HISTORY_DIR, name), 'utf-8')) as Saved);
    } catch {
      // 깨진 파일은 건너뛴다
    }
  }
  return out.sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
}

// 대화의 제목: 처음으로 사용자가 직접 한 말(버튼 글자 말고 내용이 있는 말)을 쓴다
function titleOf(messages: SavedMessage[]): string {
  const said = messages.filter((m) => m.role === 'user' && m.content.trim());
  const pick = said.find((m) => !/^(🎬|⚡)/.test(m.content) && m.content.length > 3) || said[0];
  const file = messages.find((m) => m.files?.length)?.files?.[0]?.name;
  return (pick?.content || file || '대화').replace(/\s+/g, ' ').slice(0, 40);
}

// 목록 · 하나 열기(?id=) · 검색(?q=)
export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();
  if (id) {
    if (!safeId(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 });
    try {
      return NextResponse.json(JSON.parse(await fs.readFile(path.join(HISTORY_DIR, `${id}.json`), 'utf-8')));
    } catch {
      return NextResponse.json({ error: 'not found' }, { status: 404 });
    }
  }
  const all = await loadAll();
  if (q) {
    const hits: Array<{ id: string; title: string; savedAt: string; role: string; snippet: string; timestamp: string }> = [];
    for (const chat of all) {
      for (const m of chat.messages) {
        const text = `${m.content} ${(m.files || []).map((f) => f.name).join(' ')}`;
        const at = text.toLowerCase().indexOf(q);
        if (at < 0) continue;
        hits.push({ id: chat.id, title: chat.title, savedAt: chat.savedAt, role: m.role, snippet: text.slice(Math.max(0, at - 30), at + 90).replace(/\s+/g, ' '), timestamp: m.timestamp });
        if (hits.length >= 60) break;
      }
      if (hits.length >= 60) break;
    }
    return NextResponse.json({ hits });
  }
  return NextResponse.json({
    chats: all.map((c) => ({ id: c.id, title: c.title, savedAt: c.savedAt, count: c.messages.length, videos: c.messages.reduce((n, m) => n + (m.files || []).filter((f) => /\.(mp4|mov)$/i.test(f.name)).length, 0) })),
    folder: HISTORY_DIR,
  });
}

// 지금 대화를 보관함에 넣는다 (같은 id 로 다시 보내면 덮어쓴다)
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: string; messages?: SavedMessage[] } | null;
  const messages = Array.isArray(body?.messages) ? body!.messages.slice(-400) : [];
  if (!messages.some((m) => m.role === 'user')) return NextResponse.json({ ok: false, reason: 'empty' });
  const id = body?.id && safeId(body.id) ? body.id : `${new Date().toLocaleString('sv-SE').replace(/[-: ]/g, '').slice(0, 14)}_${Math.random().toString(36).slice(2, 6)}`;
  await fs.mkdir(HISTORY_DIR, { recursive: true });
  const saved: Saved = { id, title: titleOf(messages), savedAt: new Date().toISOString(), messages };
  await fs.writeFile(path.join(HISTORY_DIR, `${id}.json`), JSON.stringify(saved), 'utf-8');
  return NextResponse.json({ ok: true, id, title: saved.title });
}

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!safeId(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 });
  await fs.rm(path.join(HISTORY_DIR, `${id}.json`), { force: true });
  return NextResponse.json({ ok: true });
}
