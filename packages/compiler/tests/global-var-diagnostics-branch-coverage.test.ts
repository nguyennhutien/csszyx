import { describe, expect, it } from 'vitest';

import { GLOBAL_VAR_SCANNERS, scanOneFile } from './engine-parity-harness.js';

/**
 * Complementary branch-coverage suite for the out-of-band global-variable
 * scanner. Each case drives a specific decision the primary suite never reaches
 * (parser errors, nested sz attributes, non-identifier declarators, computed /
 * argument-less style methods, non-object style values, filtered className
 * tokens, namespaced attributes, numeric object keys, dynamic className
 * expressions) and asserts the concrete diagnostics produced.
 */
describe.each(GLOBAL_VAR_SCANNERS)(
    'scanGlobalVarUsages — branch coverage on the %s artifact',
    (_name, scan) => {
        const scanGlobalVarUsages = scanOneFile(scan);

        it('reports a file the parser rejects as one parse-error record at the first error', () => {
            // Contains `--` and `var(` so the early-out is skipped and the parser
            // runs. The file cannot be checked for any token, so the token filter
            // does not hide the record.
            expect(
                scanGlobalVarUsages('const = var(--broken);\nconst = 1;', '/repo/src/bad.ts', {
                    tokens: ['--brand'],
                }),
            ).toEqual([
                {
                    kind: 'parse-error',
                    name: '',
                    location: { filePath: '/repo/src/bad.ts', line: 1, column: 7 },
                    message:
                        'the file could not be parsed (Unexpected token), so its global custom-property usages cannot be checked.',
                },
            ]);
        });

        it.each([65, 20_000])(
            'reports a file nested %i deep as one parse-error record, unparsed',
            depth => {
                const source = `const t = ${'('.repeat(depth)}'--brand'${')'.repeat(depth)};\nel.style.setProperty(t, 'red');`;

                expect(scanGlobalVarUsages(source, '/repo/src/deep.ts')).toEqual([
                    {
                        kind: 'parse-error',
                        name: '',
                        location: { filePath: '/repo/src/deep.ts', line: 1, column: 1 },
                        message: `the file is nested ${depth} levels deep, past the limit of 64, so its global custom-property usages cannot be checked.`,
                    },
                ]);
            },
        );

        it('reads JSX in a plain .js file, as the transform does', () => {
            const source = "const A = () => <div style={{ '--brand-js': 1 }} />;";

            expect(
                scanGlobalVarUsages(source, '/repo/src/App.js').map(usage => [
                    usage.kind,
                    usage.name,
                ]),
            ).toEqual([['jsx-style-key', '--brand-js']]);
        });

        it('does not parse a file without custom-property syntax, even a broken one', () => {
            expect(scanGlobalVarUsages('const = ;', '/repo/src/bad.ts')).toEqual([]);
        });

        it('does not report sz strings whether the sz prop is top-level or nested in another attribute', () => {
            const source = `
const A = () => (
  <div sz={{ bg: '--top-level' }}>
    <Wrap icon={<span sz={{ bg: '--nested-in-attr' }} />} />
  </div>
);
`;
            // The nested <span sz> attribute has a JSXAttribute ancestor (icon),
            // exercising the ancestor-walk guard; neither sz value is reported.
            expect(scanGlobalVarUsages(source, '/repo/src/App.tsx')).toEqual([]);
        });

        it('ignores destructuring and uninitialized declarators when resolving const strings', () => {
            const source = `
const { a } = obj;
let later;
const token = '--brand-resolved';
document.documentElement.style.setProperty(token, color);
`;
            const diagnostics = scanGlobalVarUsages(source, '/repo/src/theme.ts');

            expect(diagnostics.map(diagnostic => [diagnostic.kind, diagnostic.name])).toEqual([
                ['style-set-property', '--brand-resolved'],
            ]);
        });

        it('handles plain calls, non-style methods, computed/argument-less/dynamic style methods', () => {
            const source = `
const known = '--brand-known';
plainCall('--not-a-method');
el.classList.add('--not-style-method');
el.style['setProperty']('--brand-computed', color);
el.style.removeProperty();
el.style.setProperty(unknownVar, color);
el.style.setProperty(\`--brand-template\`, color);
el.style.setProperty(known, color);
`;
            const diagnostics = scanGlobalVarUsages(source, '/repo/src/theme.ts');

            // Only the computed-member call and the const-resolved call are real
            // out-of-band setProperty usages.
            expect(diagnostics.map(diagnostic => [diagnostic.kind, diagnostic.name])).toEqual([
                ['style-set-property', '--brand-computed'],
                ['style-set-property', '--brand-known'],
            ]);
        });

        it('skips non-object and string-literal JSX style attributes', () => {
            const source = `
const A = ({ dynamicStyle }) => (
  <>
    <div style={dynamicStyle} />
    <div style="--brand-inline: 1" />
    <div style={{ 123: color, color: 'red', '--brand-key': color }} />
  </>
);
`;
            const diagnostics = scanGlobalVarUsages(source, '/repo/src/App.tsx');

            // Only the object-literal style with a real `--` string key reports.
            expect(diagnostics.map(diagnostic => [diagnostic.kind, diagnostic.name])).toEqual([
                ['jsx-style-key', '--brand-key'],
            ]);
        });

        it('returns empty for source containing no custom-property syntax at all', () => {
            expect(
                scanGlobalVarUsages('const plain = compute(1, 2);', '/repo/src/plain.ts'),
            ).toEqual([]);
        });

        it('classifies getPropertyValue and removeProperty style-method kinds', () => {
            const source = `
element.style.getPropertyValue('--brand-get');
element.style.removeProperty('--brand-remove');
`;
            const diagnostics = scanGlobalVarUsages(source, '/repo/src/theme.ts');

            expect(diagnostics.map(diagnostic => [diagnostic.kind, diagnostic.name])).toEqual([
                ['style-get-property', '--brand-get'],
                ['style-remove-property', '--brand-remove'],
            ]);
        });

        it('reports spread style objects, computed keys, and quoted className expressions', () => {
            const source = `
const brandKey = '--brand-computed-key';
const A = ({ color, base }) => (
  <>
    <div style={{ ...base, [brandKey]: color, '--brand-literal': color }} />
    <div className={'bg-[var(--brand-quoted)]'} />
  </>
);
`;
            const diagnostics = scanGlobalVarUsages(source, '/repo/src/App.tsx');

            expect(diagnostics.map(diagnostic => [diagnostic.kind, diagnostic.name])).toEqual([
                ['jsx-style-key', '--brand-computed-key'],
                ['jsx-style-key', '--brand-literal'],
                ['class-string-var-reference', '--brand-quoted'],
            ]);
        });

        it('handles filtered tokens, namespaced attributes, boolean/dynamic/template classNames', () => {
            const source = `
const A = ({ cls }) => (
  <>
    <a xlink:href="var(--namespaced)" className="bg-[var(--filtered-out)]" />
    <input className />
    <div className={cls} />
    <div className={\`text-[var(--template-token)] \${cls}\`} />
  </>
);
`;
            // The candidate filter drops --filtered-out; the namespaced attribute has
            // no plain identifier name; boolean/dynamic classNames yield no strings.
            const diagnostics = scanGlobalVarUsages(source, '/repo/src/App.tsx', {
                tokens: ['--template-token'],
            });

            expect(diagnostics.map(diagnostic => [diagnostic.kind, diagnostic.name])).toEqual([
                ['class-string-var-reference', '--template-token'],
            ]);
        });
    },
);
