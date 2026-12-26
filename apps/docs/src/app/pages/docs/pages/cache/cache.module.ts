import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { SharedModule } from '../../../../shared/shared.module';
import { CacheOverviewComponent } from './overview/overview.component';
import { CacheApiComponent } from './api/api.component';
import { CacheStoresComponent } from './stores/stores.component';
import { CacheHttpComponent } from './http/http.component';
import { CacheConfigurationComponent } from './configuration/configuration.component';
import { CacheOneMechanismComponent } from './one-mechanism/one-mechanism.component';

@NgModule({
    declarations: [CacheOverviewComponent, CacheApiComponent, CacheStoresComponent, CacheHttpComponent, CacheConfigurationComponent, CacheOneMechanismComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', redirectTo: 'overview', pathMatch: 'full' },
            { path: 'overview', component: CacheOverviewComponent },
            { path: 'api', component: CacheApiComponent },
            { path: 'one-mechanism', component: CacheOneMechanismComponent },
            { path: 'stores', component: CacheStoresComponent },
            { path: 'http', component: CacheHttpComponent },
            { path: 'configuration', component: CacheConfigurationComponent },
        ]),
    ],
})
export class CacheModule {}
