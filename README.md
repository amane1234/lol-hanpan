# 롤 한판

내전 방을 만들고 참가·대기를 신청하는 작은 웹 앱. Cloudflare Workers + Durable Object, 화면은 서버가 만든 HTML(자바스크립트·라이브러리·웹 글꼴·이미지 파일 없음). 다른 사람의 신청은 새로고침해야 보인다.

## 실행

```sh
npm install
npm run dev     # http://localhost:8787
npm test
```

## 배포 (본인 Cloudflare 계정 필요)

```sh
npx wrangler login
npm run deploy
```

배포 전에 요금제의 Workers·Durable Objects 한도를 확인한다.

## 구성

- `src/rules.js`: 신청 규칙과 입력 검사
- `src/index.js`: 저장, 양식 처리
- `src/render.js`: 화면 HTML 만들기
- `src/page.html`: CSS와 로고

## 규칙

- 취소·참가로 옮기기: 신청한 기기 또는 방장. 방 수정·종료: 방장.
- 기기는 `k` 쿠키로 구분한다. 쿠키를 지우면 권한도 사라지고, 되찾는 방법은 없다.
- 참가 정원은 10~50명, 대기 인원은 0~50명(10명 단위, 기본 10명).
- 방은 최대 30개, 한 기기에서 3개. 시작 24시간 뒤 사라진다.
- 쓰기 요청은 IP당 1분에 30번. 같은 공유기를 쓰는 사람들은 함께 센다.
