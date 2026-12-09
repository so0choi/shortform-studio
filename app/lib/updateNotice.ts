// 켤 때 자동으로 새 버전이 됐을 때 화면에 한 번 띄울 안내 (UpdateBanner 가 쓴다).
// 실행 파일(.command/.bat)과 맥 앱 모두 켤 때 새 버전으로 바꾸고 .update-state.json 의 last 에 성공을 적는다.
// 다른 파일을 불러오지 않아서 시험(tests/updateNotice.test.mjs)에서 바로 불러 쓸 수 있다.
export interface NoticeInfo {
  current: string;
  latest?: string;
  notes?: string;
  lastResult?: { version: string; ok: boolean };
}

// 보여 줄 문구. 이미 보여 줬거나(seenVersion) 자동 업데이트가 아니면 null.
export function autoUpdatedNotice(info: NoticeInfo, seenVersion: string): string | null {
  const last = info.lastResult;
  if (!last?.ok || last.version !== info.current || seenVersion === info.current) return null;
  const notes = info.latest === info.current && info.notes ? ` 바뀐 점: ${info.notes}` : '';
  return `새 버전(${info.current})으로 바뀌었어요! 업데이트 버튼을 누르지 않아도 돼요.${notes}`;
}
