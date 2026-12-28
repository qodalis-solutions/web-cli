import {
    Component,
    OnInit,
    OnDestroy,
    ElementRef,
    ChangeDetectorRef,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Subscription } from 'rxjs';
import { CliOptions, ICliModule } from '@qodalis/cli-core';
import { guidModule } from '@qodalis/cli-guid';
import { filesModule } from '@qodalis/cli-files';
import { yesnoModule } from '@qodalis/cli-yesno';
import { todoModule } from '@qodalis/cli-todo';
import { standardPreset } from '@qodalis/cli-preset-standard';

export interface TocEntry {
    id: string;
    label: string;
}

@Component({
    standalone: false,
    selector: 'docs-core-concepts',
    templateUrl: './core-concepts.component.html',
})
export class CoreConceptsComponent implements OnInit, OnDestroy {
    currentTopic = '';
    toc: TocEntry[] = [];
    private sub!: Subscription;

    tryItModules: ICliModule[] = [
        guidModule,
        filesModule,
        yesnoModule,
        todoModule,
        ...standardPreset,
    ];

    tryItOptions: CliOptions = {};

    constructor(
        private route: ActivatedRoute,
        private elRef: ElementRef,
        private cdr: ChangeDetectorRef,
    ) {}

    ngOnInit(): void {
        this.sub = this.route.params.subscribe((params) => {
            this.currentTopic = params['topic'] || '';
            setTimeout(() => this.buildToc());
        });
    }

    ngOnDestroy(): void {
        this.sub.unsubscribe();
    }

    private buildToc(): void {
        const headings =
            this.elRef.nativeElement.querySelectorAll('h2');
        this.toc = [];
        headings.forEach((h: HTMLElement) => {
            const id =
                h.id ||
                h.textContent!
                    .trim()
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '-')
                    .replace(/(^-|-$)/g, '');
            h.id = id;
            this.toc.push({ id, label: h.textContent!.trim() });
        });
        this.cdr.detectChanges();
        // The heading ids exist only now: a link that opened this page at a
        // section (…#writer-methods) could not be followed by the router
        const fragment = this.route.snapshot.fragment;
        if (fragment) this.elRef.nativeElement.querySelector(`#${CSS.escape(fragment)}`)?.scrollIntoView();
    }
}
