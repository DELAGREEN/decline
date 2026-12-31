plugins {
	// Android Gradle Plugin. Only needed for the Android Studio / Gradle
	// build; scripts/build-apk.sh builds the same sources with the SDK
	// build-tools directly (no Gradle, no network).
	id("com.android.application") version "8.7.3" apply false
}
