import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { SharedModule } from '../../../../shared/shared.module';
import { SecurityAndDeploymentComponent } from './security-and-deployment/security-and-deployment.component';

@NgModule({
    declarations: [SecurityAndDeploymentComponent],
    imports: [CommonModule, SharedModule, RouterModule.forChild([{ path: '', component: SecurityAndDeploymentComponent }])],
})
export class SecurityAndDeploymentModule {}
