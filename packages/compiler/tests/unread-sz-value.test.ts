/**
 * What the build says about an `sz` value it leaves to the runtime.
 *
 * A class has CSS only when the build read it, so the finding follows what was
 * read: one at each value the build could not read, none when it read all of
 * them. The shape of the whole expression decides neither.
 */
import { describe, expect, it } from 'vitest';
import { ENGINES } from './engine-parity-harness.js';

const RUNTIME = "import { szr, szv } from '@csszyx/runtime';\n";

/**
 * The findings of one source, each with the source text it points at.
 *
 * @param engine - Engine entry under test.
 * @param source - The module source.
 * @returns One line per finding: code, site, shape, detail, text.
 */
function findingsOf(engine: (typeof ENGINES)[number][1], source: string): string[] {
    const result = engine(source, { filename: '/p/a.tsx', rootDir: '/p' });
    const lines = source.split('\n');
    return (result.issues ?? []).map(issue => {
        const args = issue?.args as Record<string, unknown> | undefined;
        const at = lines[(issue?.line ?? 1) - 1].slice((issue?.column ?? 1) - 1);
        const word = /^[\w.]+|^./.exec(at)?.[0];
        return [issue?.code, args?.site, args?.shape, args?.detail, `@${word}`]
            .filter(part => part !== undefined && part !== '')
            .join(' ');
    });
}

/**
 * One component whose element carries an `sz`.
 *
 * @param value - The `sz` expression.
 * @param before - Statements ahead of the return.
 * @returns The module source.
 */
const component = (value: string, before = ''): string =>
    `export const A = ({ on, x, y }) => { ${before} return <i sz={${value}} />; };`;

describe.each(ENGINES)('an sz value the build cannot read (%s)', (_name, engine) => {
    it.each([
        ['a forwarded prop', 'x', '', ['fallback-nudge sz identifier x @x']],
        ['one side of a ternary', 'on ? { m: 1 } : x', '', ['fallback-nudge sz identifier x @x']],
        ['a guarded name', 'on && x', '', ['fallback-nudge sz identifier x @x']],
        ['a member read', 'on ? x.card : { m: 1 }', '', ['fallback-nudge sz member @x.card']],
        ['a call', 'on ? look() : { m: 1 }', '', ['fallback-nudge sz call look @look']],
        ['one member', 'on ? { p: x } : { m: 1 }', '', ['fallback-nudge sz identifier x @x']],
        [
            'a member of a nested object',
            "on ? { bg: { color: x, op: 50 }, 'hover': { p: y } } : { m: 1 }",
            '',
            ['fallback-nudge sz identifier x @x', 'fallback-nudge sz identifier y @y'],
        ],
        ['a computed key', 'on ? { [x]: 4 } : { m: 1 }', '', ['fallback-nudge sz identifier x @x']],
        [
            'a computed key under a property',
            'on ? { bg: { [x]: 1 } } : { m: 1 }',
            '',
            ['fallback-nudge sz identifier x @x'],
        ],
        [
            'a class string beside an object',
            "on ? 'card wide' : x",
            '',
            ["fallback-nudge sz other StringLiteral @'", 'fallback-nudge sz identifier x @x'],
        ],
        [
            'a spread in a branch',
            'on ? { ...x, p: 2 } : { m: 1 }',
            '',
            ['fallback-nudge sz identifier x @x'],
        ],
        [
            'a name behind a const',
            's',
            'const s = on ? { m: 1 } : x;',
            ['fallback-nudge sz identifier x @x'],
        ],
    ])('names %s where it is written', (_shape, value, before, expected) => {
        expect(findingsOf(engine, component(value, before))).toEqual(expected);
    });

    it('names a value two elements read once', () => {
        const source =
            'export const A = ({ x }) => { const s = { p: x }; return <><i sz={s} /><b sz={s} /></>; };';
        expect(findingsOf(engine, source)).toEqual(['fallback-nudge sz identifier x @x']);
    });

    it.each([
        ['a ternary inside a branch', 'on ? { m: x ? 1 : 2 } : { m: 3 }', ''],
        ['a const whose value is a ternary', 's', 'const s = { m: on ? 1 : 2 };'],
        ['an array element with two ternaries', '[{ m: 1 }, { p: on ? 1 : 2, w: x ? 1 : 2 }]', ''],
        ['a branch with no style', 'on ? { m: x ? 1 : 2 } : undefined', ''],
        ['a szr call', 'szr({ m: 1 })', ''],
        ['a dynamic call, whose rules the browser injects', 'dynamic(x)', ''],
    ])('says nothing of %s, which it read whole', (_shape, value, before) => {
        expect(findingsOf(engine, RUNTIME + component(value, before))).toEqual([]);
    });
});

describe.each(ENGINES)('an unread value in an sz array (%s)', (_name, engine) => {
    it.each([
        ['a name', '[{ m: 1 }, x]'],
        ['a member read', '[{ m: 1 }, x?.card]'],
        ['a guarded name', '[{ m: 1 }, on && x]'],
        ['a call', '[{ m: 1 }, look(x)]'],
    ])('says nothing of %s, which may hold a class string', (_shape, value) => {
        expect(findingsOf(engine, component(value))).toEqual([]);
    });

    it.each([
        ['an object element', '[{ m: 1 }, { p: x }]', ['fallback-nudge sz-array-element @{']],
        ['a guarded object', '[{ m: 1 }, on && { p: x }]', ['fallback-nudge sz identifier x @x']],
        ['a branch', '[{ m: 1 }, on ? { p: x } : y]', ['fallback-nudge sz identifier x @x']],
        ['an array spread', '[{ m: 1 }, ...x]', ['fallback-nudge sz identifier x @x']],
    ])('reports %s once', (_shape, value, expected) => {
        expect(findingsOf(engine, component(value))).toEqual(expected);
    });
});

describe.each(ENGINES)('a value a stronger finding already names (%s)', (_name, engine) => {
    it.each([
        ['a spread', '{ ...x, m: 1 }', ['unresolvable-spread @{']],
        ['a variant key', '{ m: 1, hover: x }', ['fallback-missing-css sz-variant-key @hover']],
        [
            'a variant key in a branch',
            'on ? { m: 1, hover: x } : { p: 2 }',
            ['fallback-missing-css sz-variant-key @hover'],
        ],
        ['a szr argument', 'szr(x)', ['fallback-missing-css szr identifier x @x']],
    ])('reports %s once', (_shape, value, expected) => {
        expect(findingsOf(engine, RUNTIME + component(value))).toEqual(expected);
    });

    it('still names an unread value beside a variant key', () => {
        expect(findingsOf(engine, component('on ? { m: 1, hover: x } : y'))).toEqual(
            expect.arrayContaining([
                'fallback-missing-css sz-variant-key @hover',
                'fallback-nudge sz identifier y @y',
            ]),
        );
    });

    it('reports an unread import as missing CSS and not a second time', () => {
        const source = "import { s } from './s';\nexport const A = () => <i sz={s} />;";
        expect(findingsOf(engine, source)).toEqual(['fallback-missing-css sz import s @s']);
    });
});

describe.each(ENGINES)('a szv factory called inside sz (%s)', (_name, engine) => {
    const call = 'export const A = ({ c }) => <i sz={t({ c })} />;';
    const READ = '{ variants: { c: { a: { m: 1 }, b: { m: 2 } } } }';
    const OVERLAP = '{ base: { m: 9 }, variants: { c: { a: { m: 1 }, b: { m: 2 } } } }';

    it.each([
        ['compiles', READ],
        ['sets one property twice', OVERLAP],
    ])('says nothing when the config %s, since its classes were read', (_shape, config) => {
        expect(findingsOf(engine, `${RUNTIME}const t = szv(${config});\n${call}`)).toEqual([]);
    });

    it('says nothing of an szr call to a factory that sets one property twice', () => {
        // It compiles no table, and the runtime writes classes the build read.
        const source = `${RUNTIME}const t = szv(${OVERLAP});\nexport const c = szr(t({ c: x }));`;
        const result = engine(source, { filename: '/p/a.tsx', rootDir: '/p' });
        expect([...(result.classes ?? [])]).toEqual(['m-9', 'm-1', 'm-2']);
        expect(result.issues).toEqual([]);
    });

    it('says nothing of an szr call to such a factory from another module', () => {
        const source = `${RUNTIME}import { t } from './styles';\nexport const c = szr(t({ c: x }));`;
        const config = { base: { m: 9 }, variants: { c: { a: { m: 1 } } } };
        const result = engine(source, {
            filename: '/p/a.tsx',
            rootDir: '/p',
            crossModuleStatics: { './styles': { t: config } },
        });
        expect(result.issues).toEqual([]);
    });

    it.each([
        ['in an sz array', '<i sz={[{ p: 1 }, szr(t({ c: x }))]} />'],
        ['beside a call at runtime', '[szr(t({ c: x })), t(x)]'],
    ])('says nothing of an szr call %s, which reads no table', (_shape, use) => {
        const source = `${RUNTIME}const t = szv(${READ});\nexport const A = ({ x }) => ${use};`;
        const result = engine(source, { filename: '/p/a.tsx', rootDir: '/p' });
        expect(result.code ?? source).toContain('szr(t({ c: x }))');
        expect([...(result.classes ?? [])]).toEqual(expect.arrayContaining(['m-1', 'm-2']));
        expect(result.issues).toEqual([]);
    });

    it('names the place in a config it could not read', () => {
        const source = `${RUNTIME}const t = szv({ base: { color: pick() }, variants: { c: { a: { m: 1 } } } });\n${call}`;
        const { issues } = engine(source, { filename: '/p/a.tsx', rootDir: '/p' });
        expect(issues?.map(issue => [issue?.code, issue?.args])).toEqual([
            [
                'fallback-nudge',
                { site: 'sz', shape: 'szv-factory', detail: 't', path: 'base.color' },
            ],
        ]);
    });

    it.each([
        ['compiles', { variants: { c: { a: { m: 1 }, b: { m: 2 } } } }],
        ['sets one property twice', { base: { m: 9 }, variants: { c: { a: { m: 1 } } } }],
    ])('says nothing of an imported factory whose config %s', (_shape, config) => {
        const result = engine(`import { t } from './styles';\n${call}`, {
            filename: '/p/a.tsx',
            rootDir: '/p',
            crossModuleStatics: { './styles': { t: config } },
        });
        expect(result.issues).toEqual([]);
    });
});

describe.each(ENGINES)(
    'a call that only shares its name with a read factory (%s)',
    (_name, engine) => {
        const READ = 'szv({ variants: { c: { a: { m: 1 } } } })';
        const UNREAD = 'szv({ base: { p: pick() }, variants: { c: { a: { m: 2 } } } })';

        it.each([
            [
                'a parameter',
                `const t = ${READ};\nexport const A = ({ t }) => <i sz={t(1)} />;`,
                't @t',
            ],
            [
                'a method',
                `const t = ${READ};\nexport const A = ({ x }) => <i sz={x.t(1)} />;`,
                't @x.t',
            ],
            [
                'a method of the factory',
                `const t = ${READ};\nexport const A = () => <i sz={t.t(1)} />;`,
                't @t.t',
            ],
            [
                'a name written to again',
                `let t = ${READ};\nt = other;\nexport const A = () => <i sz={t(1)} />;`,
                't @t',
            ],
            [
                'a method named `dynamic`',
                'export const A = ({ x }) => <i sz={x.dynamic(1)} />;',
                'dynamic @x.dynamic',
            ],
        ])('reports %s', (_shape, source, named) => {
            const found = findingsOf(engine, RUNTIME + source);
            expect(found).toEqual([`fallback-nudge sz call ${named}`]);
        });

        it.each([
            ['a parameter', '({ t }) => szr(t(1))'],
            ['a method', '({ x }) => szr(x.t(1))'],
        ])('reports %s in an szr call', (_shape, use) => {
            const source = `${RUNTIME}const t = ${READ};\nexport const a = ${use};`;
            expect(findingsOf(engine, source)).toEqual([
                expect.stringMatching(/^fallback-missing-css szr call t @/),
            ]);
        });

        it('tells two factories of one name apart, each in its own function', () => {
            const one = (name: string, config: string): string =>
                `export const ${name} = ({ c }) => { const t = ${config}; return szr(t({ c })); };\n`;
            for (const source of [
                one('A', READ) + one('B', UNREAD),
                one('B', UNREAD) + one('A', READ),
            ]) {
                const { issues } = engine(RUNTIME + source, {
                    filename: '/p/a.tsx',
                    rootDir: '/p',
                });
                expect(issues?.map(issue => issue?.args)).toEqual([
                    { site: 'szr', shape: 'szv-factory', detail: 't', path: 'base.p' },
                ]);
            }
        });

        it('knows a factory that hides an outer binding of its name', () => {
            const inner = (outer: string, config: string): string =>
                `${RUNTIME}${outer} = ({ c }) => { const t = ${config}; return szr(t({ c })); };`;
            const hiding = `const t = ${READ};\nexport const A`;
            const hidden = `const t = ${UNREAD};\nexport const A`;
            for (const outer of ['export const t', hidden, 'const t = other;\nexport const A']) {
                expect(findingsOf(engine, inner(outer, READ))).toEqual([]);
            }
            expect(findingsOf(engine, inner(hiding, UNREAD))).toEqual([
                expect.stringMatching(/^fallback-missing-css szr szv-factory t /),
            ]);
        });

        it('takes no side between two declarations in one scope', () => {
            const source = `${RUNTIME}var t = ${READ};\nvar t = ${UNREAD};\nexport const a = szr(t({ c: x }));`;
            expect(findingsOf(engine, source)).toHaveLength(1);
        });

        it('knows a factory declared below the component that calls it', () => {
            const source = `${RUNTIME}export const A = ({ c }) => <i sz={t({ c })} />;\nconst t = ${READ};`;
            expect(findingsOf(engine, source)).toEqual([]);
        });

        it('reports a parameter that hides an imported factory', () => {
            const result = engine(
                "import { t } from './styles';\nexport const A = ({ t }) => <i sz={t(1)} />;",
                {
                    filename: '/p/a.tsx',
                    rootDir: '/p',
                    crossModuleStatics: { './styles': { t: { variants: { c: { a: { m: 1 } } } } } },
                },
            );
            expect(result.issues?.map(issue => issue?.code)).toEqual(['fallback-nudge']);
        });
    },
);

describe.each(ENGINES)(
    'an object with more readings than the build keeps (%s)',
    (_name, engine) => {
        const ways = (count: number, value: (at: number) => string): string =>
            Array.from({ length: count - 1 }, (_, at) => `x === ${at} ? ${value(at)} : `).join('') +
            value(count - 1);
        const object = (colors: number, opacities: number): string => {
            const color = ways(colors, at => `'red-${at + 1}00'`);
            const op = ways(opacities, at => String(at + 1));
            return component(`{ bg: { color: ${color}, op: ${op} } }`);
        };

        it('is reported, since the classes past the limit were not collected', () => {
            expect(findingsOf(engine, object(9, 9))).toEqual([
                'fallback-nudge sz other ConditionalExpression @x',
            ]);
        });

        it('is not reported at the limit', () => {
            expect(findingsOf(engine, object(8, 8))).toEqual([]);
        });
    },
);
