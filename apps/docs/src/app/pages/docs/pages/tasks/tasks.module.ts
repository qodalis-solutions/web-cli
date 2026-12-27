import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { SharedModule } from '../../../../shared/shared.module';
import { TasksOverviewComponent } from './overview/overview.component';
import { TasksPermissionsComponent } from './permissions/permissions.component';
import { TasksProjectsAndTasksComponent } from './projects-and-tasks/projects-and-tasks.component';
import { TasksMyWorkAndNotificationsComponent } from './my-work-and-notifications/my-work-and-notifications.component';
import { TasksFlowsAndTasksComponent } from './flows-and-tasks/flows-and-tasks.component';
import { TasksApiComponent } from './api/api.component';
import { TasksTerminalAndMcpComponent } from './terminal-and-mcp/terminal-and-mcp.component';
import { TasksConsoleComponent } from './console/console.component';

@NgModule({
    declarations: [TasksOverviewComponent, TasksPermissionsComponent, TasksProjectsAndTasksComponent, TasksMyWorkAndNotificationsComponent, TasksFlowsAndTasksComponent, TasksApiComponent, TasksTerminalAndMcpComponent, TasksConsoleComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', redirectTo: 'overview', pathMatch: 'full' },
            { path: 'overview', component: TasksOverviewComponent },
            { path: 'permissions', component: TasksPermissionsComponent },
            { path: 'projects-and-tasks', component: TasksProjectsAndTasksComponent },
            { path: 'my-work-and-notifications', component: TasksMyWorkAndNotificationsComponent },
            { path: 'flows-and-tasks', component: TasksFlowsAndTasksComponent },
            { path: 'api', component: TasksApiComponent },
            { path: 'terminal-and-mcp', component: TasksTerminalAndMcpComponent },
            { path: 'console', component: TasksConsoleComponent },
        ]),
    ],
})
export class TasksModule {}
