/**
 * csszyx/dynamic — Runtime CSS injection engine.
 *
 * Re-exports @csszyx/dynamic for use via the umbrella package.
 *
 * @example
 * import { dynamic, preloadManifest } from 'csszyx/dynamic';
 * import { useSz } from 'csszyx/dynamic/react';
 */
export type { CSSManifest, SzObject, Tier, VariantTable } from '@csszyx/dynamic';
// registerVariantTable: the build's variant table module imports it from here
// when the project installed the umbrella alone (ADR 0039).
export { cleanup, dynamic, preloadManifest, registerVariantTable } from '@csszyx/dynamic';
