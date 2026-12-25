import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { SharedModule } from '../../../../shared/shared.module';
import { JobsRuntimeComponent } from './runtime/runtime.component';

@NgModule({
    declarations: [JobsRuntimeComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', redirectTo: 'runtime', pathMatch: 'full' },
            { path: 'runtime', component: JobsRuntimeComponent },
        ]),
    ],
})
export class JobsModule {}
