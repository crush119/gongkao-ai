"use client";

import { useMemo } from "react";

import { parseRichText } from "@/lib/security/rich-text-parser";

export interface RichTextProps {
  html?: string | null;
  className?: string;
}

/**
 * 安全渲染含粉笔公式/图推图片的文本。
 * 全程输出标准 React 节点，完全不使用 dangerouslySetInnerHTML。
 */
export function RichText({ html, className }: RichTextProps) {
  const segments = useMemo(() => parseRichText(html), [html]);

  if (segments.length === 0) return null;

  return (
    <span className={className}>
      {segments.map((seg, index) =>
        seg.type === "image" ? (
          <img
            key={`${seg.src}-${index}`}
            src={seg.src}
            width={seg.width}
            height={seg.height}
            alt="题目公式或配图"
            loading="lazy"
            referrerPolicy="no-referrer"
            className="mx-0.5 inline-block max-h-24 max-w-full rounded-sm align-middle dark:bg-white/90 dark:px-1 dark:py-0.5"
          />
        ) : (
          <span key={index}>{seg.value}</span>
        )
      )}
    </span>
  );
}
