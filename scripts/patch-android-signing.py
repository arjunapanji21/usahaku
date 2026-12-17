#!/usr/bin/env python3
"""Patch the Tauri-generated Android Gradle file for release signing.

Tauri v2 has no TAURI_ANDROID_* signing env vars. Signing is configured the
standard Android way: a keystore.properties file (never committed) read by
app/build.gradle.kts. This script is idempotent and fails loudly if the
generated file does not have the expected shape.
"""
import pathlib, sys

gradle = pathlib.Path("src-tauri/gen/android/app/build.gradle.kts")
if not gradle.exists():
    sys.exit(f"not found: {gradle} (run `npm run tauri android init` first)")
text = gradle.read_text()
if "keystore.properties" in text:
    print("already patched"); sys.exit(0)

header = '''import java.io.FileInputStream
import java.util.Properties

val keystorePropertiesFile = rootProject.file("keystore.properties")
val keystoreProperties = Properties()
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(FileInputStream(keystorePropertiesFile))
}

'''
signing = '''
    signingConfigs {
        create("release") {
            keyAlias = keystoreProperties["keyAlias"] as String
            keyPassword = keystoreProperties["keyPassword"] as String
            storeFile = file(keystoreProperties["storeFile"] as String)
            storePassword = keystoreProperties["storePassword"] as String
        }
    }
'''
if "android {" not in text:
    sys.exit("unexpected build.gradle.kts: no android block")
text = header + text
text = text.replace("android {", "android {" + signing, 1)
# point the release build type at the signing config
if 'getByName("release")' in text and "signingConfig" not in text:
    text = text.replace('getByName("release") {',
                        'getByName("release") {\n            signingConfig = signingConfigs.getByName("release")', 1)
gradle.write_text(text)
print("patched", gradle)
