import { beforeAll, describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";

const sql = fs.readFileSync(new URL("../supabase/migrations/20261221b_private_vaults.sql", import.meta.url), "utf8");
const ALEX = "11111111-1111-4111-8111-111111111111";
const SAM = "22222222-2222-4222-8222-222222222222";
const blob = (c = "A") => c.repeat(60);
const unlockers = JSON.stringify([{ kind: "recovery", id: "recovery", salt: "x", wrapped: "y" }]);
let db;

const as = async (role, q, params = [], sub = "") => {
  await db.exec(`reset role; set request.jwt.claim.sub = '${sub}'; set role ${role}`);
  try { return await db.query(q, params); } finally { await db.exec("reset role"); }
};
const put = (sub, expected, c = blob(), u = unlockers) =>
  as("authenticated", "select public.put_private_vault($1,$2,$3::jsonb) as v", [expected, c, u], sub).then((r) => Number(r.rows[0].v));
const get = (sub) => as("authenticated", "select * from public.get_private_vault()", [], sub).then((r) => r.rows[0] || null);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    grant usage on schema public to anon, authenticated;
    create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users values ('${ALEX}'), ('${SAM}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    create table public.event_attendees(id int);
  `);
  await db.exec(sql);
}, 30000);

describe("private vaults", () => {
  it("creates, reads and updates the caller's own vault", async () => {
    expect(await get(ALEX)).toBeNull();
    expect(await put(ALEX, 0, blob("A"))).toBe(1);
    expect(await get(ALEX)).toMatchObject({ ciphertext: blob("A") });
    expect(await put(ALEX, 1, blob("B"))).toBe(2);
    const row = await get(ALEX);
    expect(Number(row.version)).toBe(2);
    expect(row.ciphertext).toBe(blob("B"));
  });

  it("refuses a write from a device that is behind (compare-and-swap)", async () => {
    await expect(put(ALEX, 1, blob("C"))).rejects.toThrow(/vault changed/);
    await expect(put(ALEX, 0, blob("C"))).rejects.toThrow(/vault changed/);
    expect((await get(ALEX)).ciphertext).toBe(blob("B"));
  });

  it("keeps each person's vault to themselves", async () => {
    expect(await get(SAM)).toBeNull();
    expect(await put(SAM, 0, blob("S"))).toBe(1);
    expect((await get(ALEX)).ciphertext).toBe(blob("B"));
    expect((await get(SAM)).ciphertext).toBe(blob("S"));
  });

  it("requires sign-in and gives nobody direct table access", async () => {
    await expect(as("anon", "select * from public.get_private_vault()")).rejects.toThrow(/permission denied/);
    await expect(as("anon", "select public.put_private_vault(0,$1,$2::jsonb)", [blob(), unlockers])).rejects.toThrow(/permission denied/);
    await expect(as("authenticated", "select * from public.get_private_vault()", [], "")).rejects.toThrow(/sign in required/);
    await expect(as("authenticated", "select * from public.private_vaults", [], ALEX)).rejects.toThrow(/permission denied/);
    await expect(as("anon", "select * from public.private_vaults")).rejects.toThrow(/permission denied/);
  });

  it("rejects malformed or oversized vaults", async () => {
    await expect(put(SAM, 1, "not base64url!!".repeat(5))).rejects.toThrow(/invalid vault/);
    await expect(put(SAM, 1, "A".repeat(10))).rejects.toThrow(/invalid vault/);
    await expect(put(SAM, 1, "A".repeat(1400001))).rejects.toThrow(/invalid vault/);
    await expect(put(SAM, 1, blob(), "[]")).rejects.toThrow(/invalid vault/);
    await expect(put(SAM, 1, blob(), '{"kind":"x"}')).rejects.toThrow(/invalid vault/);
    await expect(put(SAM, -1, blob())).rejects.toThrow(/invalid vault/);
  });

  it("deletes the caller's vault, and only theirs", async () => {
    await as("authenticated", "select public.delete_private_vault()", [], SAM);
    expect(await get(SAM)).toBeNull();
    expect(await get(ALEX)).not.toBeNull();
    expect(await put(SAM, 0, blob("T"))).toBe(1);
  });
});
