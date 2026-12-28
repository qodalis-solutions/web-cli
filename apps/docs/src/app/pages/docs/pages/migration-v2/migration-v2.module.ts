import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { MigrationV2Component } from './migration-v2.component';
import { SharedModule } from '../../../../shared/shared.module';

@NgModule({
    declarations: [MigrationV2Component],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', component: MigrationV2Component },
        ]),
    ],
})
export class MigrationV2Module {}
