import { afterEach, describe, expect, it, vi } from 'vitest';

import { __szColorVar } from '../src/color-var.js';
import { productionMessage, runtimeMessage } from './engine-message.js';

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe('dynamic color values', () => {
    it.each([undefined, null, '', false, 0])('omits an absent color, silently: %s', value => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        expect(__szColorVar(value as string)).toBeUndefined();
        expect(warn).not.toHaveBeenCalled();
    });

    // One css variable holds one colour, so the class that reads it is left
    // with nothing: `bg: D` with `const D = { color: x, op: 50 }`.
    it('names an object once per key', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const dim = { color: 'black', op: 50 } as unknown as string;

        expect(__szColorVar(dim, 'colorvartestkey')).toBeUndefined();
        expect(__szColorVar(dim, 'colorvartestkey')).toBeUndefined();
        expect(warn.mock.calls).toEqual([
            [
                runtimeMessage(
                    'dynamic-unresolvable',
                    'The runtime value of `colorvartestkey` has type `object`, which cannot be resolved to CSS, so the property is omitted.',
                    'help: pass a token or a CSS value that `colorvartestkey` takes; for an object, use `dynamic()`.',
                ),
            ],
        ]);
    });

    it('names an object in production by its code and args', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.stubEnv('NODE_ENV', 'production');

        expect(__szColorVar({} as string, 'colorvartestprod')).toBeUndefined();
        expect(warn.mock.calls).toEqual([
            [
                productionMessage('dynamic-unresolvable', {
                    key: 'colorvartestprod',
                    valueType: 'object',
                }),
            ],
        ]);
    });

    it.each(['#abc', 'rgb(1 2 3)', 'hsl(0 0% 0%)', 'oklch(0.5 0.2 30)'])(
        'preserves a raw color: %s',
        value => expect(__szColorVar(value)).toBe(value),
    );

    it('resolves a custom property separately from a theme color', () => {
        expect(__szColorVar('--brand')).toBe('var(--brand)');
        expect(__szColorVar('blue-500')).toBe('var(--color-blue-500)');
    });

    it.each(['var(--brand)', 'color(display-p3 1 0 0)', 'red;display:none', 'blue\\-500'])(
        'does not turn CSS syntax into a theme variable: %s',
        value => expect(__szColorVar(value)).toBe(value),
    );
});
