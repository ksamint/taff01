import dynamic from "next/dynamic";

// Plan 0005 W3: its own lazy route under Organizations; adds nothing to Today.
const GoalsView = dynamic(() =>
  import("../../../src/components/goals-view").then(
    (module) => module.GoalsView,
  ),
);
export default function Page() {
  return <GoalsView />;
}
