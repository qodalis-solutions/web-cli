import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Routes } from '@angular/router';
import { DocsComponent } from './docs.component';
import { SidebarComponent } from './components/sidebar/sidebar.component';
import { NotFoundComponent } from './components/not-found/not-found.component';
import { SharedModule } from '../../shared/shared.module';

const routes: Routes = [
    {
        path: '',
        component: DocsComponent,
        children: [
            {
                path: '',
                redirectTo: 'what-is-qodalis-cli',
                pathMatch: 'full',
            },
            {
                // The page was called what-is-qodalis before it was renamed
                path: 'what-is-qodalis',
                redirectTo: 'what-is-qodalis-cli',
                pathMatch: 'full',
            },
            {
                path: 'what-is-qodalis-cli',
                loadChildren: () =>
                    import('./pages/what-is-qodalis/what-is-qodalis.module').then(
                        (m) => m.WhatIsQodalisModule,
                    ),
            },
            {
                path: 'playground',
                loadChildren: () =>
                    import('./pages/playground/playground.module').then(
                        (m) => m.PlaygroundModule,
                    ),
            },
            {
                path: 'getting-started',
                loadChildren: () =>
                    import('./pages/getting-started/getting-started.module').then(
                        (m) => m.GettingStartedModule,
                    ),
            },
            {
                path: 'architecture',
                loadChildren: () =>
                    import('./pages/architecture/architecture.module').then(
                        (m) => m.ArchitectureModule,
                    ),
            },
            {
                path: 'migrations/v3',
                loadChildren: () =>
                    import('./pages/migration-v3/migration-v3.module').then(
                        (m) => m.MigrationV3Module,
                    ),
            },
            {
                path: 'migrations/v2',
                loadChildren: () =>
                    import('./pages/migration-v2/migration-v2.module').then(
                        (m) => m.MigrationV2Module,
                    ),
            },
            {
                // A group of pages without a page of its own: open the newest
                path: 'migrations',
                redirectTo: 'migrations/v3',
                pathMatch: 'full',
            },
            {
                // The single migration page became "Migrating to 3.0"
                path: 'migration',
                redirectTo: 'migrations/v3',
                pathMatch: 'full',
            },
            {
                path: 'built-in-commands',
                loadChildren: () =>
                    import('./pages/built-in-commands/built-in-commands.module').then(
                        (m) => m.BuiltInCommandsModule,
                    ),
            },
            {
                path: 'configuration',
                loadChildren: () =>
                    import('./pages/configuration/configuration.module').then(
                        (m) => m.ConfigurationModule,
                    ),
            },
            {
                path: 'core-concepts/:topic',
                loadChildren: () =>
                    import('./pages/core-concepts/core-concepts.module').then(
                        (m) => m.CoreConceptsModule,
                    ),
            },
            {
                path: 'plugins',
                loadChildren: () =>
                    import('./pages/plugins/plugins.module').then(
                        (m) => m.PluginsModule,
                    ),
                pathMatch: 'full',
            },
            {
                path: 'plugins/create-your-own',
                loadChildren: () =>
                    import('./pages/create-plugin/create-plugin.module').then(
                        (m) => m.CreatePluginModule,
                    ),
            },
            {
                path: 'publishing-plugins',
                loadChildren: () =>
                    import(
                        './pages/publishing-plugins/publishing-plugins.module'
                    ).then((m) => m.PublishingPluginsModule),
            },
            {
                path: 'qd',
                loadChildren: () =>
                    import('./pages/qd/qd.module').then((m) => m.QdModule),
            },
            {
                path: 'ai-plugin-development',
                loadChildren: () =>
                    import('./pages/ai-plugin-development/ai-plugin-development.module').then(
                        (m) => m.AiPluginDevelopmentModule,
                    ),
            },
            {
                path: 'plugins/:pluginId',
                loadChildren: () =>
                    import('./pages/plugin-detail/plugin-detail.module').then(
                        (m) => m.PluginDetailModule,
                    ),
            },
            {
                path: 'server-integration',
                loadChildren: () =>
                    import(
                        './pages/server-integration/server-integration.module'
                    ).then((m) => m.ServerIntegrationModule),
            },
            {
                path: 'console',
                loadChildren: () =>
                    import('./pages/console/console.module').then(
                        (m) => m.ConsoleModule,
                    ),
            },
            // Renamed from the admin dashboard: keep old links working
            { path: 'admin-dashboard', redirectTo: 'console', pathMatch: 'full' },
            {
                path: 'flows',
                loadChildren: () =>
                    import('./pages/flows/flows.module').then(
                        (m) => m.FlowsModule,
                    ),
            },
            {
                path: 'tasks',
                loadChildren: () =>
                    import('./pages/tasks/tasks.module').then(
                        (m) => m.TasksModule,
                    ),
            },
            {
                path: 'events',
                loadChildren: () =>
                    import('./pages/events/events.module').then(
                        (m) => m.EventsModule,
                    ),
            },
            {
                path: 'cache',
                loadChildren: () =>
                    import('./pages/cache/cache.module').then(
                        (m) => m.CacheModule,
                    ),
            },
            {
                path: 'connections',
                loadChildren: () =>
                    import('./pages/connections/connections.module').then(
                        (m) => m.ConnectionsModule,
                    ),
            },
            {
                path: 'secrets',
                loadChildren: () =>
                    import('./pages/secrets/secrets.module').then(
                        (m) => m.SecretsModule,
                    ),
            },
            {
                path: 'system',
                loadChildren: () =>
                    import('./pages/system/system.module').then(
                        (m) => m.SystemModule,
                    ),
            },
            {
                path: 'security-and-deployment',
                loadChildren: () =>
                    import(
                        './pages/security-and-deployment/security-and-deployment.module'
                    ).then((m) => m.SecurityAndDeploymentModule),
            },
            {
                path: 'jobs',
                loadChildren: () =>
                    import('./pages/jobs/jobs.module').then(
                        (m) => m.JobsModule,
                    ),
            },
            {
                path: 'reports',
                loadChildren: () =>
                    import('./pages/reports/reports.module').then(
                        (m) => m.ReportsModule,
                    ),
            },
            {
                path: 'server-plugin-commands',
                loadChildren: () =>
                    import(
                        './pages/server-plugin-commands/server-plugin-commands.module'
                    ).then((m) => m.ServerPluginCommandsModule),
            },
            {
                path: 'server-integration/:server',
                loadChildren: () =>
                    import('./pages/server-detail/server-detail.module').then(
                        (m) => m.ServerDetailModule,
                    ),
            },
            {
                path: 'android-app',
                loadChildren: () =>
                    import('./pages/android-app/android-app.module').then(
                        (m) => m.AndroidAppModule,
                    ),
            },
            {
                path: 'android-app/connect-your-server',
                loadChildren: () =>
                    import(
                        './pages/connect-your-server/connect-your-server.module'
                    ).then((m) => m.ConnectYourServerModule),
            },
            {
                path: 'panel-api',
                loadChildren: () =>
                    import('./pages/panel-api/panel-api.module').then(
                        (m) => m.PanelApiModule,
                    ),
            },
            {
                path: 'engine-api',
                loadChildren: () =>
                    import('./pages/engine-api/engine-api.module').then(
                        (m) => m.EngineApiModule,
                    ),
            },
            {
                path: 'language-packs',
                loadChildren: () =>
                    import('./pages/language-packs/language-packs.module').then(
                        (m) => m.LanguagePacksModule,
                    ),
            },
            {
                // A group of topics without a page of its own: open the first
                path: 'core-concepts',
                redirectTo: 'core-concepts/command-line',
                pathMatch: 'full',
            },
            {
                path: '**',
                component: NotFoundComponent,
            },
        ],
    },
];

@NgModule({
    declarations: [DocsComponent, SidebarComponent, NotFoundComponent],
    imports: [CommonModule, SharedModule, RouterModule.forChild(routes)],
})
export class DocsModule {}
