import { NgModule } from '@angular/core';
import { TranslateDirective, TranslatePipe } from '@ngx-translate/core';
import { CopyCodeDirective } from './copy-code.directive';
import { FlowExampleComponent } from './flow-example.component';

@NgModule({
    declarations: [CopyCodeDirective, FlowExampleComponent],
    imports: [TranslatePipe, TranslateDirective],
    exports: [CopyCodeDirective, FlowExampleComponent, TranslatePipe, TranslateDirective],
})
export class SharedModule {}
