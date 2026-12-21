// Unit tests for the changed-lines prose gate.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
    alertsOnChangedLines,
    miseValeVersion,
    pinnedValeVersion,
    proseFiles,
} from './check-changed-prose.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * One alert in the shape `vale --output=JSON` writes.
 *
 * @param line - Line of the alert.
 * @param severity - `error`, `warning` or `suggestion`.
 * @returns The alert.
 */
function alert(line, severity) {
    return { Line: line, Span: [3, 9], Severity: severity, Check: 'csszyx.Passive', Message: 'm' };
}

describe('the files the gate reads', () => {
    const listed = ['README.md', 'docs/specs', 'apps/docs/src/content/docs'];

    it('keeps a listed file and a Markdown file under a listed directory', () => {
        assert.deepEqual(
            proseFiles(
                ['README.md', 'docs/specs/a.md', 'apps/docs/src/content/docs/x/y.mdx'],
                listed,
            ),
            ['README.md', 'docs/specs/a.md', 'apps/docs/src/content/docs/x/y.mdx'],
        );
    });

    it('leaves out a file outside the list, and a directory name that only shares a prefix', () => {
        assert.deepEqual(
            proseFiles(['CONTRIBUTING.md', 'docs/specs-old/a.md', 'docs/README.md'], listed),
            [],
        );
    });

    it('leaves out a file under a listed directory that is not Markdown', () => {
        assert.deepEqual(proseFiles(['docs/specs/a.json', 'docs/specs/b.txt'], listed), []);
    });

    it('reads the list CI reads', () => {
        const list = JSON.parse(readFileSync(path.join(ROOT, '.vale/files.json'), 'utf8'));
        assert.deepEqual(proseFiles(['README.md'], list), ['README.md']);
    });
});

describe('alerts on changed lines', () => {
    const vale = {
        'docs/specs/a.md': [alert(4, 'warning'), alert(5, 'error'), alert(9, 'warning')],
        'README.md': [alert(1, 'warning')],
    };

    it('keeps the warnings and errors on a changed line, and only those', () => {
        const touched = new Map([['docs/specs/a.md', new Set([4, 5])]]);
        assert.deepEqual(
            alertsOnChangedLines(vale, touched).map(({ file, line, severity }) => [
                file,
                line,
                severity,
            ]),
            [
                ['docs/specs/a.md', 4, 'warning'],
                ['docs/specs/a.md', 5, 'error'],
            ],
        );
    });

    it('leaves out a suggestion, which CI does not report either', () => {
        const touched = new Map([['README.md', new Set([2])]]);
        assert.deepEqual(
            alertsOnChangedLines({ 'README.md': [alert(2, 'suggestion')] }, touched),
            [],
        );
    });

    it('reads a file Vale names with a leading ./ as the same file', () => {
        const touched = new Map([['README.md', new Set([1])]]);
        assert.equal(
            alertsOnChangedLines({ './README.md': [alert(1, 'warning')] }, touched).length,
            1,
        );
    });

    it('carries the column, the rule and the message through', () => {
        const touched = new Map([['README.md', new Set([1])]]);
        assert.deepEqual(alertsOnChangedLines(vale, touched), [
            {
                file: 'README.md',
                line: 1,
                column: 3,
                severity: 'warning',
                check: 'csszyx.Passive',
                message: 'm',
            },
        ]);
    });
});

describe('the Vale version CI pins', () => {
    it('is read from the step that runs vale-action', () => {
        const ci = [
            'jobs:',
            '  prose:',
            '    steps:',
            '      - uses: actions/checkout@abc',
            '      - uses: errata-ai/vale-action@def # v3.0.0',
            '        with:',
            '          version: 3.19.0',
        ].join('\n');
        assert.equal(pinnedValeVersion(ci), '3.19.0');
    });

    it('is null when no step runs vale-action', () => {
        assert.equal(pinnedValeVersion('jobs:\n  prose:\n    steps: []\n'), null);
    });

    it('is a version in the workflow this repository has', () => {
        const ci = readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
        assert.match(pinnedValeVersion(ci) ?? '', /^\d+\.\d+\.\d+$/);
    });
});

describe('the Vale version mise installs', () => {
    it('is read from the aqua entry', () => {
        assert.equal(
            miseValeVersion('[tools]\nnode = "24"\n"aqua:errata-ai/vale" = "3.19.0"\n'),
            '3.19.0',
        );
    });

    it('is null when .mise.toml has no Vale entry', () => {
        assert.equal(miseValeVersion('[tools]\nnode = "24"\n'), null);
    });

    // The host and the devcontainer install Vale from .mise.toml, CI from the
    // workflow; the same version in both is what makes a local run CI's answer.
    it('is the version CI pins', () => {
        const ci = readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
        const mise = readFileSync(path.join(ROOT, '.mise.toml'), 'utf8');
        assert.equal(miseValeVersion(mise), pinnedValeVersion(ci));
    });
});
