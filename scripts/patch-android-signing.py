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
# Idempoten per-bagian: patch parsial (signingConfigs masuk tapi build type
# release belum menunjuknya, atau sebaliknya) harus dilengkapi, bukan
# dianggap selesai — kalau tidak, release APK diam-diam tidak bertanda tangan.
has_props = "keystore.properties" in text
has_signing_config = 'signingConfigs.getByName("release")' in text
if has_props and has_signing_config:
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
if 'create("release")' not in text:
    if "android {" not in text:
        sys.exit("unexpected build.gradle.kts: no android block")
    text = text.replace("android {", "android {" + signing, 1)
# Imports Kotlin DSL wajib di baris paling atas, sebelum plugins{}.
# Template Tauri bisa sudah memuat import ini di posisi tidak valid
# (di dalam/setelah blok) -> hapus semua, pasang ulang di atas.
lines=[l for l in text.splitlines(True) if l.strip() not in ("import java.util.Properties","import java.io.FileInputStream")]
text=''.join(lines)
if "val keystoreProperties" in text:
    text="import java.io.FileInputStream\nimport java.util.Properties\n\n"+text
else:
    text=header+text
# point the release build type at the signing config
if not has_signing_config:
    if 'getByName("release") {' not in text:
        sys.exit('unexpected build.gradle.kts: no getByName("release") build type '
                 "(release signing would silently not apply)")
    text = text.replace('getByName("release") {',
                        'getByName("release") {\n            signingConfig = signingConfigs.getByName("release")', 1)
gradle.write_text(text)
print("patched", gradle)
