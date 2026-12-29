import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { SharedModule } from '../../../../shared/shared.module';
import { SecretsOverviewComponent } from './overview/overview.component';
import { SecretsTypesAndVersionsComponent } from './types-and-versions/types-and-versions.component';
import { SecretsFoldersAndAccessComponent } from './folders-and-access/folders-and-access.component';
import { SecretsImportExportComponent } from './import-export/import-export.component';
import { SecretsExternalVaultsComponent } from './external-vaults/external-vaults.component';
import { SecretsForPluginAuthorsComponent } from './for-plugin-authors/for-plugin-authors.component';
import { SecretsApiAndCommandsComponent } from './api-and-commands/api-and-commands.component';

@NgModule({
    declarations: [SecretsOverviewComponent, SecretsTypesAndVersionsComponent, SecretsFoldersAndAccessComponent, SecretsImportExportComponent, SecretsExternalVaultsComponent, SecretsForPluginAuthorsComponent, SecretsApiAndCommandsComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', redirectTo: 'overview', pathMatch: 'full' },
            { path: 'overview', component: SecretsOverviewComponent },
            { path: 'types-and-versions', component: SecretsTypesAndVersionsComponent },
            { path: 'folders-and-access', component: SecretsFoldersAndAccessComponent },
            { path: 'import-export', component: SecretsImportExportComponent },
            { path: 'external-vaults', component: SecretsExternalVaultsComponent },
            { path: 'for-plugin-authors', component: SecretsForPluginAuthorsComponent },
            { path: 'api-and-commands', component: SecretsApiAndCommandsComponent },
        ]),
    ],
})
export class SecretsModule {}
