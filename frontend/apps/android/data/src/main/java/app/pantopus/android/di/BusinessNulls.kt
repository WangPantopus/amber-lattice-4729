package app.pantopus.android.di

import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemRequestJsonAdapter
import app.pantopus.android.data.api.models.localrequests.LocalRequestNullsJsonAdapter
import com.squareup.moshi.Moshi

/** What a business saves whose cleared fields go out as explicit JSON null (`NetworkModule` is full). */
internal fun Moshi.Builder.addBusinessNulls(): Moshi.Builder =
    add(BusinessCatalogItemRequestJsonAdapter())
        .add(LocalRequestNullsJsonAdapter())
