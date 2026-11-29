import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Redis } from "../../apps/api/node_modules/ioredis";
import { type createCore, userPrincipal } from "../../packages/core/src/index";
import type { connectDatabase } from "../../packages/db/src/index";

const sha256 = (input: string | Buffer) =>
  createHash("sha256").update(input).digest("hex");
const minute = () => Math.floor(Date.now() / 60_000);
const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");
const headers = [
  "access-control-allow-credentials",
  "access-control-allow-origin",
  "cache-control",
  "content-disposition",
  "content-type",
  "retry-after",
  "vary",
  "x-content-type-options",
  "x-taff-content-hash",
] as const;

export function validatePng(bytes: Buffer, hash: string) {
  assert(bytes.length >= 33 && bytes.length <= 400 * 1024);
  assert(bytes.subarray(0, 8).equals(pngSignature));
  assert.equal(bytes.readUInt32BE(8), 13);
  assert.equal(bytes.toString("ascii", 12, 16), "IHDR");
  assert.equal(bytes.readUInt32BE(16), 1600);
  const height = bytes.readUInt32BE(20);
  assert(height > 0 && height <= 4000);
  assert.equal(bytes[25], 3, "expected an indexed palette PNG");
  let end = false;
  let data = false;
  let embeddedHash = false;
  for (let at = 8; at + 12 <= bytes.length; ) {
    const size = bytes.readUInt32BE(at);
    const type = bytes.toString("ascii", at + 4, at + 8);
    const next = at + 12 + size;
    assert(next <= bytes.length);
    if (type === "tEXt") {
      embeddedHash ||=
        bytes.toString("ascii", at + 8, next - 4) ===
        `taff:content-hash\0${hash}`;
    }
    if (type === "IDAT") data = true;
    if (type === "IEND") {
      end = size === 0 && next === bytes.length;
      break;
    }
    at = next;
  }
  assert(end && data && embeddedHash, "incomplete or mismatched PNG");
  return { height, digest: sha256(bytes) };
}

type Person = { id: string; cookie: string };
type Fixture = {
  connection: ReturnType<typeof connectDatabase>;
  core: ReturnType<typeof createCore>;
  redis: Redis;
  nodeOrigin: string;
  rustOrigin: string;
  profiles: readonly (readonly ["en" | "zh-CN" | "zh-HK", string])[];
  people: Record<"admin" | "member" | "guest" | "foreign", Person>;
  ids: {
    workspace: string;
    project: string;
    foreignWorkspace: string;
    foreignProject: string;
    missingProject: string;
    worker: string;
  };
  onStage: (stage: string) => void;
};

export async function compareTimelineImages({
  connection: { client: sql },
  core,
  redis,
  nodeOrigin,
  rustOrigin,
  profiles,
  people,
  ids,
  onStage,
}: Fixture) {
  const {
    workspace,
    project,
    foreignWorkspace,
    foreignProject,
    missingProject,
    worker,
  } = ids;
  const origins = [nodeOrigin, rustOrigin] as const;
  const path = (query: Record<string, string>, workspaceId = workspace) =>
    `/api/workspaces/${workspaceId}/view-image?${new URLSearchParams({
      view: "timeline",
      ...query,
    })}`;
  const cookies = (person: Person) => ({ Cookie: person.cookie });
  const auditRows = () => sql`
    select id, workspace_id, actor_id, action, resource_id, trace_id, details
    from activity where action = 'view.export'
  `;
  let seen = new Set((await auditRows()).map(({ id }) => id));
  let wireComparisons = 0;
  let byteComparisons = 0;
  let auditedExports = 0;

  async function request(
    origin: string,
    url: string,
    credentials?: HeadersInit,
  ) {
    const requestHeaders = new Headers(credentials);
    requestHeaders.set("Origin", nodeOrigin);
    const response = await fetch(origin + url, {
      headers: requestHeaders,
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    const wire = Object.fromEntries(
      headers.map((name) => [name, response.headers.get(name)]),
    );
    const rows = await auditRows();
    const audit = rows
      .filter(({ id }) => !seen.has(id))
      .map(({ id: _, ...row }) => row);
    seen = new Set(rows.map(({ id }) => id));
    return { response, wire, audit };
  }

  async function success(
    origin: string,
    url: string,
    person: Person,
    locale: string,
  ) {
    const { response, wire, audit } = await request(
      origin,
      url,
      cookies(person),
    );
    assert.equal(response.status, 200);
    assert.equal(wire["cache-control"], "private, no-store");
    assert.equal(wire["content-type"], "image/png");
    assert.equal(wire["x-content-type-options"], "nosniff");
    assert.equal(wire["retry-after"], null);
    const hash = wire["x-taff-content-hash"];
    assert(hash && /^[a-f0-9]{64}$/.test(hash));
    const filename = wire["content-disposition"];
    assert(
      filename &&
        /^attachment; filename="taff-timeline-\d{4}-\d{2}-\d{2}-[a-f0-9]{8}\.png"$/.test(
          filename,
        ),
    );
    assert(filename.endsWith(`-${hash.slice(0, 8)}.png"`));
    const png = validatePng(Buffer.from(await response.arrayBuffer()), hash);
    assert.deepEqual(audit, [
      {
        workspace_id: workspace,
        actor_id: person.id,
        action: "view.export",
        resource_id: project,
        trace_id: null,
        details: {
          scope: "timeline",
          locale,
          contentHash: hash,
          projectCount: 1,
          finance: false,
          channel: "web",
        },
      },
    ]);
    auditedExports++;
    return { hash, png, wire, audit };
  }

  async function refusal(
    scenario: string,
    origin: string,
    url: string,
    status: number,
    credentials?: HeadersInit,
  ) {
    onStage(
      `checking ${scenario} ${origin === nodeOrigin ? "Node" : "Rust"} image refusal`,
    );
    const { response, wire, audit } = await request(origin, url, credentials);
    assert.equal(response.status, status);
    assert.deepEqual(audit, []);
    assert.equal(wire["x-taff-content-hash"], null);
    assert.equal(wire["content-disposition"], null);
    if (status !== 401)
      assert.equal(wire["cache-control"], "private, no-store");
    if (status === 429) assert.equal(wire["retry-after"], "60");
    return { body: await response.json(), wire };
  }

  for (const [locale, tz] of profiles) {
    await core.updateProfile(people.admin.id, { locale, tz });
    const url = path({
      locale,
      projectId: project,
      ...(locale === "zh-HK" ? { criticalPath: "hide" } : {}),
    });
    const before = minute();
    onStage(`checking ${locale} Node image response`);
    const baseline = await success(nodeOrigin, url, people.admin, locale);
    onStage(`checking ${locale} Rust image response`);
    const candidate = await success(rustOrigin, url, people.admin, locale);
    onStage(`comparing ${locale} image response and audit`);
    assert.deepEqual(candidate.wire, baseline.wire);
    assert.deepEqual(candidate.audit, baseline.audit);
    assert.equal(candidate.png.height, baseline.png.height);
    if (before === minute()) {
      onStage(`comparing ${locale} PNG bytes`);
      assert.equal(candidate.png.digest, baseline.png.digest);
      byteComparisons++;
    }
    wireComparisons++;
  }

  const url = path({ locale: "en", projectId: project });
  const { token } = await core.createAgentToken(
    userPrincipal(people.admin.id),
    {
      workspaceId: workspace,
      memberId: worker,
      name: "timeline image replay agent",
      scopes: ["tasks:read", "summaries:read"],
    },
  );
  assert(
    await core.authenticateAgentToken(token),
    "fixture bearer was not valid",
  );
  const foreign = cookies(people.foreign);
  const admin = cookies(people.admin);
  const cases: Array<[string, string, number, HeadersInit?]> = [
    ["anonymous", url, 401],
    ["agent bearer", url, 401, { Authorization: `Bearer ${token}` }],
    ["guest", url, 403, cookies(people.guest)],
    ["foreign member", url, 403, foreign],
    [
      "foreign workspace",
      path({ locale: "en", projectId: foreignProject }, foreignWorkspace),
      403,
      admin,
    ],
    [
      "foreign project",
      path({ locale: "en", projectId: foreignProject }),
      404,
      admin,
    ],
    [
      "missing project",
      path({ locale: "en", projectId: missingProject }),
      404,
      cookies(people.member),
    ],
    [
      "malformed workspace",
      path({ locale: "en", projectId: project }, "bad-id"),
      400,
      admin,
    ],
    [
      "malformed project",
      path({ locale: "en", projectId: "bad-id" }),
      400,
      admin,
    ],
    ["missing project argument", path({ locale: "en" }), 400, admin],
    ["invalid locale", path({ locale: "fr", projectId: project }), 400, admin],
    ["missing locale", path({ projectId: project }), 400, admin],
    [
      "invalid highlight",
      path({ locale: "en", projectId: project, criticalPath: "yes" }),
      400,
      admin,
    ],
    [
      "unknown argument",
      path({ locale: "en", projectId: project, extra: "1" }),
      400,
      admin,
    ],
  ];
  for (const [label, target, status, credentials] of cases) {
    const expected = await refusal(
      label,
      nodeOrigin,
      target,
      status,
      credentials,
    );
    const actual = await refusal(
      label,
      rustOrigin,
      target,
      status,
      credentials,
    );
    onStage(`comparing ${label} image refusal`);
    assert.deepEqual(actual, expected);
    wireComparisons++;
  }

  await core.auth.api.signOut({ headers: new Headers(foreign) });
  const revoked = await refusal(
    "revoked session",
    nodeOrigin,
    url,
    401,
    foreign,
  );
  assert.deepEqual(
    await refusal("revoked session", rustOrigin, url, 401, foreign),
    revoked,
  );
  wireComparisons++;

  onStage("checking the shared image quota");
  const remaining = 60_000 - (Date.now() % 60_000);
  if (remaining < 10_000) await sleep(remaining + 100);
  const window = minute();
  const bucket = `mcp:rl:view-export:${sha256(people.member.id)}`;
  const key = `${bucket}:${window}`;
  const previous = `${bucket}:${window - 1}`;
  await redis.del(key);
  await redis.set(previous, "10", "EX", 90);
  await success(nodeOrigin, url, people.member, "en");
  assert.equal(await redis.get(key), "1");
  assert((await redis.ttl(key)) >= 80);
  assert.equal(await redis.get(previous), "10");
  await redis.set(key, "9", "EX", 70);
  await success(rustOrigin, url, people.member, "en");
  assert.equal(await redis.get(key), "10");
  const ttl = await redis.ttl(key);
  assert(ttl > 0 && ttl <= 70, "Rust changed the active window expiry");
  const quota = [];
  for (const origin of origins) {
    quota.push(
      await refusal("shared quota", origin, url, 429, cookies(people.member)),
    );
  }
  assert.deepEqual(quota[0], quota[1]);
  assert.equal(await redis.get(key), "12");
  assert.equal(minute(), window, "quota check crossed a real minute boundary");
  wireComparisons++;
  await redis.del(key, previous);

  onStage("checking the baseline for phase images");
  const beforePhases = await success(rustOrigin, url, people.member, "en");
  await sql.begin(async (tx) => {
    await tx`select set_config('taff.actor_id', ${people.member.id}, true)`;
    await tx`insert into project_phases
      (workspace_id, project_id, name, position, start_date, end_date)
      values (${workspace}, ${project}, 'Second saved phase', 1, '2099-01-01', '2099-01-01'),
             (${workspace}, ${project}, 'First saved phase', 0, '2099-01-02', '2099-01-03')`;
  });
  onStage("checking phase image dimensions and content hash");
  const unchangedNode = await success(nodeOrigin, url, people.member, "en");
  assert.equal(unchangedNode.hash, beforePhases.hash);
  const withPhases = await success(rustOrigin, url, people.member, "en");
  assert.notEqual(withPhases.hash, beforePhases.hash);
  assert(withPhases.png.height > beforePhases.png.height);
  assert.notEqual(withPhases.png.digest, beforePhases.png.digest);
  await sql.begin(async (tx) => {
    await tx`select set_config('taff.actor_id', ${people.member.id}, true)`;
    await tx`update project_phases set position = position + 2 where project_id = ${project}`;
    await tx`update project_phases set position = 3 - position where project_id = ${project}`;
  });
  onStage("checking the effect of saved phase order");
  const reordered = await success(rustOrigin, url, people.member, "en");
  assert.notEqual(reordered.hash, withPhases.hash);
  assert.equal(reordered.png.height, withPhases.png.height);
  assert.notEqual(reordered.png.digest, withPhases.png.digest);
  return {
    wireComparisons,
    byteComparisons,
    auditedExports,
    quota: { limit: 10, counter: 12, retryAfter: 60 },
    phases: {
      count: 2,
      beforeHeight: beforePhases.png.height,
      renderedHeight: withPhases.png.height,
      savedOrderAffectsHash: true,
    },
  };
}
