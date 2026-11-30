/**
 * `group-*` and `peer-*` in the mangled production build (TASK-13.76).
 *
 * The build renames every class it owns. A `group-hover:` rule selects its
 * marker by name, so the marker the element carries and the one the rule
 * selects must agree, whether the build wrote them or `dynamic()` did. Each
 * case puts a marker and a styled element side by side: static padding is
 * 32px, a runtime one 13px, and an element whose rule did not match keeps 0.
 */
import { expect, test } from '@playwright/test';

const CASES = [
    ['group-static-static', '32px'],
    ['group-static-runtime', '13px'],
    ['group-runtime-static', '32px'],
    ['group-runtime-runtime', '13px'],
    ['peer-static-static', '32px'],
    ['peer-static-runtime', '13px'],
    ['peer-runtime-static', '32px'],
    ['peer-runtime-runtime', '13px'],
] as const;

test.describe('group-* and peer-* under mangle', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/?page=group-peer');
        await page.waitForSelector('[data-testid="group-static-static"]');
    });

    test('the build mangles the classes around the markers', async ({ page }) => {
        // A build that renamed nothing would pass every case below for free.
        const span = page.locator('[data-testid="group-static-static"] span');
        await expect(span).not.toHaveClass(/group-hover/);
    });

    for (const [id, padding] of CASES) {
        test(`${id} pads ${padding}`, async ({ page }) => {
            const box = page.locator(`[data-testid="${id}"]`);
            const span = box.locator('span');
            if (id.startsWith('group')) {
                // Styled by the state, not by the class alone.
                await expect(span).toHaveCSS('padding-top', '0px');
                await box.hover();
            }
            await expect(span).toHaveCSS('padding-top', padding);
        });
    }
});
