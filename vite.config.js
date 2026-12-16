import { defineConfig } from 'vite';

// 터널(cloudflared 등)로 외부 접속 시 Host 헤더 검사를 통과시키기 위한 설정
// 서버는 계속 localhost 바인딩 유지 (LAN 노출 없음)
export default defineConfig({
  server: {
    allowedHosts: true,
  },
});