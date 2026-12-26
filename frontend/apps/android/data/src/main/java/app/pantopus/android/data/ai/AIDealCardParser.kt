package app.pantopus.android.data.ai

import app.pantopus.android.data.api.models.deals.AskedTaskDto
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.ui.screens.inbox.conversation.ChatAIDealCard
import com.squareup.moshi.JsonAdapter
import com.squareup.moshi.Moshi
import org.json.JSONArray
import org.json.JSONObject

/**
 * Reads `deal` on a `deal_start` card (docs/product/deal-agent/19-short-sheet-contract.md, section 3). Null when a part of the
 * permission is missing or a task's terms can't be read: such a card isn't drawn in part.
 */
internal object AIDealCardParser {
    /** What the app lists in `cards` to be given one. */
    const val NAME = "deal_card"

    /** The kind of card it is. */
    const val CARD = "deal_start"

    private val moshi by lazy { Moshi.Builder().build() }
    private val task: JsonAdapter<AskedTaskDto> by lazy { moshi.adapter(AskedTaskDto::class.java) }
    private val terms: JsonAdapter<DealTermsDto> by lazy { moshi.adapter(DealTermsDto::class.java) }

    fun deal(json: JSONObject): ChatAIDealCard? {
        val role = json.text("role")
        val allowed = json.optJSONArray("allowed").strings()
        val never = json.optJSONArray("never").strings()
        val posts = json.optJSONObject("task")
        val asked = posts?.let { taskOf(it, json) }
        val isWhole = allowed.isNotEmpty() && never.isNotEmpty() && (posts == null || asked != null)
        if (role == null || !isWhole) return null
        return ChatAIDealCard(
            role = role,
            lead = json.text("lead").orEmpty(),
            allowed = allowed,
            never = never,
            othersSee = json.text("others_see"),
            privateLine = json.text("private_line"),
            endsLine = json.text("ends_line"),
            adjustLabel = json.optJSONObject("adjust")?.text("label") ?: "Adjust preferences",
            task = asked,
        )
    }

    private fun taskOf(
        posts: JSONObject,
        json: JSONObject,
    ): ChatAIDealCard.Task? =
        runCatching {
            ChatAIDealCard.Task(
                label = json.optJSONObject("review")?.text("label") ?: "Review task",
                task = checkNotNull(task.fromJson(posts.toString())),
                terms = checkNotNull(terms.fromJson(json.getJSONObject("terms").toString())),
                said = json.optJSONArray("said").strings(),
            )
        }.getOrNull()

    private fun JSONArray?.strings(): List<String> =
        if (this == null) emptyList() else (0 until length()).mapNotNull { (opt(it) as? String)?.trim()?.ifEmpty { null } }

    private fun JSONObject.text(name: String): String? = if (isNull(name)) null else optString(name).trim().ifEmpty { null }
}
