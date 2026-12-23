package app.pantopus.android.data.auth

/**
 * Sign-out's clean-up of what this phone keeps for the account besides its tokens. The screens keep some of it, and the
 * data layer can't see them, so the app does it (`AccountDeviceData`).
 */
interface AccountDeviceCleanup {
    /** Never throws. */
    suspend fun clear()
}
