# Native card scanning

CardAtlas uses a local Expo module on Android and iOS. Android bundles ML Kit text models for Latin, Chinese, Japanese, and Korean scripts and the QR model. Those models are included in the build and can process card images on first launch in airplane mode. Google documents the supported languages and the behavior of its bundled models. [ML Kit language support](https://developers.google.com/ml-kit/vision/text-recognition/v2/languages) · [Bundled ML Kit models](https://developers.google.com/ml-kit/tips/installation-paths)

iOS uses Vision and selects the requested languages from the installed Vision revision's supported list. Android's bundled recognizers cover Latin-script languages, Simplified and Traditional Chinese, Japanese, and Korean. Native accuracy for every prioritized language, including Arabic and Russian, requires device testing and may require a configured fallback. [Apple Vision text recognition](https://developer.apple.com/documentation/vision/vnrecognizetextrequest)

The JavaScript bridge returns original OCR lines and their native confidence values along with QR payload strings. The app can preserve the original photo and pass the optional enhanced copy to recognition. Both platforms correct camera orientation and apply perspective correction when the image contains a dominant card-shaped boundary. Android estimates the boundary from connected edges in a downscaled copy. iOS uses Vision rectangle detection. If there is no confident boundary, the app can recognize the original photo. Native OCR and enhancement run on local images.

## Validation on devices

Use a preview or development build with the local module linked. Test at least one physical Android device and one physical iPhone. Start in airplane mode before opening the app for the first time.

The [fixtures folder](fixtures/) includes five tilted gallery images of fictional cards. Use the [expected fields](fixtures/expected.csv) to score recognition. The East Asian cards include Latin-script email addresses and websites to exercise mixed-script recognition.

1. Capture a fictional Latin-script card and import the same card from the gallery. Repeat with Simplified Chinese, Traditional Chinese, Japanese, and Korean and choose the corresponding detector. Include bilingual cards and compare all extracted fields against a transcribed reference.
2. Capture a card from an angle over a high-contrast background and check that the correction places all four sides inside the enhanced view. Repeat with a partially occluded card and a card photographed close to the frame edge. Check that the original remains available in each case.
3. Import an image with a known QR payload, including plain text and a vCard. Check that the decoded value matches its source exactly.
4. Scan front and back together, import more than one card, correct fields before saving, then force-close and reopen the app in airplane mode. Check that the saved cards and original photos still open.
5. Run low-light, 90°/180°, small-text, textured-background, and low-contrast cases. For each sample record script, device, OS, image conditions, ground-truth value, extracted value, and whether the review screen signals uncertainty. Calculate per-field exact-match rate from the ground-truth fields present on the cards. Keep Arabic and Russian fallback results separate from the bundled model results.

The Android boundary detector also has JVM unit tests that cover a tilted quadrilateral and reject blank, partially framed, and round subjects. From the generated Android project run `./gradlew :card-atlas-scanner:testDebugUnitTest`, using `gradlew.bat` on Windows.
