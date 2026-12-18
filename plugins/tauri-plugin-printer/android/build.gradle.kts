import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    // Must match PLUGIN_IDENTIFIER in ../src/lib.rs and the Kotlin package.
    namespace = "com.lunakeras.usahaku.printer"
    // 34 = the platform installed by .github/workflows/android.yml.
    // BLUETOOTH_CONNECT (API 31) and everything else used here compile
    // against 34; runtime guards handle older devices.
    compileSdk = 34

    defaultConfig {
        // Matches bundle.android.minSdkVersion in src-tauri/tauri.conf.json.
        minSdk = 24

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        consumerProguardFiles("consumer-rules.pro")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

dependencies {
    // Only the Tauri Android API. The plugin code deliberately uses
    // android.* platform APIs + org.json (platform) so no extra
    // AndroidX dependency can break the offline/low-end build.
    implementation(project(":tauri-android"))
}
