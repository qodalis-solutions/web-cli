import { NgModule } from '@angular/core';
import { CliComponent } from './cli/cli.component';
import { CliPanelComponent } from './cli-panel/cli-panel.component';
import { CliPanelIconComponent } from './cli-panel/cli-panel-icon.component';
import { resolveCliProviders } from '.';

/**
 * The classic way to use the components. They are standalone: a host that
 * needs only the terminal imports `CliComponent` and does not load the panel.
 */
@NgModule({
    imports: [CliComponent, CliPanelComponent, CliPanelIconComponent],
    providers: [resolveCliProviders()],
    exports: [CliPanelComponent, CliComponent],
})
export class CliModule {}
