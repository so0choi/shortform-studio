// 오래 걸리는 작업(렌더·받아쓰기)을 백그라운드로 돌리고 진행 상황을 알려 주는 작업 목록.
// 브라우저는 /api/job 으로 주기적으로 물어본다. 새로고침해도 작업은 계속 돈다.
import type { Reply } from './paths';

export interface Job {
  id: string;
  status: 'running' | 'done';
  text: string; // 지금 하는 일
  percent: number | null; // 0~100, 모르면 null
  startedAt: number;
  reply?: Reply;
}

export type Progress = (text: string, percent?: number | null) => void;

// 개발 서버가 파일을 다시 불러와도 목록이 유지되게 전역에 둔다
const store = globalThis as unknown as { __shortsJobs?: Map<string, Job> };
const jobs = (store.__shortsJobs ??= new Map<string, Job>());

export function startJob(work: (progress: Progress) => Promise<Reply>): Job {
  const job: Job = {
    id: `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    status: 'running',
    text: '생각하고 있어요',
    percent: null,
    startedAt: Date.now(),
  };
  jobs.set(job.id, job);

  const progress: Progress = (text, percent = null) => {
    job.text = text;
    job.percent = percent === null ? null : Math.max(0, Math.min(100, Math.round(percent)));
  };

  work(progress)
    .catch((error): Reply => {
      console.error('작업 실패:', error);
      return {
        content: `앗, 작업하다가 문제가 생겼어요 😢\n\n\`\`\`\n${error instanceof Error ? error.message : String(error)}\n\`\`\`\n\n다시 한번 말씀해 주시겠어요?`,
        chips: ['폴더 확인해줘', '뭐 할 수 있어?'],
      };
    })
    .then((reply) => {
      job.reply = reply;
      job.status = 'done';
      // 끝난 작업은 1시간 뒤 정리
      setTimeout(() => jobs.delete(job.id), 60 * 60 * 1000).unref?.();
    });

  return job;
}

export const getJob = (id: string) => jobs.get(id);

// 아직 끝나지 않은 작업 수 ([업데이트] 버튼은 작업 중에는 막는다)
export const runningJobs = () => [...jobs.values()].filter((j) => j.status === 'running').length;
