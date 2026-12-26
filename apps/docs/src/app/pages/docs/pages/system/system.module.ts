import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { SharedModule } from '../../../../shared/shared.module';
import { SystemHealthComponent } from './health/health.component';

@NgModule({
    declarations: [SystemHealthComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', redirectTo: 'health', pathMatch: 'full' },
            { path: 'health', component: SystemHealthComponent },
        ]),
    ],
})
export class SystemModule {}
