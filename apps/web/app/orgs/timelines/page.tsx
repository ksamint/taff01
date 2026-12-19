import dynamic from "next/dynamic";

// Plan 0005 T2: its own lazy route under Organizations; adds nothing to Today.
const TimelinesView = dynamic(() =>
  import("../../../src/components/timelines-view").then(
    (module) => module.TimelinesView,
  ),
);
export default function Page() {
  return <TimelinesView />;
}
