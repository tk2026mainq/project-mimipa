# 자연스러운 답변 릴레이

정적 앱의 기본 설정은 꺼짐입니다. 생성 문장을 사용하려는 운영자만 Google AI Studio에서 API 키를 발급받고 프로젝트의 할당량과 모델 접근 권한을 확인합니다. 키는 서버에서만 읽습니다. [Google AI Studio](https://aistudio.google.com/apikey)

## 로컬에서 실행

1. Node.js 22 이상에서 저장소 루트의 비공개 `.env`에 운영자가 `LLM_API_KEY`를 설정합니다. 같은 이름의 환경 변수로도 실행할 수 있습니다. `LLM_MODEL`을 비워 두면 `gemini-3.5-flash-lite`를 사용합니다.
2. 터미널에서 `ALLOWED_ORIGINS=http://127.0.0.1:8765 node relay/dev-server.mjs`를 실행합니다. 기본 주소는 `http://127.0.0.1:8787/api/answer`입니다. 포트는 예를 들어 `PORT=8788 node relay/dev-server.mjs`로 바꿀 수 있습니다.
3. 앱의 [js/config.js](../js/config.js)에서 `RELAY_URL`을 위의 전체 주소로 설정합니다. 다른 터미널에서 저장소 루트에 `python3 -m http.server 8765 --bind 127.0.0.1`을 실행하고 `http://127.0.0.1:8765/#/advice`를 엽니다. 유형 직접 선택 → 모집 일정 → 특기를 고르면 분류 모델 다운로드 없이 사용해 볼 수 있습니다.

로컬 릴레이가 기본으로 허용하는 출처는 `http://127.0.0.1:8765`, `http://localhost:8000`과 `http://127.0.0.1:8000`입니다. 다른 앱 주소는 서버의 `ALLOWED_ORIGINS`에 쉼표로 구분해 적습니다. 프로토콜·호스트·포트까지만 적습니다. 개발 서버는 루프백에서만 수신하며 질문이나 키를 기록하지 않습니다.

## Cloudflare Workers에 배포

Wrangler CLI와 Cloudflare 계정을 준비합니다. 아래 명령은 운영자가 배포할 때 실행합니다. 첫 줄부터 예시를 복사한 다음, `wrangler.toml`의 `name`을 본인 Worker 이름으로, `ALLOWED_ORIGINS`를 실제 정적 앱 출처로 바꿉니다. GitHub Pages 프로젝트라면 `https://계정명.github.io`처럼 저장소 경로를 뺍니다.

```sh
cd relay
cp wrangler.toml.example wrangler.toml
```

```sh
wrangler login
wrangler deploy
wrangler secret put LLM_API_KEY
```

마지막 명령의 비공개 입력창에 키를 넣습니다. 처음 배포하고 키를 등록할 때까지 릴레이는 503을 반환합니다. 키를 설정한 뒤 정적 앱의 `js/config.js`에 `https://<배포된-Worker-호스트>/api/answer`를 넣고 앱을 게시합니다. `RELAY_URL = ""`으로 되돌리면 생성 요청을 중지합니다. 공개 배포에는 앱 파일과 공개 JSON만 사용하고 `.env`가 들어 있는 작업 폴더 자체를 웹 서버로 공개하지 마세요. [Workers 비밀값](https://developers.cloudflare.com/workers/configuration/secrets/) · [Wrangler 설정](https://developers.cloudflare.com/workers/wrangler/configuration/)

테스트는 저장소 루트의 `npm test`로 실행합니다. 요금, 제한과 검증 규칙은 [생성형 답변 설계](../docs/07_생성형답변.md)에 있습니다.
