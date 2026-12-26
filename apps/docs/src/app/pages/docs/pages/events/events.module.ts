import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { SharedModule } from '../../../../shared/shared.module';
import { EventsOverviewComponent } from './overview/overview.component';
import { EventsDeclaringComponent } from './declaring/declaring.component';
import { EventsSocketsComponent } from './sockets/sockets.component';
import { EventsSubscribingComponent } from './subscribing/subscribing.component';
import { EventsTransportsComponent } from './transports/transports.component';
import { EventsOutboxComponent } from './outbox/outbox.component';
import { EventsApiComponent } from './api-and-commands/api-and-commands.component';
import { EventsConsoleComponent } from './console/console.component';
import { EventsHowItWorksComponent } from './how-it-works/how-it-works.component';
import { EventsSubscribersComponent } from './subscribers/subscribers.component';
import { EventsMonitoringComponent } from './monitoring/monitoring.component';
import { EventsQueuesComponent } from './queues/queues.component';
import { EventsCopiesComponent } from './copies/copies.component';

@NgModule({
    declarations: [EventsOverviewComponent, EventsDeclaringComponent, EventsSocketsComponent, EventsSubscribingComponent, EventsTransportsComponent, EventsOutboxComponent, EventsApiComponent, EventsConsoleComponent, EventsHowItWorksComponent, EventsSubscribersComponent, EventsMonitoringComponent, EventsQueuesComponent, EventsCopiesComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', redirectTo: 'how-it-works', pathMatch: 'full' },
            { path: 'how-it-works', component: EventsHowItWorksComponent },
            { path: 'subscribers', component: EventsSubscribersComponent },
            { path: 'monitoring', component: EventsMonitoringComponent },
            { path: 'queues', component: EventsQueuesComponent },
            { path: 'copies', component: EventsCopiesComponent },
            { path: 'overview', component: EventsOverviewComponent },
            { path: 'declaring', component: EventsDeclaringComponent },
            { path: 'sockets', component: EventsSocketsComponent },
            { path: 'subscribing', component: EventsSubscribingComponent },
            { path: 'transports', component: EventsTransportsComponent },
            { path: 'outbox', component: EventsOutboxComponent },
            { path: 'api-and-commands', component: EventsApiComponent },
            { path: 'console', component: EventsConsoleComponent },
        ]),
    ],
})
export class EventsModule {}
