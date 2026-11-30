// 생성형 답변 중계 서버 주소. 빈 문자열이면 기능이 꺼지고 정해진 답변만 보여 준다.
// 로컬(127.0.0.1·localhost)에서 열면 로컬 중계 서버(relay/dev-server.mjs)를 쓴다.
// 공개 배포 시 PUBLIC_RELAY_URL에 Cloudflare Worker 주소를 넣는다.
const PUBLIC_RELAY_URL = "";
const isLocal = typeof location !== "undefined" && ["127.0.0.1", "localhost"].includes(location.hostname);
export const RELAY_URL = isLocal ? "http://127.0.0.1:8787/api/answer" : PUBLIC_RELAY_URL;
