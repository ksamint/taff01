import { writeFileSync } from "node:fs";
import { agentContracts } from "./agent-contracts";
import { restJsonSchema } from "./rest-contracts";

writeFileSync(
  new URL("../../../packages/schemas/generated/rest.json", import.meta.url),
  `${JSON.stringify(restJsonSchema(), null, 2)}\n`,
);

writeFileSync(
  new URL(
    "../../../packages/schemas/generated/agent-operations.json",
    import.meta.url,
  ),
  `${JSON.stringify(agentContracts(), null, 2)}\n`,
);
