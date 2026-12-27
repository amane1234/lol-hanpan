# 롤 한판

내전 방을 만들고 참가·대기를 신청하는 작은 웹 앱. 같은 코드를 Cloudflare Workers + Durable Object 또는 컨테이너 안의 Node 서버로 돌린다. 화면은 서버가 만든 HTML(자바스크립트·라이브러리·웹 글꼴·이미지 파일 없음). 다른 사람의 신청은 새로고침해야 보인다.

## 실행

```sh
npm install
npm run dev     # Cloudflare 방식, http://localhost:8787
npm start       # Node 서버, http://localhost:8080 (Node 24.2 이상, 데이터는 data/)
npm test
```

## Cloudflare 배포 (본인 계정 필요)

```sh
npx wrangler login
npm run deploy
```

배포 전에 요금제의 Workers·Durable Objects 한도를 확인한다.

## bunny.net 배포 (도쿄 컨테이너, 월 최소 1달러)

`main`에 올리면 GitHub Actions가 테스트하고 이미지를 `ghcr.io/<계정>/lol-hanpan`에 올린다.

1. [dash.bunny.net](https://dash.bunny.net)에서 가입하고 결제 수단을 등록한다.
2. Magic Containers → Add App
   - 이미지: `ghcr.io/<계정>/lol-hanpan:latest`
   - 엔드포인트: **CDN**, 컨테이너 포트 **8080**
   - Persistent volume: 1GB, 경로 **/data**
   - 지역: **Tokyo** 하나만
3. 앱의 Regions and Scaling에서 최소·최대 인스턴스를 **1**로 둔다. 2개가 되면 명단이 서로 갈라진다.
4. 엔드포인트의 pull zone → Caching
   - **Smart Cache** 켜기
   - **Disable Cookies** 끄기 (켜져 있으면 방장 권한이 유지되지 않는다)
   - Cache expiration time: **Respect origin Cache-Control**

새 버전으로 바꿀 때는 컨테이너 이미지 태그를 새 커밋의 SHA로 바꾼다. 볼륨이 있어 바꾸는 동안 잠깐 끊긴다.
볼륨은 자동 백업이 없고, 장비가 바뀌면 빈 상태가 될 수 있다.

## 구성

- `src/rules.js`: 신청 규칙과 입력 검사
- `src/app.js`: 양식 처리, 쿠키, 요청 제한 (양쪽 공용)
- `src/index.js`: Cloudflare 연결과 저장
- `src/server.js`: Node 서버와 파일 저장
- `src/render.js`: 화면 HTML 만들기
- `src/page.html`: CSS와 로고

## 규칙

- 취소·참가↔대기 옮기기: 신청한 기기 또는 방장. 방 수정·종료: 방장.
- 기기는 `k` 쿠키로 구분한다. 쿠키를 지우면 권한도 사라지고, 되찾는 방법은 없다.
- 참가 정원은 10~50명, 대기 인원은 0~50명(10명 단위, 기본 10명).
- 방은 최대 30개, 한 기기에서 3개. 시작 24시간 뒤 사라진다.
- 쓰기 요청은 IP당 1분에 30번. 같은 공유기를 쓰는 사람들은 함께 센다.
