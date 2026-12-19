import dynamic from "next/dynamic";

// Plan 0005 T3: its own lazy route under Organizations; adds nothing to Today.
const CyclesView = dynamic(() =>
  import("../../../src/components/cycles-view").then(
    (module) => module.CyclesView,
  ),
);
export default function Page() {
  return <CyclesView />;
}
