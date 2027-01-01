@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.insights

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow

/**
 * "View insights" from anywhere: a post's menu, a Moment's, a plan's, a listing's, a task's, or a list of them. The root
 * opens the page over the screen that asked, so Back is that screen.
 */
object OwnInsights {
    private val asked = MutableSharedFlow<String>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val requests: SharedFlow<String> = asked.asSharedFlow()

    /** [path]: "post/<id>", "moment/<id>", "plan/<id>", "listing/<id>", "listings", "task/<id>" or "tasks?view=did". */
    fun open(path: String) {
        asked.tryEmit(path)
    }
}
