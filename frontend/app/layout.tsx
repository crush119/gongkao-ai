import type { Metadata } from "next";
import Link from "next/link";

import "./globals.css";

export const metadata: Metadata = {
  title: "考公 AI 智能提分系统",
  description: "公考错题诊断与智能提分 Agent",
};

const NAV = [
  { href: "/", label: "工作台" },
  { href: "/mistakes", label: "错题本" },
  { href: "/diagnosis", label: "模块诊断" },
  { href: "/upload", label: "录入/诊断" },
  { href: "/settings", label: "设置" },
];

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <div className="flex min-h-screen">
          <aside className="hidden w-56 shrink-0 border-r bg-card px-4 py-6 md:block">
            <div className="mb-8 px-2">
              <div className="text-lg font-semibold">考公 AI</div>
              <div className="text-xs text-muted-foreground">智能提分系统</div>
            </div>
            <nav className="space-y-1">
              {NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="block rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </aside>

          <div className="flex-1">
            <header className="flex items-center gap-4 border-b bg-card px-6 py-3 md:hidden">
              <span className="font-semibold">考公 AI</span>
              <nav className="flex gap-3 text-sm text-muted-foreground">
                {NAV.map((item) => (
                  <Link key={item.href} href={item.href}>
                    {item.label}
                  </Link>
                ))}
              </nav>
            </header>
            <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
          </div>
        </div>
      </body>
    </html>
  );
}
