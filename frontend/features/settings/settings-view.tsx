import { PageHeader } from "@/components/shared/page-header";
import { MultiModelSection } from "./multi-model-section";
import { PrimaryModelCard } from "./primary-model-card";

export function SettingsView() {
  return (
    <div className="space-y-7">
      <PageHeader title="模型设置" />
      <div className="max-w-5xl divide-y">
        <PrimaryModelCard />
        <MultiModelSection />
      </div>
    </div>
  );
}
