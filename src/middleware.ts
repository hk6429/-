import { NextRequest, NextResponse } from "next/server";

// CSP 由 middleware 以每請求 nonce 發出（取代 'unsafe-inline'）；
// 其餘安全標頭仍在 next.config.ts 統一設定。
// 注意：維持 middleware.ts（Edge runtime）。Next 16 的 proxy.ts 固定走
// Node runtime，@opennextjs/cloudflare 不支援，cf 建置會失敗。
export function middleware(request: NextRequest) {
  const nonceBytes = new Uint8Array(16);
  crypto.getRandomValues(nonceBytes);
  const nonce = btoa(String.fromCharCode(...nonceBytes));

  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "connect-src 'self'",
    "font-src 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "img-src 'self' data:",
    "object-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self'",
  ].join("; ");

  // 設在 request header 上，Next 會自動把 nonce 掛到它注入的 <script> 標籤
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    // 只處理會回 HTML 的路徑；靜態資產與 API 不需要 nonce
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
