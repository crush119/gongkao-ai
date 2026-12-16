import { useState } from "react";
import { Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { MODULES, type QuestionCreateRequest } from "@/lib/types";

const OPTION_KEYS = ["A", "B", "C", "D", "E", "F"];

export function readStructuredQuestion(form: FormData): QuestionCreateRequest {
  const read = (name: string) => String(form.get(name) ?? "").trim();
  const options: Record<string, string> = {};
  for (const key of OPTION_KEYS) {
    const text = read(`option-${key}`);
    if (text) options[key] = text;
  }
  return {
    content: read("content"),
    options: Object.keys(options).length ? options : null,
    correct_answer: read("correct_answer").toUpperCase() || null,
    user_answer: read("user_answer").toUpperCase() || null,
    time_spent: read("time_spent") ? Math.round(Number(read("time_spent"))) : null,
    module: read("module") || null,
    explanation: read("explanation") || null,
  };
}

export function StructuredUploadForm({ onEdit }: { onEdit: () => void }) {
  const [keys, setKeys] = useState(OPTION_KEYS.slice(0, 4));

  return (
    <div className="space-y-4 text-sm font-medium" onChange={onEdit}>
      <label className="block">
        题干
        <Textarea
          name="content"
          id="struct-content"
          required
          autoComplete="off"
          rows={4}
          className="mt-2 min-h-24 font-normal leading-7"
          onChange={(e) => e.target.setCustomValidity(e.target.value.trim() ? "" : "请填写题干")}
          placeholder="粘贴或输入完整题干…"
        />
      </label>
      <fieldset className="min-w-0">
        <legend className="sr-only">选项</legend>
        <div className="mb-2 flex min-h-10 items-center justify-between">
          <span>选项 <span className="font-normal text-muted-foreground">（选填）</span></span>
          {keys.length < OPTION_KEYS.length && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="min-h-11 px-2 text-primary sm:min-h-9"
              onClick={() => {
                const next = OPTION_KEYS.find((key) => !keys.includes(key));
                if (next) setKeys([...keys, next].sort());
              }}
            >
              <Plus size={16} aria-hidden="true" />添加选项
            </Button>
          )}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {keys.map((key) => (
            <div key={key} className="flex items-center gap-1">
              <label className="relative min-w-0 flex-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-semibold text-muted-foreground">{key}</span>
                <Input
                  name={`option-${key}`}
                  aria-label={`选项 ${key} 内容`}
                  autoComplete="off"
                  className="pl-9 font-normal"
                  placeholder="选项内容…"
                />
              </label>
              {keys.length > 4 && (
                <Button
                  type="button"
                  aria-label={`移除选项 ${key}`}
                  title={`移除选项 ${key}`}
                  variant="ghost"
                  size="icon"
                  className="shrink-0"
                  onClick={() => {
                    setKeys(keys.filter((k) => k !== key));
                    onEdit();
                  }}
                >
                  <X size={16} aria-hidden="true" />
                </Button>
              )}
            </div>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <label>
          正确答案
          <Input name="correct_answer" autoComplete="off" spellCheck={false} placeholder="如 A 或 AC…" className="mt-2 font-normal" />
        </label>
        <label>
          你的答案
          <Input name="user_answer" autoComplete="off" spellCheck={false} placeholder="如 B…" className="mt-2 font-normal" />
        </label>
        <label className="min-w-0">
          所属模块
          <Select name="module" autoComplete="off" className="mt-2 font-normal">
            <option value="">自动识别</option>
            {MODULES.map((m) => <option key={m}>{m}</option>)}
          </Select>
        </label>
        <label>
          用时（秒）
          <Input name="time_spent" autoComplete="off" type="number" inputMode="numeric" min={0} step="any" placeholder="如 45…" className="mt-2 font-normal" />
        </label>
      </div>
      <label className="block">
        官方解析 <span className="font-normal text-muted-foreground">（选填）</span>
        <Textarea name="explanation" autoComplete="off" rows={2} placeholder="粘贴参考解析…" className="mt-2 min-h-16 font-normal" />
      </label>
    </div>
  );
}
