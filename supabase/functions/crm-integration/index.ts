import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  authorizationUrl,
  CrmError,
  type Data,
  data,
  exchangeToken,
  mappingFor,
  type Provider,
  providerConfig,
  providerFields,
  providers,
  pullContacts,
  pushContact,
  type Token,
} from "./providers.ts";

const encoder = new TextEncoder();
const maxBody = 256 * 1024;
const noStore = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
const send = (body: Data, status = 200) =>
  Response.json(body, { status, headers: noStore });
const b64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")).replace(
    /\+/gu,
    "-",
  ).replace(/\//gu, "_").replace(/=+$/u, "");
const unb64 = (value: string) =>
  Uint8Array.from(
    atob(value.replace(/-/gu, "+").replace(/_/gu, "/")),
    (char) => char.charCodeAt(0),
  );
const digest = async (value: string) =>
  b64(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(value)),
    ),
  );
const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));
const pick = (value: unknown) => typeof value === "string" ? value.trim() : "";
const connectionId = (user: string, provider: Provider) =>
  encoder.encode(`${user}|${provider}|v1`);

export async function seal(
  key: CryptoKey,
  token: Token,
  user: string,
  provider: Provider,
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: connectionId(user, provider) },
    key,
    encoder.encode(JSON.stringify(token)),
  );
  return `v1.${b64(iv)}.${b64(new Uint8Array(ciphertext))}`;
}

export async function unseal(
  key: CryptoKey,
  value: string,
  user: string,
  provider: Provider,
): Promise<Token> {
  const [version, iv, ciphertext] = value.split(".");
  if (version !== "v1" || !iv || !ciphertext) {
    throw new CrmError(503, "The CRM connection needs to be linked again.");
  }
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: unb64(iv),
      additionalData: connectionId(user, provider),
    },
    key,
    unb64(ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as Token;
}

async function configuration() {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const keyValue = Deno.env.get("CRM_TOKEN_ENCRYPTION_KEY") ?? "";
  const keyBytes = unb64(keyValue);
  const published = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ||
    Deno.env.get("SUPABASE_ANON_KEY") ||
    pick(
      data(
        JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}"),
      )["default"],
    );
  const service = Deno.env.get("SUPABASE_SECRET_KEY") ||
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
    pick(
      data(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"))["default"],
    );
  const callback = new URL(
    Deno.env.get("CRM_CALLBACK_URL") ||
      `${url.replace(/\/$/u, "")}/functions/v1/crm-integration`,
  );
  if (
    !url || !published || !service || keyBytes.length !== 32 ||
    callback.protocol !== "https:" || callback.username || callback.password ||
    callback.search || callback.hash ||
    callback.pathname !== "/functions/v1/crm-integration"
  ) throw new Error("Invalid configuration");
  const authOptions = {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  };
  return {
    user: createClient(url, published, authOptions),
    admin: createClient(url, service, authOptions),
    key: await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]),
    callback: callback.href,
  };
}

type Config = Awaited<ReturnType<typeof configuration>>;

async function body(req: Request) {
  if (
    !/^application\/json(?:;|$)/iu.test(req.headers.get("content-type") || "")
  ) throw new CrmError(415, "Send a JSON request.");
  if (Number(req.headers.get("content-length")) > maxBody) {
    throw new CrmError(413, "The request is too large.");
  }
  if (!req.body) throw new CrmError(400, "The request body is required.");
  const reader = req.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  const parts: string[] = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBody) {
        await reader.cancel().catch(() => undefined);
        throw new CrmError(413, "The request is too large.");
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return data(JSON.parse(parts.join("")));
  } catch (error) {
    if (error instanceof CrmError) throw error;
    throw new CrmError(400, "The JSON request is invalid.");
  } finally {
    reader.releaseLock();
  }
}

const dbFailure = () => new CrmError(503, "CRM storage is unavailable.");

async function claimPush(db: SupabaseClient, user: string, provider: Provider) {
  const lock = crypto.randomUUID();
  const result = await db.from("crm_connections").update({
    push_lock: lock,
    push_until: new Date(Date.now() + 100_000).toISOString(),
  }).eq("user_id", user).eq("provider", provider).lt(
    "push_until",
    new Date().toISOString(),
  ).select("provider").maybeSingle();
  if (result.error) throw dbFailure();
  if (!result.data) {
    throw new CrmError(
      409,
      "A CRM push is already running or the connection has changed.",
    );
  }
  return lock;
}

async function row(db: SupabaseClient, user: string, provider: Provider) {
  const result = await db.from("crm_connections").select(
    "connected_at,encrypted_tokens",
  ).eq("user_id", user).eq("provider", provider).maybeSingle();
  if (result.error) throw dbFailure();
  return result.data;
}

async function freshToken(
  cfg: Config,
  user: string,
  provider: Provider,
  force = false,
): Promise<Token> {
  const connection = await row(cfg.admin, user, provider);
  if (!connection) throw new CrmError(409, "Connect the CRM account first.");
  const saved = await unseal(
    cfg.key,
    connection.encrypted_tokens,
    user,
    provider,
  );
  if (!force && saved.expires > Date.now() + 60_000) return saved;
  const config = providerConfig(provider);
  if (!config) throw new CrmError(503, "The CRM provider is not configured.");
  const lock = crypto.randomUUID();
  const claimed = await cfg.admin.from("crm_connections")
    .update({
      refresh_lock: lock,
      refresh_until: new Date(Date.now() + 30_000).toISOString(),
    })
    .eq("user_id", user).eq("provider", provider).lt(
      "refresh_until",
      new Date().toISOString(),
    )
    .select("encrypted_tokens").maybeSingle();
  if (claimed.error) throw dbFailure();
  if (!claimed.data) {
    throw new CrmError(
      409,
      "The CRM connection is renewing. Try again shortly.",
    );
  }

  try {
    const previous = await unseal(
      cfg.key,
      claimed.data.encrypted_tokens,
      user,
      provider,
    );
    if (
      claimed.data.encrypted_tokens !== connection.encrypted_tokens &&
      previous.expires > Date.now() + 60_000
    ) return previous;
    const next = await exchangeToken(config, {
      callback: cfg.callback,
      previous,
    });
    const updated = await cfg.admin.from("crm_connections").update({
      encrypted_tokens: await seal(cfg.key, next, user, provider),
    })
      .eq("user_id", user).eq("provider", provider).eq("refresh_lock", lock)
      .select("provider").maybeSingle();
    if (updated.error) throw dbFailure();
    if (!updated.data) {
      throw new CrmError(409, "The CRM connection changed during renewal.");
    }
    return next;
  } finally {
    await cfg.admin.from("crm_connections").update({
      refresh_lock: null,
      refresh_until: new Date(0).toISOString(),
    })
      .eq("user_id", user).eq("provider", provider).eq("refresh_lock", lock);
  }
}

const callbackResult = (complete: boolean) =>
  new Response(
    complete
      ? "CRM connected. Return to CardAtlas."
      : "CRM connection could not be completed. Return to CardAtlas and start again.",
    {
      status: complete ? 200 : 400,
      headers: {
        ...noStore,
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'",
      },
    },
  );

async function callback(req: Request, cfg: Config): Promise<Response> {
  const url = new URL(req.url);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  if (
    !/^[A-Za-z0-9_-]{43}$/u.test(state) || !code || code.length > 16_384 ||
    url.searchParams.has("error")
  ) return callbackResult(false);
  const stateHash = await digest(state);
  const claimed = await cfg.admin.from("crm_oauth_states").update({
    claimed: true,
  }).eq("state_hash", stateHash)
    .eq("claimed", false).gt("expires_at", new Date().toISOString()).select(
      "user_id,provider,verifier",
    ).maybeSingle();
  if (claimed.error || !claimed.data) return callbackResult(false);
  const provider = providers.find((entry) => entry === claimed.data!.provider);
  const config = provider && providerConfig(provider);
  if (!provider || !config) return callbackResult(false);
  const token = await exchangeToken(config, {
    callback: cfg.callback,
    code,
    verifier: claimed.data.verifier,
  });
  const result = await cfg.admin.rpc("complete_crm_oauth", {
    p_state_hash: stateHash,
    p_encrypted_tokens: await seal(
      cfg.key,
      token,
      claimed.data.user_id,
      provider,
    ),
  });
  return callbackResult(!result.error && result.data === true);
}

export default {
  async fetch(req: Request): Promise<Response> {
    const redirect = req.method === "GET";
    if (!redirect && req.method !== "POST") {
      return send({ error: "Use POST" }, 405);
    }
    const jwt = redirect
      ? ""
      : /^Bearer ([^\s]+)$/iu.exec(req.headers.get("authorization") ?? "")?.[1];
    if (!redirect && !jwt) {
      return send({ error: "Sign in to use CRM integrations." }, 401);
    }
    let cfg: Config;
    try {
      cfg = await configuration();
    } catch {
      return redirect
        ? callbackResult(false)
        : send({ error: "CRM integrations are not configured." }, 503);
    }
    try {
      if (redirect) return await callback(req, cfg);
      const authenticated = await cfg.user.auth.getUser(jwt);
      const user = authenticated.data.user;
      if (authenticated.error || !user || user.is_anonymous) {
        return send({ error: "Sign in to use CRM integrations." }, 401);
      }
      const request = await body(req);
      const provider = providers.find((candidate) =>
        candidate === request.provider
      );
      if (!provider) {
        throw new CrmError(400, "Choose a supported CRM provider.");
      }
      const oauth = providerConfig(provider);
      const action = request.action;
      if (action === "status") {
        const connection = await row(cfg.admin, user.id, provider);
        return send({
          connected: !!connection,
          configured: !!oauth,
          connectedAt: connection?.connected_at ?? null,
        });
      }
      if (action === "disconnect") {
        const result = await cfg.admin.rpc("disconnect_crm", {
          p_user_id: user.id,
          p_provider: provider,
        });
        if (result.error) throw dbFailure();
        return send({ connected: false });
      }
      if (!oauth) {
        throw new CrmError(503, "The CRM provider is not configured.");
      }
      if (action === "authorize") {
        const state = random();
        const verifier = oauth.pkce ? random() : "";
        const stored = await cfg.admin.from("crm_oauth_states").upsert({
          user_id: user.id,
          provider,
          verifier,
          state_hash: await digest(state),
          expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
          claimed: false,
        }, { onConflict: "user_id,provider" });
        if (stored.error) throw dbFailure();
        return send({
          url: authorizationUrl(
            oauth,
            cfg.callback,
            state,
            await digest(verifier),
          ),
        });
      }
      if (action !== "push" && action !== "pull") {
        throw new CrmError(400, "Choose an available CRM action.");
      }
      if (request.consent !== true) {
        throw new CrmError(403, "Confirm this CRM data transfer.");
      }
      const mapping = mappingFor(provider, request.mapping);
      if (action === "pull") {
        const cursor = pick(request.cursor);
        const token = await freshToken(cfg, user.id, provider);
        try {
          return send(await pullContacts(provider, token, mapping, cursor));
        } catch (error) {
          if (!(error instanceof CrmError) || error.status !== 401) throw error;
          return send(
            await pullContacts(
              provider,
              await freshToken(cfg, user.id, provider, true),
              mapping,
              cursor,
            ),
          );
        }
      }
      if (
        !Array.isArray(request.contacts) || !request.contacts.length ||
        request.contacts.length > 10
      ) {
        throw new CrmError(
          400,
          "Send between one and ten contacts per request.",
        );
      }
      const entries = request.contacts.map(data);
      const ids = entries.map((entry) => pick(entry.id));
      const emails = entries.map((entry) => pick(entry.email).toLowerCase());
      if (
        ids.some((id) => !id || id.length > 100) ||
        new Set(ids).size !== ids.length ||
        new Set(emails).size !== emails.length
      ) throw new CrmError(400, "Send unique contacts and email addresses.");
      if (
        entries.some((entry) =>
          providerFields.some((field) =>
            entry[field] !== undefined &&
            (typeof entry[field] !== "string" || entry[field].length > 8000)
          )
        )
      ) {
        throw new CrmError(
          400,
          "Contact fields must be text up to 8,000 characters.",
        );
      }
      const token = await freshToken(cfg, user.id, provider);
      const pushLock = await claimPush(cfg.admin, user.id, provider);
      try {
        let renewal: Promise<Token> | undefined;
        const results = await Promise.all(entries.map(async (entry, index) => {
          try {
            let externalId: string;
            try {
              externalId = await pushContact(provider, token, entry, mapping);
            } catch (error) {
              if (!(error instanceof CrmError) || error.status !== 401) {
                throw error;
              }
              renewal ??= freshToken(cfg, user.id, provider, true);
              externalId = await pushContact(
                provider,
                await renewal,
                entry,
                mapping,
              );
            }
            return { id: ids[index], externalId, ok: true };
          } catch (error) {
            return {
              id: ids[index],
              ok: false,
              error: error instanceof CrmError
                ? error.message
                : "The CRM provider is unavailable.",
            };
          }
        }));
        return send({ results });
      } finally {
        await cfg.admin.from("crm_connections").update({
          push_lock: null,
          push_until: new Date(0).toISOString(),
        }).eq("user_id", user.id).eq("provider", provider).eq(
          "push_lock",
          pushLock,
        );
      }
    } catch (error) {
      if (redirect) return callbackResult(false);
      if (error instanceof CrmError) {
        return send({ error: error.message }, error.status);
      }
      return send({ error: "The CRM service is unavailable." }, 503);
    }
  },
};
