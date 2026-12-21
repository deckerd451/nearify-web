import { beforeAll, describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";

const sql = fs.readFileSync(new URL("../supabase/migrations/20261221_profile_qr_codes.sql", import.meta.url), "utf8");
const ALEX_USER = "11111111-1111-4111-8111-111111111111";
const ALEX_PROFILE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOPROFILE_USER = "33333333-3333-4333-8333-333333333333";
let db;

const as = async (role, q, params, sub = "") => {
  await db.exec(`reset role; set request.jwt.claim.sub = '${sub}'; set role ${role}`);
  try { return await db.query(q, params); } finally { await db.exec("reset role"); }
};
const create = (sub = ALEX_USER) => as("authenticated", "select * from public.create_profile_qr_code()", [], sub).then((r) => r.rows[0]);
const resolve = (code, role = "anon") => as(role, "select public.resolve_profile_qr_code($1) as id", [code]).then((r) => r.rows[0].id);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    grant usage on schema public to anon, authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    create table public.event_attendees(id int);
    create table public.profiles(id uuid primary key, user_id uuid);
    insert into public.profiles values ('${ALEX_PROFILE}', '${ALEX_USER}');
  `);
  await db.exec(sql);
}, 30000);

describe("short-lived profile QR codes", () => {
  it("makes a random 32-character code that resolves to the member's profile", async () => {
    const { code, expires_at } = await create();
    expect(code).toMatch(/^[0-9a-f]{32}$/);
    expect(code).not.toContain(ALEX_PROFILE.replace(/-/g, ""));
    const minutes = (new Date(expires_at) - Date.now()) / 60000;
    expect(minutes).toBeGreaterThan(29);
    expect(minutes).toBeLessThanOrEqual(30.1);
    expect(await resolve(code, "anon")).toBe(ALEX_PROFILE);
    expect(await resolve(code, "authenticated")).toBe(ALEX_PROFILE);
  });

  it("stops resolving once a code has expired", async () => {
    const { code } = await create();
    await db.exec(`update public.profile_qr_codes set expires_at = now() - interval '1 second' where code = '${code}'`);
    expect(await resolve(code)).toBeNull();
  });

  it("returns nothing for unknown or malformed codes", async () => {
    expect(await resolve("0".repeat(32))).toBeNull();
    expect(await resolve(ALEX_PROFILE)).toBeNull();
    expect(await resolve("'; drop table profiles; --")).toBeNull();
    expect(await resolve(null)).toBeNull();
  });

  it("only lets a signed-in member with a profile make codes", async () => {
    await expect(as("anon", "select * from public.create_profile_qr_code()")).rejects.toThrow(/permission denied/);
    await expect(create("")).rejects.toThrow(/sign in required/);
    await expect(create(NOPROFILE_USER)).rejects.toThrow(/profile not found/);
  });

  it("keeps at most 5 live codes per member, dropping the oldest", async () => {
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await create()).code);
    const live = await db.query("select count(*)::int as n from public.profile_qr_codes where profile_id = $1", [ALEX_PROFILE]);
    expect(live.rows[0].n).toBe(5);
    expect(await resolve(codes[6])).toBe(ALEX_PROFILE);
    expect(await resolve(codes[0])).toBeNull();
  });

  it("gives nobody direct access to the table", async () => {
    await expect(as("anon", "select * from public.profile_qr_codes")).rejects.toThrow(/permission denied/);
    await expect(as("authenticated", "select * from public.profile_qr_codes", [], ALEX_USER)).rejects.toThrow(/permission denied/);
    await expect(as("authenticated", "insert into public.profile_qr_codes values ($1,$2,now(),now() + interval '1 day')", ["f".repeat(32), ALEX_PROFILE], ALEX_USER)).rejects.toThrow(/permission denied/);
  });
});
