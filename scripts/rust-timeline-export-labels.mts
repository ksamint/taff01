import { writeFileSync } from "node:fs";
import en from "../apps/web/locales/en/common.json";
import zhCN from "../apps/web/locales/zh-CN/common.json";
import zhHK from "../apps/web/locales/zh-HK/common.json";

const labels = Object.fromEntries(
  Object.entries({ en, "zh-CN": zhCN, "zh-HK": zhHK }).map(
    ([locale, messages]) => [
      locale,
      {
        title: messages.viewExport.timelineHeading,
        exportedBy: messages.viewExport.exportedBy,
        confidential: messages.viewExport.confidential,
        generated: messages.viewExport.generated,
        eyebrow: messages.viewExport.eyebrow,
        today: messages.today,
        more: messages.summary.more,
      },
    ],
  ),
);
writeFileSync(
  new URL(
    "../packages/schemas/generated/timeline-export-labels.json",
    import.meta.url,
  ),
  `${JSON.stringify(labels, null, 2)}\n`,
);
