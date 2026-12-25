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

@NgModule({
    declarations: [EventsOverviewComponent, EventsDeclaringComponent, EventsSocketsComponent, EventsSubscribingComponent, EventsTransportsComponent, EventsOutboxComponent, EventsApiComponent, EventsConsoleComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', redirectTo: 'overview', pathMatch: 'full' },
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
