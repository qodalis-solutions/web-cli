import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { MigrationV3Component } from './migration-v3.component';
import { SharedModule } from '../../../../shared/shared.module';

@NgModule({
    declarations: [MigrationV3Component],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', component: MigrationV3Component },
        ]),
    ],
})
export class MigrationV3Module {}
