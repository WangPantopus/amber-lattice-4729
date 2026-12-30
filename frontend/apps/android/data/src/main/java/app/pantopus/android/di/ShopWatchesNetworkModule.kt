package app.pantopus.android.di

import app.pantopus.android.data.api.services.ShopWatchesApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** The shop watches' API, on the same Retrofit as the rest (`NetworkModule` is full). */
@Module
@InstallIn(SingletonComponent::class)
object ShopWatchesNetworkModule {
    @Provides
    @Singleton
    fun provideShopWatchesApi(retrofit: Retrofit): ShopWatchesApi = retrofit.create(ShopWatchesApi::class.java)
}
