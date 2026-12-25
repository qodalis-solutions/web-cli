import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { WhatIsQodalisComponent } from './what-is-qodalis.component';
import { SharedModule } from '../../../../shared/shared.module';

@NgModule({
    declarations: [WhatIsQodalisComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', component: WhatIsQodalisComponent },
        ]),
    ],
})
export class WhatIsQodalisModule {}
