package app.pantopus.android.di

import app.pantopus.android.data.api.services.OrderDeliveryApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** Orders a shop brings itself. */
@Module
@InstallIn(SingletonComponent::class)
object OrderDeliveryNetworkModule {
    @Provides
    @Singleton
    fun provideOrderDeliveryApi(retrofit: Retrofit): OrderDeliveryApi = retrofit.create(OrderDeliveryApi::class.java)
}
