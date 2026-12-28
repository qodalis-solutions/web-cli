import { Component } from '@angular/core';
import { SIZES } from '../../../../data/sizes';

@Component({
    standalone: false,
    selector: 'docs-migration-v3',
    templateUrl: './migration-v3.component.html',
})
export class MigrationV3Component {
    sizes = SIZES;
}
