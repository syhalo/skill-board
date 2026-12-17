// 사이트 설정. 포크해서 쓰는 경우 보통 여기만 확인하면 됩니다.
window.SKILL_BOARD_CONFIG = {
  // 공용 카탈로그/주간 변경 데이터를 가져올 원본 저장소.
  // 포크해도 그대로 두면 syhalo 가 매주 갱신하는 데이터를 받아 씁니다 (크롤러를 직접 돌릴 필요 없음).
  upstream: "syhalo/skill-board",
  branch: "main",
  // true: 위 upstream 데이터를 사용 / false: 내 저장소의 data/ 를 사용 (직접 크롤러를 돌리는 경우)
  useUpstreamData: true,
  // 원작자 표시 (지우지 말아 주세요 🙏)
  credit: { name: "syhalo", url: "https://github.com/syhalo/skill-board" },
};
