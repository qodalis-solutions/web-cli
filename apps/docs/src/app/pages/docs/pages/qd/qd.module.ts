import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { SharedModule } from '../../../../shared/shared.module';
import { QdInstallComponent } from './install/install.component';
import { QdQuickStartComponent } from './quick-start/quick-start.component';
import { QdPublishComponent } from './publish/publish.component';
import { QdClaimingComponent } from './claiming/claiming.component';
import { QdTokensComponent } from './tokens/tokens.component';
import { QdReferenceComponent } from './reference/reference.component';
import { QdTroubleshootingComponent } from './troubleshooting/troubleshooting.component';
import { QdMigratingComponent } from './migrating/migrating.component';

@NgModule({
    declarations: [QdInstallComponent, QdQuickStartComponent, QdPublishComponent, QdClaimingComponent, QdTokensComponent, QdReferenceComponent, QdTroubleshootingComponent, QdMigratingComponent],
    imports: [
        CommonModule,
        SharedModule,
        RouterModule.forChild([
            { path: '', component: QdInstallComponent, pathMatch: 'full' },
            { path: 'quick-start', component: QdQuickStartComponent },
            { path: 'publish', component: QdPublishComponent },
            { path: 'claiming', component: QdClaimingComponent },
            { path: 'tokens', component: QdTokensComponent },
            { path: 'reference', component: QdReferenceComponent },
            { path: 'troubleshooting', component: QdTroubleshootingComponent },
            { path: 'migrating', component: QdMigratingComponent },
        ]),
    ],
})
export class QdModule {}
