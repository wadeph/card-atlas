# CardAtlas Supabase backend

## Run locally and deploy

Install the Supabase CLI and Docker, then run these commands from the CardAtlas project directory. `supabase db reset` replaces the local developer database.

```sh
npx supabase start
npx supabase db reset
npx supabase test db
```

To apply the migrations to a hosted project, use a deployment account with access to that project.

```sh
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

Configure the mobile client's HTTPS project URL and publishable key. Use a hosted HTTPS project or an HTTPS endpoint for the local backend when testing from a mobile device. Keep the Supabase secret and service-role keys server-side. Add `cardatlas://auth/callback` to the hosted Authentication URL allowlist. Enable email sign-in and include `{{ .Token }}` in the email template for typed OTP entry. For Google or Apple, enable the provider and use the hosted Supabase OAuth callback URL in the provider console. [Supabase native Expo Auth](https://supabase.com/docs/guides/auth/quickstarts/with-expo-react-native-social-auth)

## Personal sync API

RPCs use the signed-in user's personal workspace. Set `p_expected_version` to zero when creating a contact and to the last acknowledged server version for subsequent changes.

| RPC | Response |
| --- | --- |
| `push_contact(p_id, p_payload, p_expected_version, p_deleted)` | A one-element array containing the accepted record, or an empty array for a version conflict or deletion of an unknown ID. |
| `pull_contacts(p_after, p_limit)` | Current records and tombstones with `change_seq` above the cursor, ordered by `change_seq` ascending. Start with `p_after = 0`. The limit is 1–500. |
| `get_contact(p_id)` | A one-element array containing the current record or an empty array if the ID is unknown in this workspace. Use this after a conflicting push. |
| `purge_personal_contacts()` | The count of remaining live contacts turned into tombstones. It is safe to retry. |

Each record has `id`, `payload`, `version`, `change_seq`, and `deleted`. The payload is a contact JSON object limited to 256 KiB. Preserve application IDs as canonical UUID strings. Tombstones keep only the record ID and sync metadata and return an empty payload. A rejected edit leaves the user's unsent data in local conflict handling. To restore a deleted contact after review, submit a new payload against the current tombstone version.

Persist `change_seq` only after saving a pull page locally. Keep cursors scoped per workspace and account. An identical immediate retry can return a previously accepted mutation. A retry after another device has edited the contact is a conflict. Share changes through RPCs so version checks and activity entries apply. The database serializes writes by workspace, so a client that has read a given cursor can rely on lower sequences having committed.

## Delegated workspaces

Call `ensure_personal_workspace()` to create an empty workspace for the signed-in account. The owner can grant access to an existing Supabase user using `set_workspace_member(p_member, p_role)`. Assign `viewer` for read access or `editor` to enable adding contacts, editing details and uploading new card images. Owners can delete contacts and replace or remove stored card images. Pass a null role to revoke access. Collaborators call `pull_workspace_contacts(p_owner, p_after, p_limit)` and `push_workspace_contact(p_owner, p_id, p_payload, p_expected_version, p_deleted)` using the owner UUID. Revocation takes effect for subsequent API operations.

The owner can assign a live contact to themselves or a workspace member through `assign_workspace_contact(p_id, p_member)`. Pass null to clear an assignment. Authorize reads of `contacts.assigned_to` through the same workspace row-level security. Assignment metadata is available through the table and is independent of the personal sync payload. `workspace_members` shows the owner their member entries and each collaborator their own entries. `workspace_activity` records accepted contact writes, changes to membership and assignment, and purges. The owner can read those events.

## Private card storage and deletion

The `card-images` bucket accepts JPEG, PNG, WebP, HEIC, HEIF, GIF, BMP, TIFF, DNG, and AVIF files up to 25 MiB each. Use `<owner UUID>/<app-generated filename>` or a deeper path under that owner prefix. Upload with the caller's access token. For transient access, use `createSignedUrl(path, 60)` and keep the signed URL out of persistent records. An existing signed URL remains usable until expiry. [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control)

To purge a personal cloud workspace, disable synchronization on all enrolled devices, invoke `purge_personal_contacts()`, and list and remove the owner's files through the Storage API. Storage removal is a separate operation that can be retried. Remove card files for individual deletes using that same API. For account deletion use an authorized administrator workflow after deleting storage data. Database cascading removes the user's workspace and memberships. Provider backups can retain previously stored data for their configured retention window. A stale device can re-upload newly created records when synchronization resumes, so remove any pending data on that device before turning sync back on. [Supabase Storage deletion](https://supabase.com/docs/guides/storage/management/delete-objects)

## Optional cloud OCR

Enable billing and the Cloud Vision API in a Google Cloud project. Restrict a Google Cloud API key to Cloud Vision and enter it as a Supabase Edge Function secret. Set `GOOGLE_CLOUD_VISION_REGION` to `global`, `us`, or `eu` for the matching Vision endpoint. Check data residency and processing terms for your deployment. [Google Cloud Vision OCR](https://docs.cloud.google.com/vision/docs/ocr)

```sh
npx supabase secrets set --env-file /path/to/private/ocr.env
npx supabase functions deploy recognize-card
```

Use the supplied `.env.example` in `functions/recognize-card` as a variable reference. For local development run `npx supabase functions serve recognize-card --env-file /path/to/private/ocr.env`. The caller needs a signed-in session and must authorize each image before sending it. Invoke `recognize-card` with `{ imageBase64, consent: true, provider: 'google-cloud-vision' }`. Send raw base64 for a JPEG, PNG, or WebP image up to 3 MiB. The function returns `{ text, provider }`. It transmits the image directly to Cloud Vision and receives the detected text. Card text and image data are excluded from logs. The endpoint returns `429` after 15 attempts per user per UTC day or 100 attempts per project per UTC day. The quota limits only paid cloud fallback.

Google Cloud lists the first 1,000 document OCR units per month as free and then charges $1.50 per 1,000 units within its next pricing tier. At 2,000 images per month, the estimated Vision charge is $1.50 before taxes and Supabase usage. Review current pricing, account quotas and budget alerts before enabling the service. [Google Cloud Vision pricing](https://cloud.google.com/vision/pricing)
