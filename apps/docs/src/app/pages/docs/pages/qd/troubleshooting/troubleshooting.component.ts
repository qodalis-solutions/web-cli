import { Component, inject } from '@angular/core';
import { QdReferenceService } from '../qd-reference.service';

@Component({
    standalone: false,
    selector: 'docs-qd-troubleshooting',
    templateUrl: './troubleshooting.component.html',
})
export class QdTroubleshootingComponent {
    readonly reference$ = inject(QdReferenceService).reference$;
}
