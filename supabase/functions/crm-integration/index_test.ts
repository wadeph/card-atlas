import assert from "node:assert/strict";
import { seal, unseal } from "./index.ts";
import {
  mappingFor,
  pullContacts,
  pushContact,
  safeOrigin,
  type Token,
} from "./providers.ts";

const token: Token = {
  access: "fictional-access",
  refresh: "fictional-refresh",
  base: "https://api.hubapi.com",
  expires: 1000,
};

Deno.test("CRM credentials are encrypted with user and provider authenticated as associated data", async () => {
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const sealed = await seal(key, token, "user-a", "hubspot");
  assert.ok(!sealed.includes(token.refresh));
  assert.notEqual(sealed, await seal(key, token, "user-a", "hubspot"));
  assert.deepEqual(await unseal(key, sealed, "user-a", "hubspot"), token);
  await assert.rejects(unseal(key, sealed, "user-b", "hubspot"));
  await assert.rejects(unseal(key, sealed, "user-a", "salesforce"));
});

Deno.test("validates origin and shape of CRM field mappings", () => {
  const salesforceOrigin = /(^|\.)salesforce\.com$/u;
  assert.equal(
    safeOrigin("https://example.salesforce.com", salesforceOrigin),
    "https://example.salesforce.com",
  );
  assert.equal(
    safeOrigin("https://salesforce.com.fake.test", salesforceOrigin),
    "",
  );
  assert.equal(
    safeOrigin("https://test.salesforce.com:1234", salesforceOrigin),
    "",
  );
  assert.equal(
    mappingFor("hubspot", { company: "example_company", industry: null })
      .company,
    "example_company",
  );
  assert.throws(() => mappingFor("salesforce", { company: "Account.Name" }), {
    status: 400,
  });
  assert.throws(() => mappingFor("dynamics", { company: "emailaddress1" }), {
    status: 400,
  });
  assert.throws(() => mappingFor("hubspot", { company: "phone" }), {
    status: 400,
  });
});

Deno.test("HubSpot push patches by email and recovers when a concurrent create wins", async () => {
  const original = globalThis.fetch;
  const requests: {
    method: string;
    url: URL;
    body: Record<string, unknown>;
  }[] = [];
  const responses = [
    new Response("", { status: 404 }),
    new Response("", { status: 409 }),
    Response.json({ id: "42" }),
  ];
  globalThis.fetch = ((url: URL, init: RequestInit) => {
    requests.push({
      method: init.method ?? "",
      url,
      body: JSON.parse(String(init.body)),
    });
    return Promise.resolve(responses[requests.length - 1]);
  }) as typeof fetch;
  try {
    const id = await pushContact("hubspot", token, {
      fullName: "Fictional Contact",
      email: "a+crm@example.test",
      jobTitle: "Lead",
      company: "",
      notes: "internal",
    }, mappingFor("hubspot", {}));
    assert.equal(id, "42");
    assert.deepEqual(requests.map((entry) => entry.method), [
      "PATCH",
      "POST",
      "PATCH",
    ]);
    assert.match(requests[0].url.pathname, /a%2Bcrm%40example.test$/u);
    assert.equal(requests[0].url.searchParams.get("idProperty"), "email");
    assert.deepEqual(requests[0].body, {
      properties: {
        jobtitle: "Lead",
        email: "a+crm@example.test",
        firstname: "Fictional",
        lastname: "Contact",
      },
    });
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("CRM pull maps names and addresses locally and returns a page cursor", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = ((url: URL) => {
    assert.equal(url.hostname, "api.hubapi.com");
    assert.equal(url.searchParams.get("after"), "1");
    return Promise.resolve(Response.json({
      results: [{
        id: "42",
        properties: {
          firstname: "Iona",
          lastname: "Xu",
          email: "iona@example.test",
          custom_company: "Fictional Co",
        },
      }],
      paging: { next: { after: 900 } },
    }));
  }) as typeof fetch;
  try {
    assert.deepEqual(
      await pullContacts(
        "hubspot",
        token,
        mappingFor("hubspot", { company: "custom_company" }),
        "1",
      ),
      {
        contacts: [{
          externalId: "42",
          contact: {
            fullName: "Iona Xu",
            email: "iona@example.test",
            company: "Fictional Co",
          },
        }],
        nextCursor: "900",
      },
    );
    await assert.rejects(
      pullContacts("hubspot", token, {}, "https://other.example.test"),
      { status: 400 },
    );
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("Salesforce push stops when multiple contacts share an email", async () => {
  const original = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = ((url: URL, init: RequestInit) => {
    requests++;
    assert.match(url.pathname, /\/services\/data\/v65\.0\/query$/u);
    assert.equal(init.method, "GET");
    assert.equal(
      url.searchParams.get("q"),
      "SELECT Id FROM Contact WHERE Email = 'd\\'vera@example.test' LIMIT 2",
    );
    return Promise.resolve(
      Response.json({
        records: [{ Id: "003000000000001AAA" }, { Id: "003000000000002AAA" }],
      }),
    );
  }) as typeof fetch;
  try {
    await assert.rejects(
      pushContact(
        "salesforce",
        { ...token, base: "https://example.salesforce.com" },
        { fullName: "Fictional Contact", email: "d'vera@example.test" },
        mappingFor("salesforce", {}),
      ),
      { status: 409 },
    );
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("Dynamics pull retains a Dataverse OData continuation cursor", async () => {
  const original = globalThis.fetch;
  const base = "https://example.crm.dynamics.com";
  const cursor = '<cookie page="1" />';
  globalThis.fetch = ((url: URL) => {
    assert.equal(url.pathname, "/api/data/v9.2/contacts");
    assert.ok(url.searchParams.get("$select")?.includes("contactid"));
    return Promise.resolve(Response.json({
      value: [{
        contactid: "4f85e422-ccb4-4b2e-b1c9-98a08b183df0",
        firstname: "Fictional",
        lastname: "Contact",
        emailaddress1: "contact@example.test",
      }],
      "@odata.nextLink": base + "/api/data/v9.2/contacts?" +
        new URLSearchParams({ $skiptoken: cursor }),
    }));
  }) as typeof fetch;
  try {
    const result = await pullContacts(
      "dynamics",
      { ...token, base },
      mappingFor("dynamics", {}),
      cursor,
    );
    assert.equal(result.nextCursor, cursor);
    assert.equal(result.contacts[0].contact.fullName, "Fictional Contact");
  } finally {
    globalThis.fetch = original;
  }
});
