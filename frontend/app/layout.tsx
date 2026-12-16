import type { Metadata, Viewport } from "next";

import { AppShell } from "@/components/layout/app-shell";
import { QueryProvider } from "@/lib/query/provider";

import "./globals.css";

export const metadata: Metadata = {
  title: "考公 AI 智能提分系统",
  description: "公考错题诊断与智能提分 Agent",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAF8F0" },
    { media: "(prefers-color-scheme: dark)", color: "#18231F" },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <link rel="preload" href="/fonts/qingmo.woff" as="font" type="font/woff" crossOrigin="anonymous" />
        <script dangerouslySetInnerHTML={{ __html: `(() => {
          let dark = matchMedia("(prefers-color-scheme: dark)").matches;
          try {
            const saved = localStorage.getItem("gk_theme");
            if (saved) dark = saved === "dark";
          } catch {}
          document.documentElement.classList.toggle("dark", dark);
        })()` }} />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <QueryProvider>
          <AppShell>{children}</AppShell>
        </QueryProvider>
      </body>
    </html>
  );
}
