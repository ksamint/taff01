import dynamic from "next/dynamic";

// Plan 0005 W1: its own lazy route under Organizations; adds nothing to Today.
const TeamsView = dynamic(() =>
  import("../../../src/components/teams-view").then(
    (module) => module.TeamsView,
  ),
);
export default function Page() {
  return <TeamsView />;
}
