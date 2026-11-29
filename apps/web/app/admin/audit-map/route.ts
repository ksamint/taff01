import { cookies } from "next/headers";
import map from "../../../src/lib/audit-map.generated.json";
import { readServerMe } from "../../../src/lib/server-me";

// The audit panel's map (spec architecture-tooling.md TT-9.12). Only a system
// administrator receives it; everyone else gets the same 404 as /admin.
export const dynamic = "force-dynamic";
export async function GET() {
  const me = await readServerMe(
    (await cookies()).toString(),
    process.env.API_INTERNAL_URL,
  );
  if (!me?.user.systemAdmin) return new Response(null, { status: 404 });
  return Response.json(map, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
