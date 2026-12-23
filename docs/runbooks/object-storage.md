# Object storage: buckets, signed links and env (OPS-009)

Uploads go to an S3-compatible store. Host names, bucket names and keys live
only in the deployment settings and the private ops notes, never in this
repository. The examples use `storage.example.com`.

## 1. Two buckets

| Bucket | Env | Holds | Public access |
|---|---|---|---|
| Public | `S3_BUCKET` | Logos and other branding (shown on public pages and e-mails) | Read allowed |
| Private | `S3_PRIVATE_BUCKET` | Receipts, evidence photos, KYC and driver documents | **None** |

Without `S3_PRIVATE_BUCKET` the private files fall back to `S3_BUCKET`, which
is only acceptable on a development machine. Before go-live, check the private
bucket has no anonymous read policy (`mc anonymous get <alias>/<bucket>` on
MinIO must answer `none`).

Without any `S3_*` set, every upload answers `503 storage_unconfigured`
(Cloudinary is no longer written to).

## 2. The endpoint browsers reach: `S3_PUBLIC_ENDPOINT`

Records store a file reference (`/api/tenant/files/<key>`), not a storage URL.
Opening one checks the caller and then **redirects the browser to a
short-lived signed link** on the storage host. The signature covers the host
name, so the link must be signed for the host the browser (or the mobile app)
will call:

- `S3_ENDPOINT`: what the app servers use (may be an internal address).
- `S3_PUBLIC_ENDPOINT`: what browsers and phones can reach, over HTTPS, e.g.
  `https://storage.example.com`. Signed read links are made with this one.

If `S3_PUBLIC_ENDPOINT` is unset or points at an internal address, evidence
images and receipts fail to load (the signed link answers 403 or never
connects) even though the upload worked. Check after every storage change:

1. Upload a receipt on a trip or an expense.
2. Open it from a phone on mobile data (not the office network).
3. The image loads, and the address bar shows the public storage host with
   `X-Amz-Signature` in the query.

The Content Security Policy must allow that host for images (`img-src`) and,
for presigned uploads, for `connect-src`.

## 3. A saved reference must belong to the workspace

Reads are refused across workspaces (the files route checks the key's
tenant). Writes are checked too: server-side schemas use `zWorkspaceUpload`
(`lib/storage/file-ref-server.ts`), which refuses a file reference whose key
was issued for another workspace. Use it, not the bare `zUploadedFile`, in new
server-side input schemas.

## 4. Still to do

- Backfill: copy the existing public-bucket and Cloudinary objects into the
  private bucket and rewrite the old URL columns to file references.
- After the backfill: remove `CLOUDINARY_*` from `lib/env.ts` and the
  Cloudinary hosts from the CSP and the image hosts in `next.config`.
- Signature images (settings `signatureKey`) still go to the public bucket
  with the logos.
