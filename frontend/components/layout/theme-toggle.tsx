"use client";

import { Moon, Sun } from "lucide-react";

export function ThemeToggle() {
  function toggle() {
    const dark = document.documentElement.classList.toggle("dark");
    try {
      localStorage.setItem("gk_theme", dark ? "dark" : "light");
    } catch {
      // 禁用存储时，只在当前页面生效。
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      className="flex min-h-11 min-w-11 items-center justify-center gap-3 rounded-md text-sm text-sidebar-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      <Moon className="dark:hidden" size={19} aria-hidden="true" />
      <Sun className="hidden dark:block" size={19} aria-hidden="true" />
      <span className="sr-only dark:hidden">切换到深色模式</span>
      <span className="sr-only hidden dark:inline">切换到浅色模式</span>
    </button>
  );
}
