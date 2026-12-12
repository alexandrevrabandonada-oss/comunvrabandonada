import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import sharp from "sharp";
import { readR1Stack } from "./stack-context.mjs";

const { status } = readR1Stack();
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, options);
const sql = new pg.Client({ connectionString: status.DB_URL });
const bucket = "comun-relata-private";
const object = "sealed/" + randomUUID() + ".webp";
const users = [];
const addresses = Array.from({ length: 2 }, () => randomUUID() + "@example.invalid");
const password = randomUUID();
const image = await sharp({ create: { width: 24, height: 16, channels: 3, background: "#757575" } })
  .withMetadata({ orientation: 6 }).jpeg().toBuffer();
const output = await sharp(image, { failOn: "error" }).rotate().webp().toBuffer();
const meta = await sharp(output).metadata();
assert.equal(meta.format, "webp");
assert.deepEqual([meta.width, meta.height], [16, 24]);
assert.equal(meta.exif, undefined);

async function counts() {
  return (await sql.query(
    "select (select count(*)::int from storage.objects where bucket_id = $1 and name = $2) as objects, (select count(*)::int from auth.users where email = any($3::text[])) as accounts",
    [bucket, object, addresses],
  )).rows[0];
}

await sql.connect();
try {
  const state = await sql.query("select public from storage.buckets where id = $1", [bucket]);
  assert.equal(state.rows[0]?.public, false);
  const before = await counts();
  assert.deepEqual(before, { objects: 0, accounts: 0 });
  try {
    const sessions = [];
    for (const email of addresses) {
      const provision = await service.auth.admin.createUser({ email, password, email_confirm: true });
      if (provision.error || !provision.data.user) throw new Error("R1_STORAGE_ACCOUNT_CREATE");
      users.push(provision.data.user.id);
      const session = createClient(status.API_URL, status.ANON_KEY, options);
      if ((await session.auth.signInWithPassword({ email, password })).error) throw new Error("R1_STORAGE_SIGN_IN");
      sessions.push(session);
    }
    const signed = await service.storage.from(bucket).createSignedUploadUrl(object, { upsert: false });
    if (signed.error || !signed.data?.token) throw new Error("R1_STORAGE_SIGNED_UPLOAD");
    const uploaded = await sessions[0].storage.from(bucket).uploadToSignedUrl(object, signed.data.token, output, { contentType: "image/webp", cacheControl: "0" });
    if (uploaded.error) throw new Error("R1_STORAGE_UPLOAD");
    for (const session of [...sessions, createClient(status.API_URL, status.ANON_KEY, options)]) {
      const denied = await session.storage.from(bucket).download(object);
      if (!denied.error || denied.data) throw new Error("R1_STORAGE_UNSIGNED_READ");
    }
    const found = await service.storage.from(bucket).download(object);
    if (found.error || !found.data) throw new Error("R1_STORAGE_READBACK");
    assert.ok(Buffer.from(await found.data.arrayBuffer()).equals(output));
    assert.deepEqual(await counts(), { objects: 1, accounts: 2 });
    console.log(JSON.stringify({ proof: "COMUN_R1_NODE_PRIVATE_STORAGE", signedUpload: true, unsignedReadsDenied: 3, nodeImage: "oriented-webp-without-exif" }));
  } finally {
    const removed = await service.storage.from(bucket).remove([object]);
    const deleted = await Promise.all(users.map(id => service.auth.admin.deleteUser(id)));
    if (removed.error || deleted.some(result => result.error)) throw new Error("R1_STORAGE_CLEANUP");
    assert.deepEqual(await counts(), before);
    console.log(JSON.stringify({ proof: "COMUN_R1_STORAGE_CLEANUP", accounts: 0, objects: 0 }));
  }
} finally {
  await sql.end();
}
