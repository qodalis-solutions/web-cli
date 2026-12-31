import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { AiAssistantComponent } from './ai-assistant.component';
import { SharedModule } from '../../../../shared/shared.module';

@NgModule({
    declarations: [AiAssistantComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', component: AiAssistantComponent },
        ]),
    ],
})
export class AiAssistantModule {}
