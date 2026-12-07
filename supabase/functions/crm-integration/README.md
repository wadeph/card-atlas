# External CRM connections

The Edge Function connects a signed-in CardAtlas account to HubSpot, Salesforce, or a configured Microsoft Dynamics 365 Dataverse organization. Connections support user-triggered push and pull and configurable field mapping. The CRM user and their provider permissions determine which records they can read and write.

## Deployment

1. Apply the Supabase migrations. Set `CRM_TOKEN_ENCRYPTION_KEY` to a cryptographically random 32-byte key encoded in base64 and keep it in Supabase secrets. Require reconnection of existing accounts if the key changes.
2. In the selected provider, create a confidential web client and add the exact callback `https://<project>.supabase.co/functions/v1/crm-integration`. Use `CRM_CALLBACK_URL` for a custom public HTTPS Supabase endpoint with the same function path.
3. Set the provider's client credentials as Supabase secrets. Deploy with `supabase functions deploy crm-integration`. The provider OAuth callback arrives without a Supabase JWT, so the function verifies single-use state on callback and verifies the user with Supabase Auth for all POST operations.

| Provider | Secrets and registration |
| --- | --- |
| HubSpot | `HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET`. Configure OAuth and Contacts read and write scopes. The adapter uses the stable `2026-09` API. [OAuth token API](https://developers.hubspot.com/docs/api-reference/latest/authentication/manage-oauth-tokens) · [Contacts API](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/contacts/guide) |
| Salesforce | `SALESFORCE_CLIENT_ID`, `SALESFORCE_CLIENT_SECRET`, optional `SALESFORCE_LOGIN_URL` such as `https://test.salesforce.com` for a sandbox. Enable the authorization-code web server flow with API access, refresh tokens and S256 PKCE. [Salesforce OAuth](https://developer.salesforce.com/docs/platform/api-rest/guide/intro-understanding-authentication.html) · [REST query API](https://developer.salesforce.com/docs/platform/api-rest/guide/resources-query.html) |
| Dynamics 365 | `DYNAMICS_CLIENT_ID`, `DYNAMICS_CLIENT_SECRET`, `DYNAMICS_TENANT_ID`, `DYNAMICS_ORG_URL` such as `https://example.crm.dynamics.com`. Register the delegated Dataverse `user_impersonation` permission in Microsoft Entra. [Dataverse OAuth](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/authenticate-oauth) · [Dataverse Web API paging](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/query/page-results) |

## API

Send a user bearer token and JSON containing `provider` (`hubspot`, `salesforce`, or `dynamics`) and `action`. Responses are top-level JSON. Open the authorization URL in a system browser, then return to CardAtlas and refresh connection status.

| Action | Additional input | Success response |
| --- | --- | --- |
| `status` | None | `{connected, configured, connectedAt}` |
| `authorize` | None | `{url}` |
| `disconnect` | None | `{connected: false}` |
| `push` | `consent: true`, `contacts`, optional `mapping` | `{results: [{id, ok, externalId?, error?}]}` |
| `pull` | `consent: true`, optional `mapping` and `cursor` | `{contacts: [{externalId, contact}], nextCursor}` |

Push accepts up to ten records with unique local IDs and email addresses per request. Email identifies remote records. Duplicate Salesforce or Dataverse matches require review in the CRM. On Salesforce and Dataverse, new records require a name. A mapping uses CardAtlas field names as keys and CRM API property names as values. CardAtlas supports `fullName`, `company`, `jobTitle`, `department`, `mobilePhone`, `officePhone`, `whatsapp`, `email`, `website`, `address`, `city`, `country` and `industry`. Set a property mapping to `null` to omit its custom property. The adapter uses standard email identity and name fields for interoperability. Salesforce account and Dataverse parent company relationships require provider-side mapping or a text custom field. See `providers.ts` for defaults.

Push and pull are independent, user-initiated transfers. Pull returns one page and an empty `nextCursor` when complete. Present pulled contacts for local review and deduplication. Disconnect deletes CardAtlas's credentials. Manage provider-side app installation and revocation from the provider account.

Run `deno test index_test.ts` from this directory for credential isolation, field validation, email-based updates, duplicate-create recovery and pagination. Live operation requires a provider sandbox and credentials. Verify each provider's authorization, transfer and disconnect against fictional records before enabling it for customer data.
