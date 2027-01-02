package app.pantopus.android.di

import app.pantopus.android.data.api.services.DealsApi
import app.pantopus.android.data.api.services.HandoverApi
import app.pantopus.android.data.api.services.HoldsApi
import app.pantopus.android.data.api.services.IdentityCheckApi
import app.pantopus.android.data.api.services.ItemTalksApi
import app.pantopus.android.data.api.services.ItemsApi
import app.pantopus.android.data.api.services.LearningApi
import app.pantopus.android.data.api.services.PrivateItemsApi
import app.pantopus.android.data.api.services.TalksApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** The deal agent's routes, all behind its switches. */
@Module
@InstallIn(SingletonComponent::class)
object DealsNetworkModule {
    /** What a job includes, Compare bids and the deal agent. */
    @Provides @Singleton
    fun provideDealsApi(retrofit: Retrofit): DealsApi = retrofit.create(DealsApi::class.java)

    /** Offers for discussion between two people. */
    @Provides @Singleton
    fun provideTalksApi(retrofit: Retrofit): TalksApi = retrofit.create(TalksApi::class.java)

    /** What Pantopus may learn from, and what it remembers. */
    @Provides @Singleton
    fun provideLearningApi(retrofit: Retrofit): LearningApi = retrofit.create(LearningApi::class.java)

    /** An item's facts and hours, offers with a time, and what both read about them. */
    @Provides @Singleton
    fun provideItemsApi(retrofit: Retrofit): ItemsApi = retrofit.create(ItemsApi::class.java)

    /** The same for a private match. */
    @Provides @Singleton
    fun providePrivateItemsApi(retrofit: Retrofit): PrivateItemsApi = retrofit.create(PrivateItemsApi::class.java)

    /** Offers for discussion about an item. */
    @Provides @Singleton
    fun provideItemTalksApi(retrofit: Retrofit): ItemTalksApi = retrofit.create(ItemTalksApi::class.java)

    /** An item that is kept for its buyer, and how it changes hands. */
    @Provides @Singleton
    fun provideHandoverApi(retrofit: Retrofit): HandoverApi = retrofit.create(HandoverApi::class.java)

    /** The ID check of a person, for "Handle everything". */
    @Provides @Singleton
    fun provideIdentityCheckApi(retrofit: Retrofit): IdentityCheckApi = retrofit.create(IdentityCheckApi::class.java)

    /** One automatic hold for a buyer's search, and its receipt. */
    @Provides @Singleton
    fun provideHoldsApi(retrofit: Retrofit): HoldsApi = retrofit.create(HoldsApi::class.java)
}
