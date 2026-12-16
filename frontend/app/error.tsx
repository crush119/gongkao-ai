"use client";

import { useEffect } from "react";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled route error:", error);
  }, [error]);

  return (
    <Card className="mx-auto mt-10 max-w-lg border-destructive/35">
      <CardHeader>
        <CardTitle className="font-serif text-destructive">页面出现异常</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm leading-relaxed text-muted-foreground">
        <p className="break-words">{error.message || "发生了未知错误。"}</p>
        <Button type="button" size="sm" onClick={reset}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          重试加载
        </Button>
      </CardContent>
    </Card>
  );
}
