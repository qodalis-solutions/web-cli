import { resolveHeaders, resolveServerHeaders } from '../lib/models/server';
import { ICliServiceProvider } from '../lib/interfaces/services';

// ---------------------------------------------------------------------------
// resolveHeaders
// ---------------------------------------------------------------------------
describe('resolveHeaders', () => {
    it('should return empty object when provider is undefined', () => {
        expect(resolveHeaders(undefined)).toEqual({});
    });

    it('should return static headers as-is', () => {
        const headers = { Authorization: 'Bearer abc' };
        expect(resolveHeaders(headers)).toEqual({ Authorization: 'Bearer abc' });
    });

    it('should invoke function provider and return result', () => {
        const provider = () => ({ 'X-Token': 'dynamic' });
        expect(resolveHeaders(provider)).toEqual({ 'X-Token': 'dynamic' });
    });

    it('should return fresh values on each call for function provider', () => {
        let counter = 0;
        const provider = () => ({ 'X-Count': String(++counter) });

        expect(resolveHeaders(provider)).toEqual({ 'X-Count': '1' });
        expect(resolveHeaders(provider)).toEqual({ 'X-Count': '2' });
    });
});

// ---------------------------------------------------------------------------
// resolveServerHeaders
// ---------------------------------------------------------------------------
describe('resolveServerHeaders', () => {
    it('should fall back to config headers when no services', () => {
        const headers = resolveServerHeaders(undefined, 'srv', {
            Authorization: 'Bearer abc',
        });
        expect(headers).toEqual({ Authorization: 'Bearer abc' });
    });

    it('should fall back to config headers when auth service not registered', () => {
        const services: ICliServiceProvider = {
            get<T>(_token: any): T | undefined {
                return undefined;
            },
            getAll<T>(_token: any): T[] { return []; },
            getRequired<T>(_token: any): T { throw new Error('not found'); },
            has(_token: any): boolean {
                return false;
            },
            set() {},
        };
        const headers = resolveServerHeaders(services, 'srv', {
            'X-Key': 'val',
        });
        expect(headers).toEqual({ 'X-Key': 'val' });
    });

    it('should use auth service when registered', () => {
        const services: ICliServiceProvider = {
            get<T>(_token: any): T | undefined {
                return {
                    getHeaders: () => ({ Authorization: 'Bearer from-service' }),
                } as T;
            },
            getAll<T>(_token: any): T[] { return []; },
            getRequired<T>(token: any): T { return this.get(token) as T; },
            has(_token: any): boolean {
                return true;
            },
            set() {},
        };
        const headers = resolveServerHeaders(services, 'srv');
        expect(headers).toEqual({ Authorization: 'Bearer from-service' });
    });

    it('should return empty object when no services and no config headers', () => {
        expect(resolveServerHeaders(undefined, 'srv')).toEqual({});
    });

    it('should propagate errors from auth service getHeaders', () => {
        const services: ICliServiceProvider = {
            get<T>(_token: any): T | undefined {
                return {
                    getHeaders: () => {
                        throw new Error('token refresh failed');
                    },
                } as T;
            },
            getAll<T>(_token: any): T[] { return []; },
            getRequired<T>(token: any): T { return this.get(token) as T; },
            has(_token: any): boolean {
                return true;
            },
            set() {},
        };
        expect(() => resolveServerHeaders(services, 'srv')).toThrowError(
            'token refresh failed',
        );
    });
});
