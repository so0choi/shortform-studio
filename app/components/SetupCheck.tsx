'use client';

import { useCallback, useEffect, useState } from 'react';

interface Item {
  key: string;
  label: string;
  ok: boolean;
  required: boolean;
  state: string;
  fix?: string[];
  action?: TaskKind;
}
type TaskKind = 'install-claude' | 'login-claude' | 'connect-higgsfield';
interface Task {
  kind: TaskKind;
  running: boolean;
  ok?: boolean;
  url?: string;
  message?: string;
}
interface Setup {
  ready: boolean;
  items: Item[];
  model: string;
  folder: string;
  platform: string;
  models: Array<{ key: string; label: string }>;
  task: Task | null;
}

// 버튼 글자와, 누른 뒤 기다리는 동안 보여 줄 안내
const ACTIONS: Record<TaskKind, { button: string; waiting: string; done: string }> = {
  'install-claude': {
    button: 'Claude 설치하기',
    waiting: 'Claude 를 설치하고 있어요. 2~5분쯤 걸려요. 이 창을 그대로 두세요…',
    done: 'Claude 를 설치했어요! 이어서 [Claude 로그인하기]를 눌러 주세요.',
  },
  'login-claude': {
    button: 'Claude 로그인하기',
    waiting: '브라우저에 Claude 로그인 창이 열렸어요. 내 Claude 계정으로 로그인하고 [승인]을 눌러 주세요. 끝나면 여기가 저절로 바뀌어요.',
    done: 'Claude 로그인이 끝났어요!',
  },
  'connect-higgsfield': {
    button: '힉스필드 연결하기',
    waiting: '힉스필드 로그인 창을 열고 있어요. 브라우저에서 힉스필드에 로그인하고 [승인]을 눌러 주세요. 작은 까만 창이 같이 뜨면 끝날 때까지 닫지 말고 두세요. 끝나면 여기가 저절로 바뀌어요.',
    done: '힉스필드 연결이 끝났어요!',
  },
};

// 명령어가 들어 있는 줄은 복사 버튼을 같이 보여 준다
function Step({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const at = text.indexOf('Enter: ');
  const command = at >= 0 ? text.slice(at + 7).trim() : '';
  return (
    <li className="leading-relaxed">
      {command ? text.slice(0, at + 6) : text}
      {command && (
        <div className="mt-1 flex items-center gap-2">
          <code className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-gray-900 text-gray-100 text-xs break-all">{command}</code>
          <button
            onClick={() => {
              navigator.clipboard?.writeText(command).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
            className="px-3 py-2 rounded-lg bg-gray-100 text-gray-700 text-xs hover:bg-gray-200 flex-shrink-0"
          >
            {copied ? '복사됨' : '복사'}
          </button>
        </div>
      )}
    </li>
  );
}

// 설정 창: 이 컴퓨터가 영상을 만들 준비가 됐는지 보여 주고, 안 된 것은 무엇을 하면 되는지 순서대로 알려 준다.
export default function SetupCheck() {
  const [data, setData] = useState<Setup | null>(null);
  const [checking, setChecking] = useState(false);
  const [fish, setFish] = useState('');
  const [notice, setNotice] = useState('');
  const [task, setTask] = useState<Task | null>(null);

  const load = useCallback(async (fresh: boolean) => {
    setChecking(true);
    const next = await fetch(`/api/setup${fresh ? '?fresh=1' : ''}`, { cache: 'no-store' })
      .then((r) => r.json())
      .catch(() => null);
    if (next?.items) {
      setData(next);
      if (next.task?.running) setTask(next.task);
    }
    setChecking(false);
  }, []);

  // 버튼으로 띄운 작업(설치·로그인)이 도는 동안 3초마다 살펴보고, 끝나면 전체를 다시 확인한다
  const running = Boolean(task?.running);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(async () => {
      const next = await fetch('/api/setup?task=1', { cache: 'no-store' })
        .then((r) => r.json())
        .catch(() => null);
      const t: Task | null = next?.task || null;
      setTask(t);
      if (!t?.running) {
        if (t?.ok) {
          setNotice(ACTIONS[t.kind].done);
          setTimeout(() => setNotice(''), 4000);
        }
        load(true);
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [running, load]);

  useEffect(() => {
    // 창을 열 때 한 번 확인한다
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(false);
  }, [load]);

  const say = (text: string) => {
    setNotice(text);
    setTimeout(() => setNotice(''), 2500);
  };
  const post = (body: Record<string, unknown>) =>
    fetch('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then((r) => r.json())
      .catch(() => null);

  const start = async (kind: TaskKind) => {
    const result = await post({ action: kind });
    if (result?.task) setTask(result.task);
    else say('Claude 를 먼저 설치해 주세요.');
  };

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <div className="max-w-2xl mx-auto px-5 py-6">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold">설정 · 연결 확인</h1>
          <button onClick={() => load(true)} disabled={checking} className="px-4 py-2 rounded-lg bg-gray-900 text-white text-sm font-semibold hover:bg-gray-700 disabled:opacity-50">
            {checking ? '확인하는 중…' : '다시 확인'}
          </button>
        </div>
        {!data ? (
          <p className="text-sm text-gray-500 mt-8">이 컴퓨터를 확인하는 중이에요. 10초쯤 걸릴 수 있어요…</p>
        ) : (
          <>
            <div className={`mt-4 rounded-2xl px-5 py-4 text-sm font-semibold ${data.ready ? 'bg-green-50 text-green-800 border border-green-200' : 'bg-amber-50 text-amber-900 border border-amber-200'}`}>
              {data.ready ? '✅ 준비가 다 됐어요. 이 창을 닫고 바로 영상을 만들 수 있어요.' : '⚠️ 아직 연결할 것이 남아 있어요. 아래 노란 버튼을 위에서부터 차례로 눌러 주세요. 명령어를 칠 필요는 없어요.'}
            </div>

            <div className="mt-4 space-y-3">
              {data.items.map((item) => (
                <div key={item.key} className="rounded-2xl bg-white border border-gray-200 px-5 py-4">
                  <div className="flex items-start gap-3">
                    <span className="text-lg leading-none mt-0.5">{item.ok ? '✅' : item.required ? '❌' : '➖'}</span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-sm">
                        {item.label}
                        <span className={`ml-2 text-[11px] font-normal ${item.required ? 'text-red-500' : 'text-gray-400'}`}>{item.required ? '꼭 필요' : '선택'}</span>
                      </p>
                      <p className="text-xs text-gray-600 mt-0.5">{item.state}</p>
                      {!item.ok && item.fix && (
                        <ol className="mt-3 list-decimal pl-5 space-y-2 text-sm text-gray-800">
                          {item.fix.map((line, i) => (
                            <Step key={i} text={line} />
                          ))}
                        </ol>
                      )}
                      {!item.ok && item.action && <ActionBox kind={item.action} task={task} onStart={start} />}
                      {item.action === 'connect-higgsfield' && (
                        <p className="text-[12px] text-gray-500 mt-2 leading-relaxed">Claude PC앱에서 이미 힉스필드를 연결해 두셨다면 [다시 확인]만 눌러 보세요. 저절로 찾아서 써요.</p>
                      )}
                      {item.key === 'voice' && (
                        <div className="mt-3">
                          <div className="flex gap-2">
                            <input
                              value={fish}
                              onChange={(e) => setFish(e.target.value)}
                              type="password"
                              placeholder="피시오디오 API 키 붙여 넣기"
                              className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-gray-100 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400"
                            />
                            <button
                              onClick={async () => {
                                await post({ action: 'key', kind: 'fish', value: fish });
                                setFish('');
                                say(fish.trim() ? '키를 저장했어요' : '키를 지웠어요');
                                load(false);
                              }}
                              className="px-3 py-2 rounded-lg bg-gray-900 text-white text-xs font-semibold hover:bg-gray-700 flex-shrink-0"
                            >
                              저장
                            </button>
                          </div>
                          <p className="text-[11px] text-gray-500 mt-1.5 leading-relaxed">
                            fish.audio 에 가입 → 오른쪽 위 내 계정 → API Keys 에서 키를 만들어 붙여 넣어요. 키는 이 컴퓨터에만 저장돼요. 비워서 저장하면 지워져요.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 rounded-2xl bg-white border border-gray-200 px-5 py-4">
              <p className="font-semibold text-sm">기획하고 진행하는 AI</p>
              <p className="text-xs text-gray-600 mt-0.5">내 Claude 요금제의 사용량을 써요. 한도에 자주 걸리면 소넷으로 두세요.</p>
              <div className="mt-3 space-y-2">
                {data.models.map((m) => (
                  <label key={m.key} className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="model"
                      checked={data.model === m.key}
                      onChange={async () => {
                        await post({ action: 'model', model: m.key });
                        say('바꿨어요. 다음 요청부터 적용돼요.');
                        load(false);
                      }}
                    />
                    {m.label}
                  </label>
                ))}
              </div>
            </div>

            <p className="text-xs text-gray-500 mt-4 leading-relaxed">
              만든 파일은 이 폴더에 모여요: <span className="font-mono">{data.folder}</span>
            </p>
          </>
        )}
      </div>
      {notice && <div className="fixed bottom-5 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-gray-900 text-white text-xs shadow-lg">{notice}</div>}
    </div>
  );
}

// 한 항목의 큰 버튼 + 누른 뒤 진행 안내
function ActionBox({ kind, task, onStart }: { kind: TaskKind; task: Task | null; onStart: (kind: TaskKind) => void }) {
  const info = ACTIONS[kind];
  const mine = task?.kind === kind ? task : null;
  if (mine?.running) {
    return (
      <div className="mt-3 rounded-xl bg-yellow-50 border border-yellow-200 px-4 py-3 text-sm text-gray-800 leading-relaxed">
        <p className="font-semibold">⏳ {info.waiting}</p>
        {mine.url && (
          <p className="mt-2 text-xs text-gray-600">
            브라우저가 열리지 않았으면{' '}
            <a href={mine.url} target="_blank" rel="noreferrer" className="underline font-semibold text-gray-900">
              여기를 눌러 주세요
            </a>
            .
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="mt-3">
      <button onClick={() => onStart(kind)} disabled={Boolean(task?.running)} className="px-5 py-3 rounded-xl bg-[#fee500] text-gray-900 text-base font-bold hover:brightness-95 disabled:opacity-50 shadow-sm">
        {info.button}
      </button>
      {mine && mine.ok === false && (
        <p className="mt-2 text-xs text-red-600 leading-relaxed">
          끝까지 마치지 못했어요. 버튼을 한 번 더 눌러 주세요. 계속 안 되면 이 화면을 캡처해서 문의해 주세요.
          {mine.message && <span className="block mt-1 font-mono text-[11px] text-gray-500 break-all">{mine.message.slice(-200)}</span>}
        </p>
      )}
    </div>
  );
}
