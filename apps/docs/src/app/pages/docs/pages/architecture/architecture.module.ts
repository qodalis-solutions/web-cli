import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { ArchitectureComponent } from './architecture.component';
import { SharedModule } from '../../../../shared/shared.module';

@NgModule({
    declarations: [ArchitectureComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([{ path: '', component: ArchitectureComponent }]),
    ],
})
export class ArchitectureModule {}
