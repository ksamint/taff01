import dynamic from "next/dynamic";

// Plan 0006 G5: its own lazy route; adds nothing to Today.
const DashboardsView = dynamic(() =>
  import("../../src/components/dashboards-view").then(
    (module) => module.DashboardsView,
  ),
);
export default function Page() {
  return <DashboardsView />;
}
