import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { RichText } from "@/components/shared/rich-text";
import {
  parseRichText,
  validateImageUrl,
} from "@/lib/security/rich-text-parser";

describe("validateImageUrl", () => {
  it("allows valid Fenbi CDN domains and upgrades protocol-relative URLs", () => {
    expect(validateImageUrl("https://tiku.fenbi.com/a.png")).toBe(
      "https://tiku.fenbi.com/a.png"
    );
    expect(validateImageUrl("//static.fbstatic.cn/tex/1.svg")).toBe(
      "https://static.fbstatic.cn/tex/1.svg"
    );
    expect(validateImageUrl("https://img.fenbike.com/fig.png")).toBe(
      "https://img.fenbike.com/fig.png"
    );
    expect(validateImageUrl("https://cdn.fbcontent.cn/a.png")).toBe(
      "https://cdn.fbcontent.cn/a.png"
    );
  });

  it("blocks domain-suffix bypasses, userinfo spoofing, and dangerous schemes", () => {
    const malicious = [
      "https://fb.evil.com/x.png",
      "https://evil-fenbi.com/x.png",
      "https://fenbi.com.attacker.org/x.png",
      "https://fenbi.com@evil.com/x.png",
      "javascript:alert(1)",
      "data:image/svg+xml,<svg onload=alert(1)>",
      "file:///etc/passwd",
      "   ",
    ];

    for (const url of malicious) {
      expect(validateImageUrl(url), `should reject: ${url}`).toBeNull();
    }
  });
});

describe("parseRichText & RichText component", () => {
  it("preserves plain text, math inequalities, and decoded entities", () => {
    const segments = parseRichText("若 a &lt; b 且 x < 5，则 GDP&nbsp;&gt; 0");
    expect(segments).toEqual([
      { type: "text", value: "若 a < b 且 x < 5，则 GDP > 0" },
    ]);
  });

  it("extracts allowlisted Fenbi images and strips event handlers", () => {
    const { container } = render(
      <RichText html='公式：<img class="tex" src="https://static.fbstatic.cn/a.png" width="240" height="32" onerror="alert(1)" onload="alert(2)"> 完成' />
    );

    const imgs = container.querySelectorAll("img");
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toHaveAttribute("src", "https://static.fbstatic.cn/a.png");
    expect(imgs[0]).toHaveAttribute("width", "240");
    expect(imgs[0]).toHaveAttribute("height", "32");
    expect(imgs[0]).not.toHaveAttribute("onerror");
    expect(imgs[0]).not.toHaveAttribute("onload");
    expect(container.textContent).toContain("公式：");
    expect(container.textContent).toContain("完成");
  });

  it("prevents nested-tag regex resurrection XSS bypasses", () => {
    const payload = '<im<b>g src="https://fenbi.com/x.png" onerror="alert(1)">';
    const { container } = render(<RichText html={payload} />);

    expect(container.querySelectorAll("img")).toHaveLength(0);
    expect(container.querySelectorAll("script")).toHaveLength(0);
    expect(container.innerHTML).not.toContain("<img");
  });

  it("strips script/style blocks and disallowed tags completely", () => {
    const payload =
      '题干<script>alert("xss")</script><style>body{display:none}</style><svg onload="alert(1)"></svg><img src="https://fb.evil.com/x.png">结束';
    const { container } = render(<RichText html={payload} />);

    expect(container.querySelectorAll("script")).toHaveLength(0);
    expect(container.querySelectorAll("style")).toHaveLength(0);
    expect(container.querySelectorAll("svg")).toHaveLength(0);
    expect(container.querySelectorAll("img")).toHaveLength(0);
    expect(container.textContent).toBe("题干结束");
  });
});
