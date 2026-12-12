import { defineConfig } from 'vite';

// 서비스 워커·설정 화면·그래프 화면을 한 번에 묶는다. 콘텐츠 스크립트는 import를 못 써서 vite.content.config.ts에서 따로 묶는다
// `--mode spike`(npm run build:spike)일 때만 임시 쓰기 시험 페이지를 넣는다. 웹스토어용 `npm run build`에는 들어가지 않는다
export default defineConfig(({ mode }) => ({
  base: './',
  // 화면은 Preact 컴포넌트(.tsx)로 그린다(docs/20). Vite 내장 변환만 쓰고 플러그인은 두지 않는다
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: {
        background: 'src/extension/background/index.ts',
        options: 'options.html',
        graph: 'graph.html',
        ...(mode === 'spike' ? { 'spike-write': 'spike-write.html' } : {}),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
}));
