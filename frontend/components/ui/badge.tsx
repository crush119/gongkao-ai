import * as React from "react";

import { cn } from "@/lib/utils";

const variants = {
  default: "border-transparent bg-primary text-primary-foreground",
  secondary: "border-border/60 bg-secondary text-secondary-foreground",
  outline: "border-border bg-card/60 text-foreground",
  destructive: "border-destructive/25 bg-destructive-soft text-destructive",
  success: "border-success/25 bg-success-soft text-success",
  warning: "border-warning/25 bg-warning-soft text-warning",
  info: "border-info/25 bg-info-soft text-info",
} as const;

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: keyof typeof variants;
}

function Badge({ className, variant = "default", ...props }: BadgeProps) {
  return (
    <div
      className={cn(
        "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium transition-colors duration-150",
        variants[variant],
        className
      )}
      {...props}
    />
  );
}

export { Badge };
