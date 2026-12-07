# CardAtlas

CardAtlas is a mobile address book for business cards, relationships, and sales follow-ups. It uses React Native and Expo, with Android first. A device can scan supported scripts and manage contacts offline. Supabase, external OCR, AI, and CRM connections are optional.

## Run locally

Use Node.js 22.13 or newer. The lockfile pins Expo 56.0.24, React Native 0.85.3, React 19.2.3, and Expo’s compatible native module versions. Native builds include SQLCipher and the CardAtlas scanner. [Expo SDK compatibility](https://docs.expo.dev/versions/v56.0.0/)

1. Open this folder in a terminal and run `npm ci`.
2. Leave the local environment blank for offline use, or copy `.env.example` to `.env` before building to enable Supabase configuration.
3. Follow the Android or iOS build steps. Run `npm start` to connect a development build to Metro.
4. Use **Home → Load fictional contacts** to populate an empty address book. For actual scans, copy the fictional PNG cards from `modules/card-atlas-scanner/fixtures/` to the device gallery. The fixture directory includes expected fields.

### Android

Install Android Studio, Android SDK Platform 36, platform-tools, and the build tools, NDK, and CMake versions requested by Gradle. Set `ANDROID_HOME` to the SDK path and use a supported JDK. Android Studio’s JDK 21 is suitable for invoking Gradle. The repository’s npm postinstall step updates the React Native 0.85 Foojay plugin to the Gradle 9 compatible version. [React Native toolchain issue](https://github.com/react/react-native/issues/55781)

In PowerShell, set the SDK and Java paths for your machine. The template pin keeps native generation on SDK 56.

```powershell
npm ci
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
npx expo prebuild --platform android --template expo-template-bare-minimum@56.0.38
npm run android
```

For a debug APK, enter `android` and run `.\gradlew.bat :app:assembleDebug`. The output is `android/app/build/outputs/apk/debug/app-debug.apk`. Install it on an emulator or test device with `adb install -r app-debug.apk` using the actual output path, then run Metro from the project root.

On Windows, if an ADB-connected debugger cannot reach Metro on `localhost:8081`, run `adb reverse tcp:8081 tcp:8081` and start Metro with `node --dns-result-order=ipv4first .\node_modules\expo\bin\cli start --dev-client --localhost`.

For a standalone internal APK with the JS bundle embedded, run `npx eas-cli@latest build:configure` in your Expo account and then `npx eas-cli@latest build --platform android --profile preview`. The production profile generates an Android App Bundle for Play submission. Configure your own app ID and signing credentials before distributing builds. [Expo APK build instructions](https://docs.expo.dev/build-reference/apk/)

### iOS

Use a Mac with Xcode compatible with Expo SDK 56 and CocoaPods. Run `npm ci` and `npx expo prebuild --platform ios --template expo-template-bare-minimum@56.0.38`. Run `npm run ios` for the simulator or `npx expo run:ios --device` for a signed development build on a device. Use a physical device to test the camera and Face ID. Use the production profile and your Apple signing credentials for App Store builds. Review the distribution requirements for the encryption used in the app. [Expo iOS builds](https://docs.expo.dev/build/setup/)

## Using the app

- **Scan** takes a camera photo, imports from the gallery, or queues a camera or gallery batch for one-card-at-a-time review. Add a reverse side from the camera or gallery. On supported native builds, the scanner attempts perspective correction and reads text and QR payloads. CardAtlas retains the original and the enhanced copy when available. Review flagged fields before saving.
- **Contacts** has full-text matching, combined filters, groups, tags, favorites, recent sorting and duplicate review. Merge retains conflicting field values, images, and history. Selected groups are exported by applying the group filter and choosing **Export shown**.
- **Profile** imports supported CSV, vCard and XLSX files from other contact tools. The Google Contacts and Outlook CSV profiles are designed for manual import. You can select a contact from the phone’s address book or save an individual CardAtlas contact to it. Standard contact files contain the supported fields but leave card images in CardAtlas. Import previews skip duplicates and unmapped rows with no name or company.
- **Pipeline** records opportunities, activities, meeting transcripts, quotation references, deal values and follow-up dates. You can add custom stages, schedule private reminders for 9 AM local time, and create a calendar event. **Home** charts the current device’s contacts and deals and draws a local country-level map.
- **Ask your address book** supports common plain-language filters offline. The optional AI interpreter sends only the question to OpenAI, then evaluates the filters on the device. Company research displays dated source links alongside the findings. Meeting summaries, transcription and email drafts each ask before sharing content with a provider. An email draft opens in the user’s email app for review and sending.

### OCR language coverage

Android bundles Google ML Kit Latin, Chinese, Japanese, and Korean models. Latin covers English, Spanish, Portuguese, French, Turkish and Indonesian. The Chinese model supports both Simplified and Traditional scripts. Select multiple scripts for mixed-language cards. iOS uses Apple Vision and the languages exposed by that device and OS version. For Russian and Arabic on Android, choose the optional consent-gated Google Cloud Vision fallback or type the fields manually. Optional OpenAI classification suggests blank field values only when the value occurs in the supplied OCR text. [ML Kit supported languages](https://developers.google.com/ml-kit/vision/text-recognition/v2/languages)

## Supabase and provider setup

1. Install the Supabase CLI and create or choose a Supabase project. Run `supabase login`, `supabase link --project-ref YOUR_PROJECT_REF`, and `supabase db push` here.
2. Put that project’s HTTPS URL and its `sb_publishable_…` key in the two `EXPO_PUBLIC_` variables. The database enforces row-level access. Keep Supabase secret keys and all provider credentials in server secrets.
3. Add `cardatlas://auth/callback` to Supabase’s auth redirect allowlist. For email sign-in, configure SMTP and use `{{ .Token }}` in the OTP email template. Configure Google OAuth and Apple web OAuth in Supabase, registering the Supabase HTTPS auth callback URL with each provider.
4. To enable external features, set the relevant secrets and deploy the functions with `supabase functions deploy recognize-card`, `supabase functions deploy relationship-ai`, and `supabase functions deploy crm-integration`. The config allows the CRM callback to receive OAuth redirects. The function itself verifies authentication for all data operations and validates single-use state at the callback.
5. Rebuild the app after changing its public environment values. For a cloud EAS build, set the two public variables in the EAS environment used by that profile. Sign in from **Profile** and enable sync for the account intended to receive that device’s contacts and images.

See [database and workspace setup](supabase/README.md), [company and meeting AI](supabase/functions/relationship-ai/README.md), and [CRM OAuth, provider scopes, and mappings](supabase/functions/crm-integration/README.md). The CRM integrations use manual push and pull through provider APIs and do not run automatic background replication. [Supabase native OAuth](https://supabase.com/docs/guides/auth/native-mobile-deep-linking)

## Data and privacy

- Contact records and credentials are stored in encrypted SQLite. Card originals and enhanced files use AES-GCM with a device-specific key. Enabling biometric lock gates local access. App exports and capture/recording workflows use temporary device files.
- Personal sync copies notes, tags, records and original images to restricted cloud storage. The saved cursor and optimistic versions prevent newer edits from being silently overwritten. Conflicts can keep either side or merge values. Your local address book remains available while offline, and sync resumes while the app is active. A local address book can be linked to one personal cloud account.
- Teams use server-enforced owner, editor and viewer roles. Owners grant and revoke access by account UUID, assign ownership and review the audit log. Team editors can scan into the device address book and share a contact, card images and notes with an authorized workspace. Team editing requires an internet connection.
- Device retention can delete **Closed or inactive** contacts after 90, 180 or 365 days with no changes. It is disabled by default. Personal cloud deletion creates versioned tombstones and removes the private image objects for that account. On-device erase and cloud erase are separate Profile actions. Review those settings before handing a device or cloud workspace to another person.
- Use **Profile → Encrypted backup** to create a portable, passphrase-protected copy of your local contacts, activities and original and enhanced card images. Store the backup and passphrase securely. Select **Restore backup** and enter the same passphrase on a new installation. Restore merges records with matching internal IDs and preserves existing values and photos when both versions contain them. The current backup format supports a 1 GiB archive and a 16 MiB contact manifest.
- Review date handling and language support on target devices, company verification needs, provider terms, retention practices, and privacy notices before an organizational release.

## Operating costs

The offline app requires no server and no OCR or AI charges. As of December 7, 2026, Supabase’s Free plan includes 1 GB of file storage and Pro starts at US$25 per month. As an example, 5,000 retained images averaging 1 MB use about 5 GB before backups. Cloud Vision document text detection includes the first 1,000 units per month, then starts at US$1.50 per 1,000 units. [Supabase pricing](https://supabase.com/pricing) [Google Cloud Vision pricing](https://cloud.google.com/vision/pricing)

Illustrative OpenAI usage is about US$2.70 for 100 company profiles using two web searches each, US$0.38 for 100 text meeting summaries, and US$2.70 for 10 transcription hours at the rates and assumptions in the function README. Token lengths and web searches affect charges. Configure provider-side budgets in addition to the backend’s per-user and per-project request quotas. [OpenAI API pricing](https://developers.openai.com/api/docs/pricing)

## Verification and release

```sh
npm ci
npm test
npm run typecheck
npm run expo:check
npm audit --omit=dev
npx expo export --platform all --output-dir dist-bundles
supabase start
supabase test db
```

The Node tests cover persistence with SQLite across restarts, extraction from multilingual OCR text, duplicates, CSV/XLSX/vCard exports, conflict recovery and cursor handling. The backend suite covers unauthorized access and team revocation, versioned writes, storage ownership, and request quotas. Use Docker and the Supabase CLI for the complete local backend environment. The function READMEs list their Deno test commands.

The Windows smoke test built an x86_64 debug APK and ran it on an Android 16 emulator. The app recognized the English gallery fixture, saved its original and enhanced images, and reopened the contact with both images after an airplane-mode restart. File headers confirmed encrypted storage for the SQLite database and both images. Offline OCR on the Simplified Chinese fixture returned the exact name and title and flagged a company name containing one Traditional-character substitution for review. Android and iOS JavaScript bundle exports passed.

Use the [native fixture checklist](modules/card-atlas-scanner/README.md) for camera, QR, crop, and multilingual accuracy on supported Android and iOS hardware. Verify production provider credentials against dedicated sandbox accounts before enabling live transfers. No credentials or deployed project are bundled.

The world map uses public-domain Natural Earth geometry. [World Atlas](https://github.com/topojson/world-atlas)
