package app.pantopus.android.data.aroundyou

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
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
        val settings: Flow<ReaderSettings> =
            context.storyReaderSettings.data.map { prefs ->
                ReaderSettings(paper = ReaderPaper.of(prefs[PAPER]), size = ReaderTextSize.of(prefs[SIZE]))
            }

        suspend fun setPaper(paper: ReaderPaper) {
            context.storyReaderSettings.edit { it[PAPER] = paper.key }
        }

        suspend fun setSize(size: ReaderTextSize) {
            context.storyReaderSettings.edit { it[SIZE] = size.key }
        }

        private companion object {
            val PAPER = stringPreferencesKey("paper")
            val SIZE = stringPreferencesKey("size")
        }
    }
