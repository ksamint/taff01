import dynamic from "next/dynamic";

// Plan 0005 T6: its own lazy route under Organizations; adds nothing to Today.
const CapacityView = dynamic(() =>
  import("../../../src/components/capacity-view").then(
    (module) => module.CapacityView,
  ),
);
export default function Page() {
  return <CapacityView />;
}
