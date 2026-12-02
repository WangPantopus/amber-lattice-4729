@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling._shared

import android.content.Context
import android.content.SharedPreferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.preferencesDataStore
import app.pantopus.android.core.security.EncryptedPrefsRecovery
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import timber.log.Timber
import javax.inject.Inject
import javax.inject.Singleton

private const val LEGACY_STORE_NAME = "calendarly_manage_tokens"
private const val SECURE_PREFS_FILE = "secure_calendarly_manage_tokens"
private const val KEY_PREFIX = "manage_token."
private const val MIGRATED = "v2_migrated"

// The plain DataStore that held the tokens before: read once to move them into the encrypted file, then emptied.
private val Context.legacyManageTokenDataStore by preferencesDataStore(name = LEGACY_STORE_NAME)

/**
 * Persists the one-time `manageToken` returned by a public booking create,
 * keyed by booking id. It is the invitee's only handle for
 * manage/reschedule/cancel/.ics, so A6 saves it the moment a booking is
 * confirmed and A7/A6 read it back on the manage surfaces.
 *
 * Kept in `EncryptedSharedPreferences` ([EncryptedPrefsRecovery], as
 * `data/auth/TokenStorage` keeps the sign-in), never in a backup or a
 * device transfer (`res/xml/backup_rules.xml`, `data_extraction_rules.xml`).
 * Tokens an earlier build kept in a plain DataStore move here the first time
 * the store is opened, so every saved booking stays manageable.
 */
@Singleton
class ManageTokenStore
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
    ) {
        /** Bumped on every write, so [manageToken] reads again. */
        private val revision = MutableStateFlow(0L)
        private val openLock = Mutex()

        @Volatile
        private var opened: SharedPreferences? = null

        /** Observe the stored manage token for [bookingId] (null if none, or if this phone can't read the store). */
        fun manageToken(bookingId: String): Flow<String?> =
            revision
                .map {
                    runCatching { prefs().getString(key(bookingId), null) }
                        .onFailure { Timber.w(it, "Couldn't read a booking's manage link on this phone") }
                        .getOrNull()
                }.flowOn(Dispatchers.IO)

        /** Persist the one-time manage token for [bookingId]. */
        suspend fun save(
            bookingId: String,
            token: String,
        ) {
            write { putString(key(bookingId), token) }
        }

        /** Forget the token for [bookingId] (e.g. after a cancel). */
        suspend fun clear(bookingId: String) {
            write { remove(key(bookingId)) }
        }

        /** A failed write never fails the booking: the confirmation still shows its manage link. */
        private suspend fun write(change: SharedPreferences.Editor.() -> Unit) {
            withContext(Dispatchers.IO) {
                runCatching { prefs().edit().also { it.change() }.commit() }
                    .onFailure { Timber.w(it, "Couldn't keep a booking's manage link on this phone") }
            }
            revision.update { it + 1 }
        }

        private suspend fun prefs(): SharedPreferences {
            opened?.let { return it }
            return openLock.withLock {
                opened?.let { return@withLock it }
                val secure = EncryptedPrefsRecovery.open(context, SECURE_PREFS_FILE)
                moveLegacyTokens(secure)
                opened = secure
                secure
            }
        }

        /**
         * Copies the plain store's tokens in, then empties it; done once. A plain store that can't be read now is
         * tried again the next time the app opens this store, so no token is left behind.
         */
        private suspend fun moveLegacyTokens(secure: SharedPreferences) {
            if (secure.getBoolean(MIGRATED, false)) return
            val legacy =
                runCatching { context.legacyManageTokenDataStore.data.first() }.getOrElse {
                    Timber.w(it, "Couldn't read the old booking-link store")
                    return
                }
            val editor = secure.edit()
            legacy.asMap().forEach { (key, value) ->
                if (key.name.startsWith(KEY_PREFIX) && value is String) editor.putString(key.name, value)
            }
            if (!editor.putBoolean(MIGRATED, true).commit()) return
            runCatching { context.legacyManageTokenDataStore.edit { it.clear() } }
                .onFailure { Timber.w(it, "Couldn't empty the old booking-link store") }
        }

        private fun key(bookingId: String) = "$KEY_PREFIX$bookingId"
    }
