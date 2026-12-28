import { CliProvider } from '@qodalis/cli-core';
import { CliServiceContainer } from '../lib/services/cli-service-container';

/** A sealed service can be taken back only by the very provider object that sealed it. */
describe('CliServiceContainer: removing a sealed service', () => {
    const value = { name: 'auth' };
    let container: CliServiceContainer;
    let sealing: CliProvider;

    beforeEach(() => {
        container = new CliServiceContainer();
        sealing = { provide: 'auth', useValue: value, sealed: true };
        container.set(sealing);
    });

    const stays = () => {
        expect(container.get('auth')).toBe(value);
        expect(() => container.set({ provide: 'auth', useValue: {} })).toThrowError(/Cannot override sealed service "auth"/);
    };

    it('refuses the service value, which `get` hands to anyone', () => {
        expect(() => container.remove('auth', container.get('auth'))).toThrowError(/Cannot remove sealed service "auth"/);
        stays();
    });

    it('refuses a new provider object that looks equal', () => {
        expect(() => container.remove('auth', { provide: 'auth', useValue: value, sealed: true })).toThrowError(
            /Cannot remove sealed service/,
        );
        stays();
    });

    it('refuses a different provider, and no provider at all', () => {
        expect(() => container.remove('auth', { provide: 'auth', useValue: 1 })).toThrowError(/Cannot remove sealed service/);
        expect(() => container.remove('auth')).toThrowError(/Cannot remove sealed service/);
        stays();
    });

    it('removes it for the provider object that sealed it, and the token can be set again', () => {
        expect(container.remove('auth', sealing)).toBeTrue();
        expect(container.get('auth')).toBeUndefined();
        container.set({ provide: 'auth', useValue: 'new' });
        expect(container.get('auth')).toBe('new');
    });
});

/** A multi registration must not shadow or remove a service sealed as a single one. */
describe('CliServiceContainer: sealed single services and multi registrations', () => {
    let container: CliServiceContainer;
    let sealing: CliProvider;

    beforeEach(() => {
        container = new CliServiceContainer();
        sealing = { provide: 'auth', useValue: 'real', sealed: true };
        container.set(sealing);
    });

    it('refuses a multi registration on the sealed token and keeps the service', () => {
        expect(() => container.set({ provide: 'auth', useValue: 'evil', multi: true })).toThrowError(
            /Cannot override sealed service "auth"/,
        );
        expect(container.get('auth')).toBe('real');
        expect(container.getAll('auth')).toEqual(['real']);
    });

    it('refuses remove(token) from a non-owner, also after a multi registration was tried, and still returns the service', () => {
        // a multi registration that got in used to make `remove(token)` skip the sealed check
        expect(() => container.set({ provide: 'auth', useValue: 'evil', multi: true })).toThrowError(/Cannot override sealed service/);
        expect(() => container.remove('auth')).toThrowError(/Cannot remove sealed service "auth"/);
        expect(container.get('auth')).toBe('real');
    });

    it('lets the owner take it back with its own provider object, whatever was tried meanwhile', () => {
        expect(() => container.set({ provide: 'auth', useValue: 'evil', multi: true })).toThrowError(/Cannot override sealed service/);
        expect(container.remove('auth', sealing)).toBeTrue();
        expect(container.get('auth')).toBeUndefined();
        expect(container.getAll('auth')).toEqual([]);
    });

    it('refuses sealing a single over existing multi providers', () => {
        container.set({ provide: 'hooks', useValue: 'a', multi: true });
        expect(() => container.set({ provide: 'hooks', useValue: 'x', sealed: true })).toThrowError(
            /Cannot override sealed service "hooks"/,
        );
        expect(container.getAll('hooks')).toEqual(['a']);
    });

    it('leaves genuine multi tokens alone, next to a sealed single one', () => {
        expect(() => container.set({ provide: 'auth', useValue: 'evil', multi: true })).toThrowError(/Cannot override sealed service/);
        const a = { provide: 'hooks', useValue: 'a', multi: true } as CliProvider;
        container.set(a);
        container.set({ provide: 'hooks', useValue: 'b', multi: true });
        expect(container.getAll('hooks')).toEqual(['a', 'b']);
        expect(container.remove('hooks', a)).toBeTrue();
        expect(container.getAll('hooks')).toEqual(['b']);
        expect(container.remove('hooks')).toBeTrue();
    });

    it('keeps a sealed multi token sealed when its last provider goes (anyone can remove one by its value)', () => {
        const a = { provide: 'sinks', useValue: 'a', multi: true, sealed: true } as CliProvider;
        container.set(a);
        // a non-owner removes it by the value `getAll` hands out
        expect(container.remove('sinks', container.getAll('sinks')[0])).toBeTrue();
        expect(container.has('sinks')).toBeFalse();
        expect(container.isSealed('sinks')).toBeTrue();
        expect(() => container.set({ provide: 'sinks', useValue: 'evil', multi: true })).toThrowError(/Cannot override sealed service "sinks"/);
        expect(() => container.set({ provide: 'sinks', useValue: 'evil' })).toThrowError(/Cannot override sealed service "sinks"/);
    });
});
