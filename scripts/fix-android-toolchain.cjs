const fs = require('node:fs');
const path = require('node:path');

const reactNative = require.resolve('react-native/package.json');
const plugin = require.resolve('@react-native/gradle-plugin/package.json', { paths: [path.dirname(reactNative)] });
const settings = path.join(path.dirname(plugin), 'settings.gradle.kts');
const source = fs.readFileSync(settings, 'utf8');
// React Native 0.85 ships Foojay 0.5, which references a removed Gradle 9 vendor enum.
const before = 'id("org.gradle.toolchains.foojay-resolver-convention").version("0.5.0")';
const after = 'id("org.gradle.toolchains.foojay-resolver-convention").version("1.0.0")';
if (source.includes(before)) fs.writeFileSync(settings, source.replace(before, after));
