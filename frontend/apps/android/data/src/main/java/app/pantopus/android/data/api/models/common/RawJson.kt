@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.common

import com.squareup.moshi.JsonAdapter
import com.squareup.moshi.JsonClass
import com.squareup.moshi.JsonReader
import com.squareup.moshi.JsonWriter
import com.squareup.moshi.Moshi

/**
 * A part of a body that is written exactly as it stands, `null` included: Moshi leaves a null out, and where leaving out
 * means "as it was" and `null` means "take it back", both have to be sayable. Its text is never printed.
 */
@JsonClass(generateAdapter = true, generator = "custom")
class RawJson(
    val json: String,
) {
    override fun equals(other: Any?): Boolean = other is RawJson && other.json == json

    override fun hashCode(): Int = json.hashCode()

    override fun toString(): String = "RawJson"
}

/** Found by its name, as a generated one is. */
class RawJsonJsonAdapter(
    @Suppress("UnusedPrivateProperty") moshi: Moshi,
) : JsonAdapter<RawJson>() {
    override fun fromJson(reader: JsonReader): RawJson = RawJson(reader.nextSource().use { it.readUtf8() })

    override fun toJson(
        writer: JsonWriter,
        value: RawJson?,
    ) {
        if (value == null) {
            writer.nullValue()
        } else {
            writer.valueSink().use { it.writeUtf8(value.json) }
        }
    }
}
