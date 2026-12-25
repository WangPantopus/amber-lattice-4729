package app.pantopus.android.ui.screens.root

import android.content.Context
import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.takencare.TakenCareFeature
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/**
 * With the simpler Today on (`taken_care_of`), nothing opens by itself over the first question of a person's first
 * visit: the notices about briefings and suggestions, and the tip cards, wait for the second one. Off, nothing waits.
 */
@Singleton
class FirstVisitHold
    @Inject
    constructor(
        feature: TakenCareFeature,
        auth: AuthRepository,
        @ApplicationContext context: Context,
    ) {
        private val prefs = context.getSharedPreferences("pantopus.firstVisit", Context.MODE_PRIVATE)
        private val _holds = MutableStateFlow(true)

        /** True during the first visit, and until it is known whether this is one. */
        val holds: StateFlow<Boolean> = _holds.asStateFlow()

        /** Whose first visit this is; null: nobody's. */
        private var visiting: String? = null
        private var leftAt: Long? = null

        init {
            val account = auth.state.map { (it as? AuthRepository.State.SignedIn)?.user?.id }.distinctUntilChanged()
            CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate).launch {
                combine(account, feature.on, feature.asked) { id, on, asked -> Triple(id, on, asked) }.collect { (id, on, asked) ->
                    _holds.value = id != null && (!asked || (on && isFirst(id)))
                }
            }
        }

        private fun isFirst(id: String): Boolean {
            if (visiting == id) return true
            if (prefs.getBoolean(id, false)) return false
            prefs.edit().putBoolean(id, true).apply()
            visiting = id
            return true
        }

        fun left() {
            leftAt = SystemClock.elapsedRealtime()
        }

        /** Back after a while is another visit; a moment in another app is not. */
        fun cameBack() {
            val away = leftAt?.let { SystemClock.elapsedRealtime() - it } ?: return
            if (away < ANOTHER_VISIT_MS || visiting == null) return
            visiting = null
            _holds.value = false
        }

        private companion object {
            const val ANOTHER_VISIT_MS = 30 * 60_000L
        }
    }

/** Questions on the screen now: a notice never opens over one. */
internal object OpenQuestions {
    private val count = MutableStateFlow(0)
    val open: StateFlow<Int> = count.asStateFlow()

    fun opened() = count.update { it + 1 }

    fun closed() = count.update { (it - 1).coerceAtLeast(0) }
}

/** While this is on the screen the notices wait. */
@Composable
internal fun HoldsNotices() =
    DisposableEffect(Unit) {
        OpenQuestions.opened()
        onDispose { OpenQuestions.closed() }
    }
