import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** 合并 Tailwind 类名，处理条件类与冲突覆盖。 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
