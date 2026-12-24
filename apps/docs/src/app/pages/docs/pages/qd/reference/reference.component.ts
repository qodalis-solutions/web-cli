import { Component, inject } from '@angular/core';
import { Observable, catchError, map, of } from 'rxjs';
import { QdArg, QdCommand, QdReference, QdReferenceService, anchor, flagLabel, flatten } from '../qd-reference.service';

@Component({
    standalone: false,
    selector: 'docs-qd-reference',
    templateUrl: './reference.component.html',
})
export class QdReferenceComponent {
    readonly flagLabel = flagLabel;
    readonly anchor = anchor;
    argLabel(arg: QdArg): string {
        return `${arg.required ? `<${arg.name}>` : `[${arg.name}]`}${arg.variadic ? '...' : ''}`;
    }
    failed = false;
    readonly view$: Observable<{ reference: QdReference; all: QdCommand[] } | null> = inject(QdReferenceService).reference$.pipe(
        map((reference) => ({ reference, all: flatten(reference.commands) })),
        catchError(() => {
            this.failed = true;
            return of(null);
        }),
    );
}
