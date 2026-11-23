plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.bingwa.web"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.bingwa.web"
        minSdk = 26
        targetSdk = 35
        versionCode = 3
        versionName = "0.1.2"
        // The store address is compiled in so the app opens straight into the site.
        // A build without it keeps the address bar for local testing.
        val platformUrl = ((project.findProperty("bingwaServerUrl") as String?)
            ?: System.getenv("BINGWA_SERVER_URL")
            ?: "").trim().trimEnd('/')
        buildConfigField("String", "PLATFORM_URL", "\"$platformUrl\"")
    }

    buildFeatures { buildConfig = true }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
