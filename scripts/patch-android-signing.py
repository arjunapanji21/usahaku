#!/usr/bin/env python3
"""Patch the Tauri-generated Android Gradle file for release signing.

Tauri v2 has no TAURI_ANDROID_* signing env vars. Signing is configured the
standard Android way: a keystore.properties file (never committed) read by
app/build.gradle.kts. This script is idempotent and fails loudly if the
generated file does not have the expected shape.
"""
import pathlib, re, sys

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
            keyAlias = keystoreProperties["keyAlias"] as String? ?: ""
            keyPassword = keystoreProperties["keyPassword"] as String? ?: ""
            storeFile = file(keystoreProperties["storeFile"] as String? ?: "")
            storePassword = keystoreProperties["storePassword"] as String? ?: ""
        }
    }
'''
if 'create("release")' not in text:
    if "android {" not in text:
        sys.exit("unexpected build.gradle.kts: no android block")
    text = text.replace("android {", "android {" + signing, 1)
# Template Tauri: plugins{} dulu, lalu import + val keystoreProperties.
# Statement sebelum plugins{} membuat import sesudahnya invalid, jadi
# header (bila belum ada) disisipkan SETELAH blok plugins, bukan di atas.
# dedupe import yang mungkin dobel dari patch sebelumnya/template
seen=set(); dedup=[]
for l in text.splitlines(True):
    if l.strip() in ("import java.util.Properties","import java.io.FileInputStream"):
        if l.strip() in seen: continue
        seen.add(l.strip())
    dedup.append(l)
text=''.join(dedup)
if not re.search(r"keystoreProperties\s*=", text):
    m=re.search(r"plugins\s*\{",text)
    if not m: sys.exit("unexpected build.gradle.kts: no plugins block")
    depth=0; i=m.end()-1
    while i < len(text):
        if text[i]=="{": depth+=1
        elif text[i]=="}":
            depth-=1
            if depth==0: break
        i+=1
    hdr=header
    for imp in ("import java.io.FileInputStream\n","import java.util.Properties\n"):
        if imp.strip() in seen: hdr=hdr.replace(imp,"")
    text=text[:i+1]+"\n\n"+hdr+text[i+1:]
# point the release build type at the signing config
if not has_signing_config:
    if 'getByName("release") {' not in text:
        sys.exit('unexpected build.gradle.kts: no getByName("release") build type '
                 "(release signing would silently not apply)")
    text = text.replace('getByName("release") {',
                        'getByName("release") {\n            signingConfig = signingConfigs.getByName("release")', 1)
# Template kadang memberi targetSdk sebagai String? (properties) padahal
# compileSdk/targetSdk butuh Int di build release.
text=re.sub(r"compileSdk\s*=\s*targetSdk\b(?!\?)","compileSdk = targetSdk?.toString()?.toIntOrNull() ?: 35",text)
text=re.sub(r"(?m)^(\s*)targetSdk\s*=\s*targetSdk\s*$",r"\1targetSdk = targetSdk?.toString()?.toIntOrNull() ?: 35",text)
gradle.write_text(text)
print("patched", gradle)
