import dynamic from "next/dynamic";

// Plan 0005 W2: its own lazy route under Organizations; adds nothing to Today.
const CollectionsView = dynamic(() =>
  import("../../../src/components/collections-view").then(
    (module) => module.CollectionsView,
  ),
);
export default function Page() {
  return <CollectionsView />;
}
