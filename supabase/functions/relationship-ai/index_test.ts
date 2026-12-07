import assert from "node:assert/strict";
import {
  availableSources,
  classifyResult,
  companyResult,
  complete,
  meetingResult,
  parseRequest,
  searchResult,
} from "./index.ts";

const endpoint = "https://example.test/functions/v1/relationship-ai";
const jsonRequest = (body: unknown) =>
  new Request(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

Deno.test("requires affirmative consent and protects company research from uploading private context", async () => {
  await assert.rejects(
    parseRequest(
      jsonRequest({ action: "company", company: "Demo Co", consent: "true" }),
    ),
    { status: 403 },
  );
  const result = await parseRequest(jsonRequest({
    action: "company",
    consent: true,
    company: "Demo Co",
    website: "example.test/private?key=value",
    transcript: "Fictional meeting",
    context: "Private notes",
  }));
  assert.deepEqual(result, {
    action: "company",
    language: "",
    data: { company: "Demo Co", hostname: "example.test" },
  });
});

Deno.test("rejects malformed, unsupported, and oversized text input", async () => {
  await assert.rejects(
    parseRequest(
      jsonRequest({
        action: "meeting",
        consent: true,
        context: "Only context",
      }),
    ),
    { status: 400 },
  );
  await assert.rejects(
    parseRequest(
      jsonRequest({
        action: "followup",
        consent: true,
        transcript: "x".repeat(60_001),
      }),
    ),
    { status: 413 },
  );
  await assert.rejects(
    parseRequest(
      jsonRequest({
        action: "followup",
        consent: true,
        language: "invalid!",
        context: "A note",
      }),
    ),
    { status: 400 },
  );
});

Deno.test("classification validates consent and forwards only the OCR text", async () => {
  await assert.rejects(
    parseRequest(jsonRequest({
      action: "classify",
      consent: false,
      ocrText: "Alice Example",
    })),
    { status: 403 },
  );
  const text = "林小文\nFictional Atlas Ltd\nlin@example.test";
  assert.deepEqual(
    await parseRequest(jsonRequest({
      action: "classify",
      consent: true,
      language: "zh",
      ocrText: ` ${text} `,
      cards: ["ignored image"],
      transcript: "ignored transcript",
    })),
    { action: "classify", language: "zh", data: { text } },
  );
  await assert.rejects(
    parseRequest(jsonRequest({
      action: "classify",
      consent: true,
      ocrText: " ",
    })),
    { status: 400 },
  );
  await assert.rejects(
    parseRequest(jsonRequest({
      action: "classify",
      consent: true,
      ocrText: "a".repeat(12_001),
    })),
    { status: 413 },
  );
});

Deno.test("search validates consent and selects the question without contact records", async () => {
  await assert.rejects(
    parseRequest(jsonRequest({
      action: "search",
      consent: "true",
      question: "Who did I meet in Brazil?",
    })),
    { status: 403 },
  );
  const text = "Who did I meet in Brazil?";
  assert.deepEqual(
    await parseRequest(jsonRequest({
      action: "search",
      consent: true,
      language: "en",
      question: text,
      contacts: [{ email: "secret@example.test" }],
      context: "ignored notes",
    })),
    { action: "search", language: "en", data: { text } },
  );
  await assert.rejects(
    parseRequest(jsonRequest({
      action: "search",
      consent: true,
      question: "a".repeat(1_001),
    })),
    { status: 413 },
  );
});

Deno.test("classification accepts literal complete fields and drops invented or incomplete contact details", () => {
  const card = [
    "林小文销售经理",
    "Fictional Atlas Company",
    "Ｍei＠atlas.example",
    "Mobile: +86 (755) 1234-5678 ext. 90",
    "https://atlas.example:8080/partners?ref=card",
    "办公室: ٠١٢٣٤٥٦٧٨",
  ].join("\n");
  assert.deepEqual(
    classifyResult({
      fullName: "林小文",
      company: "Fictional Atlas Company",
      jobTitle: "销售经理",
      country: "China",
      email: "Mei@atlas.example",
      mobilePhone: "+86 (755) 1234-5678 ext. 90",
      officePhone: "٠١٢٣٤٥٦٧٨",
      website: "https://atlas.example:8080/partners?ref=card",
      ignored: "Fictional Atlas Company",
    }, card),
    {
      fullName: "林小文",
      company: "Fictional Atlas Company",
      jobTitle: "销售经理",
      email: "Mei@atlas.example",
      mobilePhone: "+86 (755) 1234-5678 ext. 90",
      officePhone: "٠١٢٣٤٥٦٧٨",
      website: "https://atlas.example:8080/partners?ref=card",
    },
  );
  assert.deepEqual(
    classifyResult(
      {
        fullName: "lice",
        email: "alice@example.test",
        website: "example.test",
        linkedin: "https://linkedin.com/in/alice",
        mobilePhone: "(555) 123-4567",
        officePhone: "+1 (555) 123-4567",
        whatsapp: "+1 (555) 123-4567 ext. 1",
      },
      "Alice Example\nmalice@example.test\nhttps://linkedin.com/in/alice-example\n+1 (555) 123-4567 ext. 10",
    ),
    {},
  );
  assert.deepEqual(
    classifyResult({
      email: "alice@example.test",
      website: "www.example.test",
    }, "小alice@example.test\nhttps://www.example.test/team"),
    {},
  );
});

Deno.test("search accepts grounded filter values while retaining interpreted intent controls", () => {
  const result = searchResult(
    {
      filters: [
        { field: "country", value: "BRAZIL" },
        { field: "country", value: "France" },
        { field: "company", value: "Ada" },
        { field: "event", value: "金融科技节" },
        { field: "productInterest", value: "Android POS" },
        { field: "unsupported", value: "Android POS" },
      ],
      region: "latin-america",
      requiresOpportunity: true,
      daysSinceContact: 90,
    },
    "Find Latin American opportunities for Ａｎｄｒｏｉｄ POS in Brazil, Canada and在金融科技节上，未联系了三个月",
  );
  assert.deepEqual(result, {
    filters: [
      { field: "country", value: "BRAZIL" },
      { field: "event", value: "金融科技节" },
      { field: "productInterest", value: "Android POS" },
    ],
    region: "latin-america",
    requiresOpportunity: true,
    daysSinceContact: 90,
  });
});

Deno.test("classify and search provider requests constrain output without translation or database access", async () => {
  const originalFetch = globalThis.fetch;
  const submitted: Record<string, unknown>[] = [];
  const results = [
    { email: "lin@example.test", website: "example.test", fullName: "林小文" },
    {
      filters: [{ field: "country", value: "Brazil" }, {
        field: "country",
        value: "Canada",
      }],
    },
  ];
  globalThis.fetch = (input, init) => {
    assert.equal(input, "https://api.openai.com/v1/responses");
    assert.equal(typeof init?.body, "string");
    submitted.push(JSON.parse(init!.body as string));
    const content = [{
      type: "output_text",
      text: JSON.stringify(results.shift()),
    }];
    return Promise.resolve(
      Response.json({
        status: "completed",
        output: [{ type: "message", content }],
      }),
    );
  };
  try {
    const signal = new AbortController().signal;
    assert.deepEqual(
      await complete(
        {
          action: "classify",
          language: "zh",
          data: { text: "林小文\nlin@example.test" },
        },
        "fixture-key",
        signal,
      ),
      { fullName: "林小文", email: "lin@example.test" },
    );
    assert.deepEqual(
      await complete(
        {
          action: "search",
          language: "zh",
          data: { text: "Who did I meet in Brazil?" },
        },
        "fixture-key",
        signal,
      ),
      {
        filters: [{ field: "country", value: "Brazil" }],
        region: "",
        requiresOpportunity: false,
        daysSinceContact: 0,
      },
    );
    assert.deepEqual(
      submitted.map((item) => JSON.parse(item.input as string)),
      [
        { text: "林小文\nlin@example.test" },
        { text: "Who did I meet in Brazil?" },
      ],
    );
    for (const item of submitted) {
      assert.equal(item.store, false);
      assert.equal(item.tools, undefined);
      assert.doesNotMatch(
        String(item.instructions),
        /Write the response in language/,
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("validates multipart audio, size and consent before provider upload", async () => {
  const form = new FormData();
  form.set("action", "transcribe");
  form.set("consent", "false");
  form.set("audio", new File(["0000ftyp00"], "meeting.m4a"));
  const request = () => new Request(endpoint, { method: "POST", body: form });
  await assert.rejects(parseRequest(request()), { status: 403 });
  form.set("consent", "true");
  form.set("language", "zh");
  const audio = await parseRequest(request());
  assert.equal(audio.action, "transcribe");
  assert.ok(
    "audio" in audio && audio.extension === "m4a" && audio.language === "zh",
  );
  form.set("audio", new File(["not audio"], "meeting.m4a"));
  await assert.rejects(parseRequest(request()), { status: 400 });
});

Deno.test("excludes company claims whose only links are absent from verified provider search metadata", () => {
  const retrievedAt = "2026-12-07T00:00:00.000Z";
  const sources = availableSources({
    output: [{
      type: "web_search_call",
      action: {
        sources: [{ type: "url", url: "https://example.test/about#top" }],
      },
    }, {
      type: "message",
      content: [{
        type: "output_text",
        annotations: [
          {
            type: "url_citation",
            url: "https://example.test/about",
            title: "About Demo Co",
          },
          { type: "url_citation", url: "javascript:invalid" },
        ],
      }],
    }],
  }, retrievedAt);
  const expected = "https://example.test/about";
  const company = companyResult({
    overview: { value: "Payment devices", urls: [expected] },
    size: { value: "10,000 employees", urls: ["https://fabricated.test/"] },
    linkedin: {
      value: "https://sub.linkedin.com.example.test/",
      urls: [expected],
    },
    products: [{ value: "POS terminal", urls: [expected] }, {
      value: "Undocumented",
      urls: ["https://other.test/"],
    }],
    opportunities: ["Potential local distribution discussion"],
  }, sources);
  assert.equal(company.overview, "Payment devices");
  assert.equal(company.size, "");
  assert.equal(company.linkedin, "");
  assert.deepEqual(company.products, ["POS terminal"]);
  assert.deepEqual(company.sources, [{
    retrievedAt,
    title: "About Demo Co",
    url: expected,
  }]);
  assert.deepEqual(company.references, [{
    field: "overview",
    index: null,
    urls: [expected],
  }, { field: "products", index: 0, urls: [expected] }]);
});

Deno.test("exposes only actual ISO meeting deadlines and drops blank actions", () => {
  const result = meetingResult({
    summary: "Details",
    actions: [
      { item: "Sample", owner: "Ria", dueDate: "2026-12-08" },
      { item: "Send a quote", owner: "", dueDate: "2026-02-31" },
      { item: "", owner: "Ria", dueDate: "2026-12-09" },
    ],
  });
  assert.deepEqual(result.actions, [{
    item: "Sample",
    owner: "Ria",
    dueDate: "2026-12-08",
  }, { item: "Send a quote", owner: "", dueDate: "" }]);
});
