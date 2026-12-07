export const providers = ["hubspot", "salesforce", "dynamics"] as const;
export type Provider = typeof providers[number];
export type Data = Record<string, unknown>;
export type Token = {
  access: string;
  refresh: string;
  expires: number;
  base: string;
};

export class CrmError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const hubspotBase = "https://api.hubapi.com";
const hubspotContacts = "/crm/objects/2026-09/contacts";
const sfVersion = "v65.0";
const sfApi = `/services/data/${sfVersion}`;
const dynamicsContacts = "/api/data/v9.2/contacts";

export const providerFields = [
  "fullName",
  "company",
  "jobTitle",
  "department",
  "mobilePhone",
  "officePhone",
  "whatsapp",
  "email",
  "website",
  "address",
  "city",
  "country",
  "industry",
] as const;
export type Field = typeof providerFields[number];
export type Mapping = Partial<Record<Field, string>>;
const names = {
  hubspot: { first: "firstname", last: "lastname", id: "id" },
  salesforce: { first: "FirstName", last: "LastName", id: "Id" },
  dynamics: { first: "firstname", last: "lastname", id: "contactid" },
} as const;
export const defaultMapping: Record<Provider, Mapping> = {
  hubspot: {
    company: "company",
    jobTitle: "jobtitle",
    mobilePhone: "mobilephone",
    officePhone: "phone",
    email: "email",
    website: "website",
    address: "address",
    city: "city",
    country: "country",
    industry: "industry",
  },
  salesforce: {
    jobTitle: "Title",
    department: "Department",
    mobilePhone: "MobilePhone",
    officePhone: "Phone",
    email: "Email",
    address: "MailingStreet",
    country: "MailingCountry",
    city: "MailingCity",
  },
  dynamics: {
    jobTitle: "jobtitle",
    department: "department",
    mobilePhone: "mobilephone",
    officePhone: "telephone1",
    email: "emailaddress1",
    website: "websiteurl",
    address: "address1_line1",
    country: "address1_country",
    city: "address1_city",
  },
};
export const data = (input: unknown): Data =>
  input && typeof input === "object" && !Array.isArray(input)
    ? input as Data
    : {};
const list = (input: unknown) => Array.isArray(input) ? input : [];
const text = (input: unknown) => typeof input === "string" ? input.trim() : "";
const cursorId = (input: unknown) =>
  Number.isSafeInteger(input) ? String(input) : text(input);
const env = (name: string) => Deno.env.get(name)?.trim() ?? "";

export function safeOrigin(raw: string, pattern: RegExp): string {
  try {
    const url = new URL(raw);
    if (
      url.protocol === "https:" && !url.port && !url.username &&
      !url.password && url.pathname === "/" && !url.search && !url.hash &&
      pattern.test(url.hostname)
    ) return url.origin;
  } catch { /* Invalid origin. */ }
  return "";
}

type OAuth = {
  provider: Provider;
  id: string;
  secret: string;
  authorize: string;
  token: string;
  scope: string;
  pkce: boolean;
  base: string;
};

export function providerConfig(provider: Provider): OAuth | undefined {
  const prefix = {
    hubspot: "HUBSPOT",
    salesforce: "SALESFORCE",
    dynamics: "DYNAMICS",
  }[provider];
  const id = env(`${prefix}_CLIENT_ID`);
  const secret = env(`${prefix}_CLIENT_SECRET`);
  if (!id || !secret) return;
  if (provider === "hubspot") {
    return {
      provider,
      id,
      secret,
      base: hubspotBase,
      authorize: "https://app.hubspot.com/oauth/authorize",
      token: `${hubspotBase}/oauth/2026-09/token`,
      scope: "crm.objects.contacts.read crm.objects.contacts.write",
      pkce: false,
    };
  }
  if (provider === "salesforce") {
    const login = safeOrigin(
      env("SALESFORCE_LOGIN_URL") || "https://login.salesforce.com",
      /(^|\.)salesforce\.com$/u,
    );
    if (!login) return;
    return {
      provider,
      id,
      secret,
      base: "",
      authorize: `${login}/services/oauth2/authorize`,
      token: `${login}/services/oauth2/token`,
      scope: "api refresh_token",
      pkce: true,
    };
  }
  const tenant = env("DYNAMICS_TENANT_ID");
  const base = safeOrigin(
    env("DYNAMICS_ORG_URL"),
    /(^|\.)[\w-]+\.crm[0-9]*\.dynamics\.com$/u,
  );
  if (
    !/^(?:organizations|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/iu.test(
      tenant,
    ) || !base
  ) return;
  const login = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0`;
  return {
    provider,
    id,
    secret,
    base,
    authorize: `${login}/authorize`,
    token: `${login}/token`,
    scope: `${base}/.default offline_access`,
    pkce: true,
  };
}

export function authorizationUrl(
  config: OAuth,
  callback: string,
  state: string,
  challenge: string,
): string {
  const url = new URL(config.authorize);
  url.search = new URLSearchParams({
    client_id: config.id,
    redirect_uri: callback,
    scope: config.scope,
    state,
  }).toString();
  if (config.provider !== "hubspot") {
    url.searchParams.set("response_type", "code");
  }
  if (config.provider === "dynamics") {
    url.searchParams.set("response_mode", "query");
  }
  if (config.pkce) {
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
  }
  return url.href;
}

export async function exchangeToken(
  config: OAuth,
  input: {
    callback: string;
    code?: string;
    verifier?: string;
    previous?: Token;
  },
): Promise<Token> {
  const fields = new URLSearchParams({
    client_id: config.id,
    client_secret: config.secret,
  });
  if (input.previous) {
    fields.set("grant_type", "refresh_token");
    fields.set("refresh_token", input.previous.refresh);
    if (config.provider === "dynamics") fields.set("scope", config.scope);
  } else {
    fields.set("grant_type", "authorization_code");
    fields.set("code", input.code ?? "");
    fields.set("redirect_uri", input.callback);
    if (config.pkce) fields.set("code_verifier", input.verifier ?? "");
  }
  const response = await fetch(config.token, {
    method: "POST",
    body: fields,
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    if (data(failure).error === "invalid_grant") {
      throw new CrmError(
        409,
        "The provider authorization expired. Connect the account again.",
      );
    }
    throw new CrmError(
      502,
      "The CRM provider could not authorize this connection.",
    );
  }
  const grant = data(await response.json());
  const access = text(grant.access_token);
  const refresh = text(grant.refresh_token) || input.previous?.refresh || "";
  const expiry = Number(grant.expires_in || 1200);
  const base = config.provider === "salesforce"
    ? safeOrigin(
      text(grant.instance_url) || input.previous?.base || "",
      /(^|\.)(?:salesforce|force)\.com$/u,
    )
    : config.base;
  if (!access || !refresh || !base || !Number.isFinite(expiry) || expiry <= 0) {
    throw new CrmError(
      502,
      "The CRM provider returned an incomplete connection.",
    );
  }
  return {
    access,
    refresh,
    base,
    expires: Date.now() + Math.min(expiry, 86_400) * 1000,
  };
}

export function mappingFor(provider: Provider, input: unknown): Mapping {
  const result: Mapping = { ...defaultMapping[provider] };
  if (
    input !== undefined &&
    (!input || typeof input !== "object" || Array.isArray(input))
  ) throw new CrmError(400, "Use a field mapping object.");
  for (const [name, target] of Object.entries(data(input))) {
    const field = providerFields.find((candidate) => candidate === name);
    if (!field) {
      throw new CrmError(
        400,
        "Field mapping contains an unsupported contact field.",
      );
    }
    if (target === null || target === "") {
      delete result[field];
      continue;
    }
    if (
      typeof target !== "string" ||
      !/^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(target) ||
      /^(__proto__|constructor|prototype)$/iu.test(target)
    ) {
      throw new CrmError(
        400,
        "CRM property names must use letters, numbers and underscores.",
      );
    }
    const reserved: string[] = [
      names[provider].first,
      names[provider].last,
      names[provider].id,
      defaultMapping[provider].email!,
    ];
    if (
      reserved.some((name) => name.toLowerCase() === target.toLowerCase()) &&
      !(field === "email" && target === defaultMapping[provider].email)
    ) {
      throw new CrmError(
        400,
        "Use a nonreserved CRM property name for custom mapping.",
      );
    }
    result[field] = target;
  }
  const destinations = Object.values(result).map((field) =>
    field.toLowerCase()
  );
  if (destinations.length !== new Set(destinations).size) {
    throw new CrmError(400, "Map each CRM property only once.");
  }
  return result;
}

function recordProperties(
  provider: Provider,
  input: Data,
  mapping: Mapping,
): Data {
  const properties: Data = Object.create(null);
  for (const field of providerFields) {
    const target = mapping[field];
    const value = text(input[field]);
    if (target && value) properties[target] = value;
  }
  const value = text(input.fullName);
  if (value) {
    const split = value.lastIndexOf(" ");
    if (split > 0) properties[names[provider].first] = value.slice(0, split);
    properties[names[provider].last] = value.slice(split + 1);
  }
  return properties;
}

const sfString = (value: string) =>
  `'${value.replace(/\\/gu, "\\\\").replace(/'/gu, "\\'")}'`;
const dynamicsString = (value: string) => `'${value.replace(/'/gu, "''")}'`;

async function transport(
  token: Token,
  path: string,
  method = "GET",
  body?: unknown,
) {
  const url = new URL(path, token.base);
  if (url.origin !== token.base) {
    throw new CrmError(400, "Invalid provider page.");
  }
  return await fetch(url, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
    headers: {
      Authorization: `Bearer ${token.access}`,
      Accept: "application/json",
      "Content-Type": "application/json",
      Prefer: "odata.maxpagesize=100,return=representation",
      ...(url.pathname.startsWith(`${sfApi}/query`)
        ? { "Sforce-Query-Options": "batchSize=200" }
        : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function checked(response: Response) {
  if (response.status === 401) {
    throw new CrmError(401, "The CRM session needs to be renewed.");
  }
  if (response.status === 429) {
    throw new CrmError(429, "The CRM provider rate limit was reached.");
  }
  if (response.status === 403) {
    throw new CrmError(
      403,
      "The CRM authorization lacks permission for this operation.",
    );
  }
  if (!response.ok) {
    throw new CrmError(
      502,
      "The CRM provider rejected the operation. Check the field mapping and permissions.",
    );
  }
  return response.status === 204 ? {} : data(await response.json());
}

export async function pushContact(
  provider: Provider,
  token: Token,
  input: Data,
  mapping: Mapping,
) {
  const email = text(input.email);
  const validEmail = /^[^\s@<>"(),;:\\]+@[^\s@<>"(),;:\\]+\.[^\s@<>"(),;:\\]+$/u
    .test(email);
  if (!validEmail || email.length > 254) {
    throw new CrmError(400, "A valid email is required to match this contact.");
  }
  const properties = recordProperties(provider, input, mapping);
  const emailKey = defaultMapping[provider].email!;
  if (provider === "hubspot") {
    const path = `${hubspotContacts}/${
      encodeURIComponent(email)
    }?idProperty=email`;
    const patch = () => transport(token, path, "PATCH", { properties });
    const updated = await patch();
    if (updated.status !== 404) return text((await checked(updated)).id);
    const created = await transport(token, hubspotContacts, "POST", {
      properties: { ...properties, email },
    });
    return text(
      (await checked(created.status === 409 ? await patch() : created)).id,
    );
  }

  const identifier = names[provider].id;
  const lookup = provider === "salesforce"
    ? `${sfApi}/query?${new URLSearchParams({
      q: `SELECT Id FROM Contact WHERE Email = ${sfString(email)} LIMIT 2`,
    })}`
    : `${dynamicsContacts}?${new URLSearchParams({
      $select: identifier,
      $filter: `${emailKey} eq ${dynamicsString(email)}`,
      $top: "2",
    })}`;
  const matches = await checked(await transport(token, lookup));
  const ids = list(matches[provider === "salesforce" ? "records" : "value"])
    .map((record) => text(data(record)[identifier])).filter(Boolean);
  if (ids.length > 1) {
    throw new CrmError(
      409,
      "More than one CRM contact has this email. Resolve duplicates in the CRM first.",
    );
  }
  const root = provider === "salesforce"
    ? `${sfApi}/sobjects/Contact`
    : dynamicsContacts;
  if (ids.length) {
    const id = ids[0];
    if (
      !(provider === "salesforce"
        ? /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/u
        : /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu).test(id)
    ) throw new CrmError(502, "The CRM returned an invalid contact ID.");
    const path = provider === "salesforce" ? `${root}/${id}` : `${root}(${id})`;
    await checked(await transport(token, path, "PATCH", properties));
    return id;
  }
  if (!properties[names[provider].last]) {
    throw new CrmError(400, "A name is required to create a CRM contact.");
  }
  const response = await transport(token, root, "POST", {
    ...properties,
    [emailKey]: email,
  });
  const created = await checked(response);
  return text(created[provider === "salesforce" ? "id" : identifier]) ||
    (response.headers.get("odata-entityid")?.match(/\(([a-f0-9-]{36})\)$/iu)
      ?.[1] ?? "");
}

export async function pullContacts(
  provider: Provider,
  token: Token,
  mapping: Mapping,
  cursor: string,
) {
  const { first, last, id } = names[provider];
  const email = defaultMapping[provider].email!;
  const projection = [
    ...new Set([
      first,
      last,
      email,
      ...(provider === "hubspot" ? [] : [id]),
      ...Object.values(mapping),
    ]),
  ].join(",");
  let path: string;
  if (provider === "hubspot") {
    if (cursor && !/^\d{1,25}$/u.test(cursor)) {
      throw new CrmError(400, "Invalid HubSpot page.");
    }
    path = `${hubspotContacts}?${new URLSearchParams({
      limit: "100",
      properties: projection,
      ...(cursor ? { after: cursor } : {}),
    })}`;
  } else if (provider === "salesforce") {
    if (cursor && !/^[A-Za-z0-9_-]{1,160}$/u.test(cursor)) {
      throw new CrmError(400, "Invalid Salesforce page.");
    }
    path = cursor
      ? `${sfApi}/query/${cursor}`
      : `${sfApi}/query?${new URLSearchParams({
        q: `SELECT ${projection} FROM Contact ORDER BY Id`,
      })}`;
  } else {
    if (cursor && !/^[\x20-\x7e]{1,3500}$/u.test(cursor)) {
      throw new CrmError(400, "Invalid Dynamics page.");
    }
    path = `${dynamicsContacts}?${new URLSearchParams({
      $select: projection,
      $orderby: "contactid asc",
      ...(cursor ? { $skiptoken: cursor } : {}),
    })}`;
  }
  const result = await checked(await transport(token, path));
  const contacts = list(
    result[
      provider === "hubspot"
        ? "results"
        : provider === "salesforce"
        ? "records"
        : "value"
    ],
  ).map((item) => {
    const row = data(item);
    const values = provider === "hubspot" ? data(row.properties) : row;
    const contact = Object.fromEntries(providerFields.flatMap((field) => {
      const value = text(values[mapping[field] ?? ""]);
      return value ? [[field, value]] : [];
    }));
    contact.fullName ||= [text(values[first]), text(values[last])].filter(
      Boolean,
    ).join(" ");
    contact.email ||= text(values[email]);
    return { externalId: text(row[id]), contact };
  }).filter(({ externalId }) => externalId);
  let nextCursor = "";
  if (provider === "hubspot") {
    nextCursor = cursorId(data(data(result.paging).next).after);
  } else if (provider === "salesforce") {
    nextCursor = text(result.nextRecordsUrl).match(
      new RegExp(`^${sfApi}/query/([A-Za-z0-9_-]+)$`),
    )?.[1] ?? "";
  } else if (result["@odata.nextLink"]) {
    const next = new URL(text(result["@odata.nextLink"]));
    if (next.origin === token.base && next.pathname === dynamicsContacts) {
      nextCursor = next.searchParams.get("$skiptoken") ?? "";
    }
  }
  return { contacts, nextCursor };
}
