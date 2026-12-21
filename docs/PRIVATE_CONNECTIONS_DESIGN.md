# One list of people, Standard and Private — Design

**Status:** Proposal for review · 2026-12-21
**Scope:** nearify-web, nearify-ios, Supabase project `unndeygygkgodmmdnlup`
**Builds on:** short-lived profile QR codes (#491, #492, nearify-ios #849), Your People handshakes (`assets/js/handshake/`)

---

## 1. The problem

Nearify has two separate ways of knowing someone, and they never meet:

| | **Account connections** | **Your People handshakes** |
|---|---|---|
| Where it lives | Supabase `connections` (15 accepted today) | One browser's IndexedDB |
| Who can read it | Nearify's server | Only that browser |
| Needs an account | Yes | No |
| Works on iOS | Yes (native) | Only through the in-app browser |
| Follows you to another device | Yes | No (manual passphrase backup file) |
| Powers event context, "We talked", reconnection | Yes | No |

So a person met through a handshake never shows up in the app, and someone who signs in on a new phone loses everyone they met privately.

**Goal:** one "Your people" list on every device. Each person in it is either:

- **Standard** — an account connection. The server knows you two are connected, and you get every smart feature.
- **Private** — end-to-end. The server stores only sealed data it cannot read and never learns that you two know each other.

You choose per person, and a Private connection can become Standard later if you both agree.

## 2. Principles

1. **The server never learns a Private connection.** Not the person, their key, their card, or the fact that a connection exists. It may learn *that* you keep a private vault and roughly how big it is.
2. **Nothing permanent in person.** Every QR or link shown face to face expires (30-minute invites and profile codes, already shipped).
3. **Both people say yes**, to connect and to upgrade Private → Standard.
4. **No account required** to connect privately. An account adds sync across devices; it never adds visibility.
5. **Reuse what works.** The handshake protocol, its crypto and the mailbox stay as they are; the account `connections` table stays the Standard store.

## 3. Design overview

```
            ┌──────────────── your devices ────────────────┐
            │  web (browser)          iPhone (native)       │
            │      │  decrypts               │  decrypts     │
            │      ▼                         ▼               │
            │   Private people  ◄─ same vault ─►  Private    │
            │   + Standard people (from server)              │
            │   = one "Your people" list                     │
            └──────────┬───────────────────────┬────────────┘
                       │ sealed vault blob      │ account connections
                       ▼                        ▼
             private_vaults (ciphertext)   connections (readable)
             handshake_mailbox (sealed, anonymous)
```

Three new pieces:

1. **Private vault** — the handshake identity and Private people, encrypted on the device, stored in the account as one opaque blob so it syncs.
2. **One list** — clients merge Standard (server) and Private (decrypted vault) into a single view.
3. **Upgrade** — a sealed two-step agreement that turns a Private connection into a Standard one through the existing `connections` request/approve rules.

## 4. The Private vault

### 4.1 What is inside

The same state the handshake page keeps today (`assets/js/handshake/protocol.js`, `emptyState()`), serialized:

- `me`: identity private key (P-256, as JWK), public key, card, reach
- `people`: keyed by public key — card, status, reach, via, notes, `updatedAt`
- `notes`, `asks`, live `invites`
- `tombstones`: public keys removed, with `removedAt` (so a removal on one device isn't undone by another)

### 4.2 Encryption

- A random 256-bit **vault key** encrypts the content with AES-256-GCM (fresh 12-byte IV per write).
- The vault key is never stored in the clear. It is **wrapped** (AES-GCM) by one or more **unlockers**:

| Unlocker | How the wrapping key is made | Where it works |
|---|---|---|
| **Passkey** (primary) | WebAuthn **PRF** extension output → HKDF-SHA256 | Safari/iOS 18+, Chrome, Edge; syncs with iCloud Keychain / Google Password Manager |
| **Recovery code** (fallback, always created) | 24 random characters shown once → PBKDF2-SHA256, 600k iterations | Everywhere, including iOS 17 |

The passkey exists only to unlock the vault; it is not used to sign in. Signing in stays as it is today.

All crypto uses what both platforms already have: WebCrypto on the web, CryptoKit on iOS (P256, HKDF, AES.GCM). Byte formats are shared and pinned by test vectors in both repos.

### 4.3 Storage

New table, owner-only:

```sql
private_vaults (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  version     bigint not null,          -- increments on every write
  ciphertext  text   not null,          -- base64url(iv | AES-GCM(content))
  unlockers   jsonb  not null,          -- [{kind, id, salt, wrapped_key}], no secrets
  updated_at  timestamptz not null default now()
)
```

- Row security: a user can read only their own row. No other access.
- Writes go through `put_private_vault(p_expected_version, p_ciphertext, p_unlockers)`, which succeeds only if `version` still matches (**compare-and-swap**). On conflict the client re-reads, merges, and retries.
- Size cap (e.g. 1 MB) so the table can't be used as general storage.
- Deleting the account deletes the vault (cascade), and "Delete everything" on the handshake page deletes it too.

### 4.4 Merging writes from several devices

Each person entry carries `updatedAt`. On conflict: newest entry wins per person; a tombstone newer than an entry removes it. Statuses only move forward (`sent` → `connected`), so an older device can't undo a connection. Merge logic lives in one shared module with tests; iOS mirrors it with the same test cases.

### 4.5 What the server can still see

- That an account has a vault, its size, and when it changes.
- Mailbox traffic is already anonymous: `mailbox.js` sends no sign-in token, no cookies, no referrer. **This must stay true on iOS too** — a mailbox call carrying the user's token would let the server tie mailbox ids to an account. Both clients get a test for it.
- Network-level correlation (same IP for vault sync and mailbox polling) is out of scope; noted for a later hardening pass.

### 4.6 Recovery

- Lost phone, same passkey on another device → unlock normally.
- No passkey left → recovery code.
- Neither → the vault can't be opened, by design. Standard connections are unaffected. The UI says this plainly when the recovery code is shown.
- The existing passphrase backup file stays as an offline export.

## 5. One list

### Web
"Your people" shows one list: Standard connections (from `connections`) and Private people (from the vault), sorted together. Private rows carry a small lock and "Private" label. The separate "Your connections" and "Private contacts" pages fold into this list; their URLs keep working and redirect.

### iOS
The app's "Your people" adds Private people from the vault. Until the native handshake ships (§8, phase 4), iOS shows Private people read-only with "Open on the web to reply" for pending requests.

### Signed out
Nothing changes: the handshake page keeps everything in the browser, with the passphrase backup.

## 6. Choosing Standard or Private

When two signed-in people connect in person:

- **Standard is the default** — it's what makes event context and reconnection work, and it's what the app does today with the short-lived profile QR.
- **Private is one tap away** on "My QR": a toggle shows the handshake invite instead of the profile code. The person who scans sees which kind it is before saying yes.

When either person has no account, the connection is Private (the handshake), as today.

## 7. Upgrading Private → Standard

Both must agree, and the server learns the connection only after both have:

1. A taps **Make Standard** on B. A's client sends a sealed `{t:"upgrade-ask", profile: A's profile id}` over their existing link.
2. B sees "A wants to connect accounts". On yes, B's client inserts a `pending` row in `connections` (requester B, addressee A) and sends a sealed `{t:"upgrade-yes", profile: B's profile id}`.
3. A's client receives it and updates that row to `accepted`. The existing `guard_connection_approval` trigger already allows only the addressee to accept, so the server enforces the second yes.
4. Both clients move the person from Private to Standard (and drop the vault entry, keeping notes).

Declining sends nothing, like every other "no" in the handshake. Profile ids only ever travel sealed and only after an explicit ask.

## 8. Phases

| Phase | What ships | Repos |
|---|---|---|
| **1. Vault on the web** | `private_vaults` + RPCs; vault crypto with passkey PRF and recovery code; "Keep my people with my account" on the handshake page for signed-in users; sync and merge | web, Supabase |
| **2. One list on the web** | People page merges Standard + Private; old lists redirect | web |
| **3. Upgrade** | Sealed upgrade messages + existing `connections` pending → accepted | web |
| **4. iOS** | Native handshake (CryptoKit, byte-compatible), vault unlock with passkey (iOS 18+) or recovery code, Private toggle on My QR, one list | iOS, web (AASA `webcredentials`) |
| **5. Nearby** | Bluetooth discovery with rotating ids (separate design) | iOS |

Each phase is useful on its own and leaves the others working.

## 9. Decisions for review

1. **Passkey + recovery code** as unlockers (recommended), versus recovery passphrase only (simpler, weaker experience, works on iOS 17 everywhere).
2. **Standard as the default** for signed-in people connecting in person, with Private as the toggle (recommended), versus Private by default.
3. **Fold the older lists** ("Your connections", "Private contacts", account-saved people) into the one list in phase 2 (recommended; `private_contacts` has 0 rows and `relationships` has 2 today, so now is the cheapest time).

## 10. Risks

- **Lost unlockers lose Private people.** Mitigated by always creating a recovery code and saying so clearly; Standard connections are never affected.
- **Two implementations of the crypto** (WebCrypto and CryptoKit) could drift. Mitigated by shared test vectors run in both CI pipelines.
- **Passkey PRF support varies** (Firefox partial, iOS 17 none). The recovery code always works.
- **Clock skew** between devices affects last-write-wins. Statuses only move forward and tombstones are explicit, which limits the damage to card edits.
