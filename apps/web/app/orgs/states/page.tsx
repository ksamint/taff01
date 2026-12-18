import dynamic from "next/dynamic";

// Plan 0005 E2: its own lazy route under Organizations; adds nothing to Today.
const StatesView = dynamic(() =>
  import("../../../src/components/states-view").then(
    (module) => module.StatesView,
  ),
);
export default function Page() {
  return <StatesView />;
}
