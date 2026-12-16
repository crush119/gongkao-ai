import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function NotFound() {
  return (
    <Card className="mx-auto mt-10 max-w-md">
      <CardHeader>
        <CardTitle className="font-serif">页面不存在</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm leading-relaxed text-muted-foreground">
        <p>你访问的地址不存在或已被移动。</p>
        <Link href="/">
          <Button size="sm">返回工作台</Button>
        </Link>
      </CardContent>
    </Card>
  );
}
