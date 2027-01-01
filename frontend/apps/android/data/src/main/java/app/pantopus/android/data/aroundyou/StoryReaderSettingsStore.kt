package app.pantopus.android.data.aroundyou

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.MutablePreferences
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onEach
import timber.log.Timber
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

/** The Story Reader's paper (`CONTRACT.md` §4, the Aa sheet): the reading surface only, never the rest of the app. */
enum class ReaderPaper(
    val key: String,
    val label: String,
) {
    Light("light", "Light"),
    Sepia("sepia", "Warm Sepia"),
    Ink("ink", "Dark Ink"),
    ;

    companion object {
        fun of(key: String?): ReaderPaper = entries.firstOrNull { it.key == key } ?: Light
    }
}

/** The Story Reader's text size: S/M/L/XL are 14/16/18/20 sp body text (`CONTRACT.md` §4), times the phone's font scale. */
enum class ReaderTextSize(
    val key: String,
    val label: String,
    val bodySp: Int,
    val spoken: String,
) {
    Small("s", "S", 14, "Small"),
    Medium("m", "M", 16, "Medium"),
    Large("l", "L", 18, "Large"),
    ExtraLarge("xl", "XL", 20, "Extra large"),
    ;

    companion object {
        fun of(key: String?): ReaderTextSize = entries.firstOrNull { it.key == key } ?: Medium
    }
}

data class ReaderSettings(
    val paper: ReaderPaper = ReaderPaper.Light,
    val size: ReaderTextSize = ReaderTextSize.Medium,
)

private val Context.storyReaderSettings: DataStore<Preferences> by preferencesDataStore(name = "story_reader")

/**
 * The Story Reader's Aa choices, kept on this phone across relaunches (`CONTRACT.md` §4: "persisted on device"). Parity
 * twin of iOS `UserDefaults` and the web's `localStorage`.
 */
@Singleton
class StoryReaderSettingsStore
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
    ) {
        /**
         * The choices as last read on this run: a reader opened after the first starts on them, so Dark Ink never opens
         * with a flash of Light while the file is read again.
         */
        @Volatile
        var last: ReaderSettings = ReaderSettings()
            private set

        /** The choices; a settings file that can't be read (corrupt, a disk error) reads as the defaults, never a crash. */
        val settings: Flow<ReaderSettings> =
            context.storyReaderSettings.data
                .catch { error ->
                    if (error !is IOException) throw error
                    Timber.w(error, "Story Reader settings could not be read; using the defaults")
                    emit(emptyPreferences())
                }
                .map { prefs -> ReaderSettings(paper = ReaderPaper.of(prefs[PAPER]), size = ReaderTextSize.of(prefs[SIZE])) }
                .onEach { last = it }

        suspend fun setPaper(paper: ReaderPaper) = save { it[PAPER] = paper.key }

        suspend fun setSize(size: ReaderTextSize) = save { it[SIZE] = size.key }

        /** A choice that can't be written (a disk error) isn't kept, and the reader stays as it was; never a crash. */
        private suspend fun save(change: (MutablePreferences) -> Unit) {
            try {
                context.storyReaderSettings.edit { change(it) }
            } catch (error: IOException) {
                Timber.w(error, "Story Reader settings could not be saved")
            }
        }

        private companion object {
            val PAPER = stringPreferencesKey("paper")
            val SIZE = stringPreferencesKey("size")
        }
    }
