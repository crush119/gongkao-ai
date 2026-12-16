"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpenText, ChartNoAxesCombined, LayoutGrid, PenLine, Settings2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "./theme-toggle";

const routes = [
  { href: "/", label: "工作台", icon: LayoutGrid },
  { href: "/mistakes", label: "错题本", icon: BookOpenText },
  { href: "/diagnosis", label: "模块诊断", icon: ChartNoAxesCombined },
  { href: "/upload", label: "录入诊断", icon: PenLine },
  { href: "/settings", label: "模型设置", icon: Settings2 },
];

function Brand() {
  return (
    <Link href="/" translate="no" className="flex w-fit items-center gap-2.5 rounded-sm text-xl font-bold sm:text-[23px]">
      <svg width="34" height="34" viewBox="0 0 36 36" className="size-8 sm:size-9" aria-hidden="true">
          <rect x="1" y="1" width="34" height="34" rx="5" fill="#a53826"/>
          <g fill="none" stroke="#fff9e8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3.8" y="3.8" width="28.4" height="28.4" rx="2.5" strokeWidth="1.3"/>
            <path strokeWidth="2" d="M8 10q6 0 10 3 4-3 10-3v14q-6 0-10 3-4-3-10-3zM18 13v14M12 15l2 1m-2 3 2 1m8-4 2-1m-2 5 2-1"/>
          </g>
      </svg>
      <span className="[font-family:Georgia,'Qingmo_Headings',var(--font-serif)]">考公 AI</span>
    </Link>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const current = usePathname();
  return (
    <>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        跳到正文内容
      </a>
      <header className="border-b-[3px] border-double">
        <div className="page-width flex h-[60px] items-center justify-between min-[960px]:grid min-[960px]:h-[74px] min-[960px]:grid-cols-[1fr_auto_1fr]">
          <Brand />
          <nav aria-label="主导航" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t bg-background pb-[env(safe-area-inset-bottom)] min-[960px]:static min-[960px]:flex min-[960px]:h-full min-[960px]:gap-9 min-[960px]:border-0 min-[960px]:pb-0">
            {routes.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                aria-current={href === current ? "page" : undefined}
                className={cn(
                  "flex min-h-[60px] flex-col items-center justify-center gap-1 text-xs transition-colors focus-visible:-outline-offset-2 min-[960px]:border-b-2 min-[960px]:text-[15px]",
                  href === current
                    ? "border-primary font-semibold text-primary"
                    : "border-transparent text-muted-foreground hover:text-primary",
                  href === "/settings" && "min-[960px]:hidden"
                )}
              >
                <Icon className="min-[960px]:hidden" aria-hidden="true" size={20} strokeWidth={href === current ? 2.2 : 1.75} />
                {label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center justify-end gap-1">
            <ThemeToggle />
            <Link href="/settings" aria-label="模型设置" title="模型设置" aria-current={current === "/settings" ? "page" : undefined}
              className="hidden size-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-primary aria-[current=page]:bg-accent aria-[current=page]:text-primary min-[960px]:flex">
              <Settings2 size={20} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="page-width min-w-0 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-5 focus:outline-none sm:pt-8 min-[960px]:pb-14 min-[960px]:pt-10">
        {children}
      </main>
    </>
  );
}
