plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.bingwa.executor"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.bingwa.executor"
        minSdk = 26
        targetSdk = 35
        versionCode = 22
        versionName = "0.4.5"
        // The platform address is compiled in so sellers never see or type a URL.
        // Override for a different server with -PbingwaServerUrl=https://…
        val platformUrl = ((project.findProperty("bingwaServerUrl") as String?)
            ?: System.getenv("BINGWA_SERVER_URL")
            ?: "").trim().trimEnd('/')
        buildConfigField("String", "PLATFORM_URL", "\"$platformUrl\"")
    }

    buildFeatures { buildConfig = true }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    implementation("androidx.core:core-ktx:1.13.1")
}
