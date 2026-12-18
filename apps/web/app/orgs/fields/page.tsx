import dynamic from "next/dynamic";

// Plan 0005 W6: its own lazy route under Organizations; adds nothing to Today.
const FieldsView = dynamic(() =>
  import("../../../src/components/fields-view").then(
    (module) => module.FieldsView,
  ),
);
export default function Page() {
  return <FieldsView />;
}
