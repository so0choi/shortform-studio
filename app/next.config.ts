import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 이 폴더는 iCloud 동기화 대상(데스크탑)이라 빌드 결과물이 "클라우드 전용"으로
  // 비워지면 서버가 멈춘다. .nosync 로 끝나는 폴더는 iCloud 가 건드리지 않는다.
  distDir: ".next.nosync",
  // 화면 구석의 개발용 표시(N)를 끈다 (사용자에게는 필요 없고, 화면을 캡처할 때 가린다)
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
