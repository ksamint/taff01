import dynamic from "next/dynamic";

const AgentOperationsView = dynamic(() =>
  import("../../../src/components/agent-operations-view").then(
    (module) => module.AgentOperationsView,
  ),
);

export default function Page() {
  return <AgentOperationsView />;
}
