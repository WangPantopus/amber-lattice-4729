package app.pantopus.android.ui.screens.crewday

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.setValue

/** What was drawn over one photo, with each [steps] on the way there: Undo takes back the last one and nothing else. */
@Stable
internal class CrewDayCoverDrawing(
    steps: List<List<CrewDayCover>> = listOf(emptyList()),
    chosen: Int = -1,
) {
    private var steps by mutableStateOf(steps)

    /** The box the buttons move; -1 for none. */
    var chosen by mutableIntStateOf(chosen)

    /** Back was pressed with something drawn that isn't in the photo yet. */
    var asking by mutableStateOf(false)
    var busy by mutableStateOf(false)
    var problem by mutableStateOf<String?>(null)

    val boxes: List<CrewDayCover> get() = steps.last()
    val canUndo: Boolean get() = steps.size > 1

    fun put(
        now: List<CrewDayCover>,
        pick: Int = -1,
    ) {
        steps = (steps + listOf(now)).takeLast(MOST_STEPS)
        said(pick)
    }

    fun undo() {
        if (canUndo) steps = steps.dropLast(1)
        said(chosen.takeIf { it < boxes.size } ?: -1)
    }

    /** Leaves at once when nothing was drawn, else asks first. Back again closes the question. */
    fun back(leave: () -> Unit) {
        when {
            busy -> Unit
            boxes.isEmpty() -> leave()
            else -> asking = !asking
        }
    }

    private fun said(pick: Int) {
        chosen = pick
        asking = false
        problem = null
    }

    companion object {
        private const val MOST_STEPS = 60
        private const val PARTS = 4

        /** The chosen box, then every step as the four numbers of each of its boxes. */
        val Saver: Saver<CrewDayCoverDrawing, Any> =
            listSaver(
                save = { drawing ->
                    listOf<Any>(drawing.chosen) +
                        drawing.steps.map { boxes -> boxes.flatMap { listOf(it.x, it.y, it.w, it.h) }.toFloatArray() }
                },
                restore = { all ->
                    val steps =
                        all.drop(1).map { step ->
                            (step as FloatArray).toList().chunked(PARTS) {
                                val (x, y) = it
                                val (w, h) = it.takeLast(2)
                                CrewDayCover(x, y, w, h)
                            }
                        }
                    CrewDayCoverDrawing(steps, all.first() as Int)
                },
            )
    }
}
