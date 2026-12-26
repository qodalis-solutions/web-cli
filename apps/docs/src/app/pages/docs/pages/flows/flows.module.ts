import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { SharedModule } from '../../../../shared/shared.module';
import { FlowsOverviewComponent } from './overview/overview.component';
import { FlowsQuickStartComponent } from './quick-start/quick-start.component';
import { FlowsDefinitionsComponent } from './definitions/definitions.component';
import { FlowsYamlComponent } from './yaml/yaml.component';
import { FlowsFilesAndCodeComponent } from './files-and-code/files-and-code.component';
import { FlowsTriggersComponent } from './triggers/triggers.component';
import { FlowsStepsComponent } from './steps/steps.component';
import { FlowsPeopleComponent } from './people/people.component';
import { FlowsCustomActionsComponent } from './custom-actions/custom-actions.component';
import { FlowsParametersComponent } from './parameters/parameters.component';
import { FlowsYourOwnStepsComponent } from './your-own-steps/your-own-steps.component';
import { FlowsExpressionsComponent } from './expressions/expressions.component';
import { FlowsRunsComponent } from './runs/runs.component';
import { FlowsTracingAndDebuggingComponent } from './tracing-and-debugging/tracing-and-debugging.component';
import { FlowsConsoleComponent } from './console/console.component';
import { FlowsTerminalAndMcpComponent } from './terminal-and-mcp/terminal-and-mcp.component';
import { FlowsPermissionsComponent } from './permissions/permissions.component';
import { FlowsApiComponent } from './api/api.component';
import { FlowsPerformanceComponent } from './performance/performance.component';
import { FlowsExamplesComponent } from './examples/examples.component';
import { FlowsStatsComponent } from './stats/stats.component';
import { FlowsCachingComponent } from './caching/caching.component';

@NgModule({
    declarations: [FlowsOverviewComponent, FlowsQuickStartComponent, FlowsDefinitionsComponent, FlowsYamlComponent, FlowsFilesAndCodeComponent, FlowsTriggersComponent, FlowsStepsComponent, FlowsPeopleComponent, FlowsCustomActionsComponent, FlowsParametersComponent, FlowsYourOwnStepsComponent, FlowsExpressionsComponent, FlowsRunsComponent, FlowsTracingAndDebuggingComponent, FlowsConsoleComponent, FlowsTerminalAndMcpComponent, FlowsPermissionsComponent, FlowsApiComponent, FlowsPerformanceComponent, FlowsExamplesComponent, FlowsStatsComponent, FlowsCachingComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', redirectTo: 'overview', pathMatch: 'full' },
            { path: 'overview', component: FlowsOverviewComponent },
            { path: 'quick-start', component: FlowsQuickStartComponent },
            { path: 'definitions', component: FlowsDefinitionsComponent },
            { path: 'yaml', component: FlowsYamlComponent },
            { path: 'files-and-code', component: FlowsFilesAndCodeComponent },
            { path: 'triggers', component: FlowsTriggersComponent },
            { path: 'steps', component: FlowsStepsComponent },
            { path: 'people', component: FlowsPeopleComponent },
            { path: 'custom-actions', component: FlowsCustomActionsComponent },
            { path: 'parameters', component: FlowsParametersComponent },
            { path: 'your-own-steps', component: FlowsYourOwnStepsComponent },
            { path: 'expressions', component: FlowsExpressionsComponent },
            { path: 'runs', component: FlowsRunsComponent },
            { path: 'stats', component: FlowsStatsComponent },
            { path: 'caching', component: FlowsCachingComponent },
            { path: 'tracing-and-debugging', component: FlowsTracingAndDebuggingComponent },
            { path: 'console', component: FlowsConsoleComponent },
            { path: 'terminal-and-mcp', component: FlowsTerminalAndMcpComponent },
            { path: 'permissions', component: FlowsPermissionsComponent },
            { path: 'api', component: FlowsApiComponent },
            { path: 'performance', component: FlowsPerformanceComponent },
            { path: 'examples', component: FlowsExamplesComponent },
        ]),
    ],
})
export class FlowsModule {}
