# Relationship AI Edge Function

Deploy the Supabase migrations before
`supabase functions deploy relationship-ai`. Add the `OPENAI_API_KEY` secret in
the Supabase project. The function uses `gpt-5-mini` for text and company
research and `gpt-transcribe` for audio. Set `OPENAI_RELATIONSHIP_MODEL`,
`OPENAI_COMPANY_MODEL`, or `OPENAI_TRANSCRIPTION_MODEL` to select another
compatible OpenAI model. The company model must support Responses API Structured
Outputs and web search. The other text actions require Responses API Structured
Outputs. The transcription model must return JSON with a `text` field.
[OpenAI models](https://developers.openai.com/api/docs/models)

Each request requires a signed-in Supabase user and a fresh affirmative consent
flag. The function sends only the fields for the chosen action to OpenAI. It
requests `store: false` for Responses API calls. Review the provider's retention
terms for your project before processing confidential materials.
[OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)

## Request and response

All actions use `POST /functions/v1/relationship-ai` and return
`{ "result": ... }`. Errors include an HTTP status and `{ "error": "..." }`.

| Action       | Required fields                                                                          | Result fields                                                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `company`    | JSON `action`, `consent: true`, `company` and optional `website`                         | `overview`, `headquarters`, `industry`, `products`, `size`, `officialWebsite`, `linkedin`, `news`, `opportunities`, `sources`, `references` |
| `meeting`    | JSON `action`, `consent: true`, `transcript` and optional `context`                      | `summary`, `highlights`, `requirements`, `opportunities`, `actions` with `item`, `owner`, `dueDate`                                         |
| `followup`   | JSON `action`, `consent: true` and `context` or `transcript`                             | `subject`, `body`                                                                                                                           |
| `classify`   | JSON `action`, `consent: true`, `ocrText`                                                | Suggested card fields keyed by contact field name, for example `fullName`, `company` and `email`                                            |
| `search`     | JSON `action`, `consent: true`, `question`                                               | `filters` with `field` and `value`, `region`, `requiresOpportunity` and `daysSinceContact`                                                  |
| `transcribe` | Multipart `action=transcribe`, `consent=true`, `audio`; optional `language` such as `zh` | `transcript`                                                                                                                                |

Text actions accept an optional `language` such as `en` or `zh`. Transcripts can
contain up to 60,000 characters and context up to 12,000 characters. Uploaded
audio can be up to 16 MiB in M4A, MP3, WAV, MP4, Ogg, FLAC or WebM. Use the
original meeting language or omit `language` for detection.
[OpenAI transcription API](https://developers.openai.com/api/docs/guides/speech-to-text)

Company research sends the name and optional website hostname. Each returned
factual field or list item has one or more `references` with the field name, an
array index or `null` for scalar fields, and the source URLs. The corresponding
records in `sources` hold the URLs, titles and retrieval timestamps. Show a
clickable source adjacent to the associated fact and label `opportunities` as AI
assessments.
[OpenAI web search citations](https://developers.openai.com/api/docs/guides/tools-web-search)

Classification sends up to 12,000 characters of OCR text. Suggested values must
appear in the OCR evidence after Unicode compatibility and whitespace
normalization. Phone numbers, email addresses and website URLs must have
complete token boundaries. The mobile app marks suggestions for review before
saving.

Search sends only the question, up to 1,000 characters. Filter values must be
grounded in the question. The mobile app applies the returned conditions
together to the local address book. The `region` field supports `latin-america`,
and `daysSinceContact` represents the age of the latest recorded interaction.
Search plans can express combinations of names, companies, locations,
industries, product interests, events, customer types, job titles, tags and
groups.

## Verification and cost

Run `deno test --allow-env --deny-net index_test.ts` from this directory once
dependencies are cached. The tests cover consent, request size and shape,
supported audio signatures, research provenance, classification and search input
boundaries, and deadline validation. After deployment, use a fictional business
card, a fictional business meeting recording and a public company profile to
verify provider and authentication settings before processing customer data.

At rates checked on December 7, 2026, 100 company profiles cost about $2.70 at
two searches, 15,000 input tokens and 1,500 output tokens per profile. One
hundred meeting summaries cost about $0.38 at 7,000 input and 1,000 output
tokens each. Ten hours of transcription cost $2.70. These estimates exclude
Supabase hosting and vary with actual usage.
[OpenAI API pricing](https://developers.openai.com/api/docs/pricing) ·
[GPT-5 mini pricing](https://developers.openai.com/api/docs/models/gpt-5-mini) ·
[GPT-Transcribe pricing](https://developers.openai.com/api/docs/models/gpt-transcribe)
