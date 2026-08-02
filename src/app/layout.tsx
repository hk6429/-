import type { Metadata, Viewport } from "next";
import { PwaRegister } from "@/components/pwa-register";
import "./globals.css";

// CSP nonce 需要每請求 SSR；預渲染的靜態 HTML 不帶 nonce，script 會被瀏覽器擋下
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "親師導航員",
  description: "協助導師釐清事實、準備溝通、記錄共識並追蹤結果。",
  applicationName: "親師導航員",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/icons/icon.svg",
    apple: "/icons/icon.svg",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#315c4f",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-Hant-TW">
      <body className="min-h-full flex flex-col">
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
