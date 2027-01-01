/**
 * HoverProvider — shows the generated Tailwind class string for a sz prop.
 *
 * When the cursor hovers inside a sz expression (JSX or HTML attr form), we:
 *   1. Extract the object text that contains the cursor (brace-balanced)
 *   2. Evaluate it safely with `new Function()` (read-only display)
 *   3. Call `transform()` from @csszyx/compiler
 *   4. Display the resulting className
 *
 * Falls back silently if the expression cannot be evaluated (dynamic values,
 * syntax errors, etc.) — hover simply doesn't appear.
 */

import { type SzObject, transform } from '@csszyx/compiler/browser';
import * as vscode from 'vscode';

import { extractSzObjectAt } from './parser.js';
import { parseObjectLiteralSafe } from './safe-eval.js';

/**
 * @param objText - Raw JS object literal text to evaluate
 * @returns Parsed SzObject or null if evaluation fails
 */
function evalObject(objText: string): SzObject | null {
    return parseObjectLiteralSafe(objText) as SzObject | null;
}

/**
 *
 */
export class SzHoverProvider implements vscode.HoverProvider {
    /**
     * Provide hover content showing the generated Tailwind classes for a sz prop.
     * @param document - The document being hovered
     * @param position - The cursor position at hover time
     * @returns Hover with generated class info, or undefined if not in a sz context
     */
    provideHover(
        document: vscode.TextDocument,
        position: vscode.Position,
    ): vscode.Hover | undefined {
        // The whole document: an object can be longer than any window around
        // the cursor, and the validator reads as much on every edit.
        const objText = extractSzObjectAt(document.getText(), document.offsetAt(position));
        if (!objText) {
            return undefined;
        }

        const szObj = evalObject(objText);
        if (!szObj) {
            return undefined;
        }

        let result: ReturnType<typeof transform>;
        try {
            result = transform(szObj);
        } catch {
            return undefined;
        }

        const md = new vscode.MarkdownString('', true);
        md.isTrusted = true;
        md.appendMarkdown('**CSSzyx** → generated classes:\n\n');
        md.appendCodeblock(result.className || '(empty)', 'plaintext');

        return new vscode.Hover(md);
    }
}
