import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { SharedModule } from '../../../../shared/shared.module';
import { ReportsOverviewComponent } from './overview/overview.component';
import { ReportsDefinitionsComponent } from './definitions/definitions.component';
import { ReportsDefinitionSourcesComponent } from './definition-sources/definition-sources.component';
import { ReportsDataProvidersComponent } from './data-providers/data-providers.component';
import { ReportsConsoleComponent } from './console/console.component';
import { ReportsExportsComponent } from './exports/exports.component';
import { ReportsSchedulesComponent } from './schedules/schedules.component';
import { ReportsPermissionsComponent } from './permissions/permissions.component';
import { ReportsApiComponent } from './api/api.component';
import { ReportsTerminalAndMcpComponent } from './terminal-and-mcp/terminal-and-mcp.component';
import { ReportsRecipesComponent } from './recipes/recipes.component';

@NgModule({
    declarations: [ReportsOverviewComponent, ReportsDefinitionsComponent, ReportsDefinitionSourcesComponent, ReportsDataProvidersComponent, ReportsConsoleComponent, ReportsExportsComponent, ReportsSchedulesComponent, ReportsPermissionsComponent, ReportsApiComponent, ReportsTerminalAndMcpComponent, ReportsRecipesComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', redirectTo: 'overview', pathMatch: 'full' },
            { path: 'overview', component: ReportsOverviewComponent },
            { path: 'definitions', component: ReportsDefinitionsComponent },
            { path: 'definition-sources', component: ReportsDefinitionSourcesComponent },
            { path: 'data-providers', component: ReportsDataProvidersComponent },
            { path: 'console', component: ReportsConsoleComponent },
            { path: 'exports', component: ReportsExportsComponent },
            { path: 'schedules', component: ReportsSchedulesComponent },
            { path: 'permissions', component: ReportsPermissionsComponent },
            { path: 'api', component: ReportsApiComponent },
            { path: 'terminal-and-mcp', component: ReportsTerminalAndMcpComponent },
            { path: 'recipes', component: ReportsRecipesComponent },
        ]),
    ],
})
export class ReportsModule {}
