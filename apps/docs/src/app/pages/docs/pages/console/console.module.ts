import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { ConsoleComponent } from './console.component';
import { SharedModule } from '../../../../shared/shared.module';

@NgModule({
    declarations: [ConsoleComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', component: ConsoleComponent },
        ]),
    ],
})
export class ConsoleModule {}
