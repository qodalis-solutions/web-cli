import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { SharedModule } from '../../../../shared/shared.module';
import { ConnectionsOverviewComponent } from './overview/overview.component';
import { ConnectionsAddAndUseComponent } from './add-and-use/add-and-use.component';
import { ConnectionsUpgradeComponent } from './upgrade/upgrade.component';
import { ConnectionsDataSourcesComponent } from './data-sources/data-sources.component';
import { ConnectionsForPluginAuthorsComponent } from './for-plugin-authors/for-plugin-authors.component';
import { ConnectionsChoicesComponent } from './choices/choices.component';
import { ConnectionsApiComponent } from './api/api.component';

@NgModule({
    declarations: [ConnectionsOverviewComponent, ConnectionsAddAndUseComponent, ConnectionsUpgradeComponent, ConnectionsDataSourcesComponent, ConnectionsForPluginAuthorsComponent, ConnectionsChoicesComponent, ConnectionsApiComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', redirectTo: 'overview', pathMatch: 'full' },
            { path: 'overview', component: ConnectionsOverviewComponent },
            { path: 'add-and-use', component: ConnectionsAddAndUseComponent },
            { path: 'upgrade', component: ConnectionsUpgradeComponent },
            { path: 'data-sources', component: ConnectionsDataSourcesComponent },
            { path: 'for-plugin-authors', component: ConnectionsForPluginAuthorsComponent },
            { path: 'choices', component: ConnectionsChoicesComponent },
            { path: 'api', component: ConnectionsApiComponent },
        ]),
    ],
})
export class ConnectionsModule {}
