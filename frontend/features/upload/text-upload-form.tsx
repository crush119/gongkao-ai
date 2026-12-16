import { useRef, useState } from "react";
import { FileInput } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const EXAMPLE = `甲、乙两队合修一条公路。甲队单独修需要 10 天，乙队单独修需要 15 天。两队合作需要多少天？
A. 6 天
B. 8 天
C. 9 天
D. 12 天
正确答案：A
你的答案：B`;

export function TextUploadForm({ onEdit }: { onEdit: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [empty, setEmpty] = useState(true);

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <label htmlFor="text-upload-raw" className="text-sm font-medium">
          错题全文
        </label>
        <Button
          variant="ghost"
          type="button"
          size="sm"
          disabled={!empty}
          className="min-h-11 px-2 text-primary sm:min-h-9"
          onClick={() => {
            const input = ref.current;
            if (!input) return;
            input.value = EXAMPLE;
            input.setCustomValidity("");
            setEmpty(false);
            onEdit();
            input.focus();
          }}
        >
          <FileInput aria-hidden="true" size={16} />
          填入示例
        </Button>
      </div>
      <Textarea
        ref={ref}
        required
        id="text-upload-raw"
        name="content"
        autoComplete="off"
        rows={10}
        onChange={(e) => {
          setEmpty(!e.target.value);
          e.target.setCustomValidity(e.target.value.trim() ? "" : "请填写题目内容");
          onEdit();
        }}
        placeholder={"在这里粘贴题干和选项…\n\nA. 选项一\nB. 选项二\nC. 选项三\nD. 选项四\n\n正确答案：A    你的答案：B\n解析：…"}
        className="h-[244px] min-h-48 px-4 py-3 text-base leading-6 sm:h-auto sm:min-h-72 sm:leading-7"
      />
    </div>
  );
}
