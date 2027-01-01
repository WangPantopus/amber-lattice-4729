@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * Questions about an item, asked once (docs/product/deal-agent/07-items-contract.md, section 6). A seller reads how many want
 * to know and never who, and nobody who asks is told that others did.
 */

@JsonClass(generateAdapter = true)
data class AskSellerBody(
    val keys: List<String>,
)

@JsonClass(generateAdapter = true)
data class AskSellerResponse(
    val answers: List<AskedDto> = emptyList(),
)

/** [state] is `known`, `asked`, `answered` or `unsure`; [line] is what they are told. */
@JsonClass(generateAdapter = true)
data class AskedDto(
    val key: String,
    val state: String = "",
    val line: String = "",
)

/** `GET /api/listings/{id}/ask`: what waits for its seller, the longest waiting first. */
@JsonClass(generateAdapter = true)
data class ItemQuestionsDto(
    val title: String = "",
    /** Goes back with an answer. */
    @Json(name = "facts_version") val factsVersion: Int? = null,
    val questions: List<ItemQuestionDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ItemQuestionDto(
    val key: String,
    /** As [FactRowDto.type]. */
    val type: String,
    val label: String = "",
    val question: String,
    val min: Int? = null,
    val max: Int? = null,
    val unit: String? = null,
    /** "Two people want to know" */
    @Json(name = "count_line") val countLine: String = "",
    val note: String? = null,
    val unsure: QuestionWayDto = QuestionWayDto(),
    val publish: QuestionPublishDto = QuestionPublishDto(),
    val once: QuestionWayDto = QuestionWayDto(),
    val skip: QuestionWayDto = QuestionWayDto(),
) {
    /** Its answer is typed and checked like a fact of the listing's form. */
    val asFact: FactRowDto get() = FactRowDto(key = key, type = type, label = label, question = question, min = min, max = max, unit = unit)
}

@JsonClass(generateAdapter = true)
data class QuestionWayDto(
    val label: String = "",
    val line: String = "",
)

/** "Add to listing facts", unchecked at first. */
@JsonClass(generateAdapter = true)
data class QuestionPublishDto(
    val label: String = "",
    /** By answer: "Anyone who can see this listing will see that the legs come off." */
    val sees: Map<String, String>? = null,
    /** By answer: "The seller confirmed that the legs are removable." */
    @Json(name = "what_they_see") val whatTheySee: Map<String, String>? = null,
    /** By answer, for a private match: what ends when it is added. */
    val ends: Map<String, String?>? = null,
    /** In place of both, for a number or a size. */
    val line: String? = null,
    /** "Save fact and reply" */
    val button: String = "",
)

@JsonClass(generateAdapter = true)
data class QuestionDoneDto(
    val line: String = "",
)
