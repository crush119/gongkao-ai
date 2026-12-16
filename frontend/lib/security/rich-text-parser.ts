// 纯函数安全富文本解析器：单遍扫描文本，提取白名单图床 <img>，
// 其余 HTML 标签剥离为纯文本，彻底规避正则二次拼接导致的 XSS 绕过。

export type RichTextSegment =
  | { type: "text"; value: string }
  | { type: "image"; src: string; width?: number; height?: number };

const DEFAULT_ALLOWED_HOSTS = [
  "fenbi.com",
  "fbstatic.cn",
  "fenbike.com",
  "fbcontent.cn",
  "fbcdn.cn",
  "fenbi.cn",
];

function getAllowedHosts(extraHosts?: string[]): string[] {
  const envRaw =
    typeof process !== "undefined"
      ? process.env.NEXT_PUBLIC_ALLOWED_IMAGE_HOSTS || ""
      : "";
  const envHosts = envRaw
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const custom = (extraHosts ?? [])
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return [...DEFAULT_ALLOWED_HOSTS, ...envHosts, ...custom];
}

function matchesAllowedDomain(hostname: string, allowedHosts: string[]): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, "");
  return allowedHosts.some(
    (domain) => normalized === domain || normalized.endsWith(`.${domain}`)
  );
}

/**
 * 校验并规整图片 URL。
 * 仅允许 http/https 协议、无内嵌凭据且 hostname 严格匹配白名单后缀的链接。
 */
export function validateImageUrl(
  raw: string,
  extraHosts?: string[]
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const candidate = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  const allowedHosts = getAllowedHosts(extraHosts);
  if (!matchesAllowedDomain(parsed.hostname, allowedHosts)) {
    return null;
  }

  return parsed.href;
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  mdash: "—",
  hellip: "…",
};

function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
    (match, entity: string) => {
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        const code = Number.parseInt(entity.slice(2), 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      if (entity.startsWith("#")) {
        const code = Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
    }
  );
}

/**
 * 从单个 <img ...> 标签体内安全提取 src 属性值（忽略其他所有属性）。
 */
function extractImgSrc(tagBody: string): string | null {
  // 匹配独立的 src 属性，兼容双引号、单引号与无引号值
  const match = tagBody.match(
    /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i
  );
  if (!match) return null;
  const raw = match[1] ?? match[2] ?? match[3] ?? "";
  return decodeHtmlEntities(raw);
}

function extractImgDimension(tagBody: string, name: "width" | "height"): number | undefined {
  const match = tagBody.match(
    new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"(\\d+)"|'(\\d+)'|(\\d+))(?=\\s|/|$)`, "i")
  );
  const value = Number(match?.[1] ?? match?.[2] ?? match?.[3]);
  return Number.isInteger(value) && value > 0 && value <= 4096
    ? value
    : undefined;
}

function appendText(segments: RichTextSegment[], chunk: string): void {
  if (!chunk) return;
  const decoded = decodeHtmlEntities(chunk);
  const last = segments[segments.length - 1];
  if (last && last.type === "text") {
    last.value += decoded;
  } else {
    segments.push({ type: "text", value: decoded });
  }
}

/**
 * 将包含粉笔公式/图形标签的字符串单遍解析为安全的文本与图片片段序列。
 */
export function parseRichText(
  input?: string | null,
  extraHosts?: string[]
): RichTextSegment[] {
  if (!input) return [];
  const source = String(input);
  const segments: RichTextSegment[] = [];

  let i = 0;
  let textStart = 0;

  while (i < source.length) {
    if (source[i] !== "<") {
      i++;
      continue;
    }

    const closeIdx = source.indexOf(">", i + 1);
    if (closeIdx === -1) {
      // 孤立的 '<'（如数学不等式 "x < 5"），按普通文本保留
      i++;
      continue;
    }

    const inner = source.slice(i + 1, closeIdx);
    const trimmedInner = inner.trim();

    // 若 '<' 后不是合法标签起始字符（如 "a < b > c"），保留为普通文本
    if (!/^\/?[a-zA-Z!]/.test(trimmedInner)) {
      i++;
      continue;
    }

    // 先落盘之前累计的纯文本
    if (i > textStart) {
      appendText(segments, source.slice(textStart, i));
    }

    // 整块跳过 <script> / <style> 标签及其内容
    const blockMatch = trimmedInner.match(/^(script|style)(?:\s|$)/i);
    if (blockMatch) {
      const tagName = blockMatch[1].toLowerCase();
      const endRe = new RegExp(`</${tagName}\\s*>`, "i");
      const rest = source.slice(closeIdx + 1);
      const endMatch = endRe.exec(rest);
      if (endMatch) {
        i = closeIdx + 1 + endMatch.index + endMatch[0].length;
      } else {
        i = source.length;
      }
      textStart = i;
      continue;
    }

    // 处理 <img>：仅当标签名严格是 img 且不含嵌套 '<' 时提取 src
    if (/^img(?:\s|\/|$)/i.test(trimmedInner) && !inner.includes("<")) {
      const attrs = trimmedInner.slice(3);
      const rawSrc = extractImgSrc(attrs);
      if (rawSrc) {
        const validSrc = validateImageUrl(rawSrc, extraHosts);
        if (validSrc) {
          const width = extractImgDimension(attrs, "width");
          const height = extractImgDimension(attrs, "height");
          segments.push({
            type: "image",
            src: validSrc,
            ...(width && height ? { width, height } : {}),
          });
        }
      }
    } else if (/^(?:br\b|\/p\b|\/div\b|\/li\b)/i.test(trimmedInner)) {
      appendText(segments, "\n");
    }

    i = closeIdx + 1;
    textStart = i;
  }

  if (textStart < source.length) {
    appendText(segments, source.slice(textStart));
  }

  return segments;
}
