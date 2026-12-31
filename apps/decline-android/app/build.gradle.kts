plugins {
	id("com.android.application")
}

android {
	namespace = "bot.decline.app"
	compileSdk = 36

	defaultConfig {
		applicationId = "bot.decline.app"
		minSdk = 26
		targetSdk = 36
		versionCode = 1
		versionName = "0.1.0"
	}

	buildTypes {
		release {
			isMinifyEnabled = false
		}
	}

	compileOptions {
		sourceCompatibility = JavaVersion.VERSION_17
		targetCompatibility = JavaVersion.VERSION_17
	}
}

dependencies {
	// Bundled into the repo so the Gradle-free build (scripts/build-apk.sh)
	// works offline; the QR scanner decodes with it.
	implementation(files("libs/zxing-core-3.5.3.jar"))
}
