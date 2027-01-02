/**
 * @csszyx/compiler - TypeScript type definitions for sz prop.
 *
 * This module provides comprehensive type definitions for the sz prop
 * to enable IntelliSense, autocompletion, and type safety.
 *
 * @module @csszyx/compiler/types
 */

import type * as CSS from 'csstype';

// ============================================================================
// Custom Theme Augmentation
// ============================================================================

/**
 * Augmentable interface for user-defined Tailwind v4 design tokens.
 *
 * Users (or the theme-scanner plugin) extend this via module augmentation so
 * that custom tokens appear in sz prop IntelliSense without requiring
 * changes to the core types.
 *
 * @example
 * // In the file `build.themeTypes` names, which the build writes;
 * // an augmentation written by hand names the same module.
 * declare module 'csszyx' {
 *   interface CustomTheme {
 *     colors: 'brand' | 'brand-dark';
 *     spacings: 'xl' | '2xs';
 *   }
 * }
 *
 * biome-ignore lint/suspicious/noEmptyInterface: this empty interface is the module-augmentation anchor.
 */
export interface CustomTheme {}

/** Extracts custom color tokens from CustomTheme, or never if not defined. */
type CT_Colors = CustomTheme extends { colors: infer T } ? T : never;
/** Extracts custom spacing tokens from CustomTheme, or never if not defined. */
type CT_Spacings = CustomTheme extends { spacings: infer T } ? T : never;
/** Extracts custom font tokens from CustomTheme, or never if not defined. */
type CT_Fonts = CustomTheme extends { fonts: infer T } ? T : never;
/** Extracts custom text-size tokens from CustomTheme, or never if not defined. */
type CT_TextSizes = CustomTheme extends { textSizes: infer T } ? T : never;
/** Extracts custom font-weight tokens from CustomTheme, or never if not defined. */
type CT_FontWeights = CustomTheme extends { fontWeights: infer T } ? T : never;
/** Extracts custom border-radius tokens from CustomTheme, or never if not defined. */
type CT_Radii = CustomTheme extends { radii: infer T } ? T : never;
/** Extracts custom shadow tokens from CustomTheme, or never if not defined. */
type CT_Shadows = CustomTheme extends { shadows: infer T } ? T : never;
/** Extracts custom animation tokens (--animate-*), or never if not defined. */
type CT_Animations = CustomTheme extends { animations: infer T } ? T : never;
/** Extracts custom timing-function tokens (--ease-*), or never if not defined. */
type CT_Easings = CustomTheme extends { easings: infer T } ? T : never;
/** Extracts custom blur tokens (--blur-*), or never if not defined. */
type CT_Blurs = CustomTheme extends { blurs: infer T } ? T : never;
/** Extracts custom drop-shadow tokens (--drop-shadow-*), or never if not defined. */
type CT_DropShadows = CustomTheme extends { dropShadows: infer T } ? T : never;
/** Extracts custom inset-shadow tokens (--inset-shadow-*), or never if not defined. */
type CT_InsetShadows = CustomTheme extends { insetShadows: infer T } ? T : never;
/** Extracts custom text-shadow tokens (--text-shadow-*), or never if not defined. */
type CT_TextShadows = CustomTheme extends { textShadows: infer T } ? T : never;
/** Extracts custom letter-spacing tokens (--tracking-*), or never if not defined. */
type CT_Trackings = CustomTheme extends { trackings: infer T } ? T : never;
/** Extracts custom line-height tokens (--leading-*), or never if not defined. */
type CT_Leadings = CustomTheme extends { leadings: infer T } ? T : never;
/** Extracts custom perspective tokens (--perspective-*), or never if not defined. */
type CT_Perspectives = CustomTheme extends { perspectives: infer T } ? T : never;
/** Extracts custom aspect-ratio tokens (--aspect-*), or never if not defined. */
type CT_Aspects = CustomTheme extends { aspects: infer T } ? T : never;
/** Extracts custom container sizes (--container-*), or never if not defined. */
type CT_Containers = CustomTheme extends { containers: infer T } ? T : never;

// ============================================================================
// Helper Types
// ============================================================================

/**
 * Tailwind v4 spacing scale.
 *
 * Common preset values are listed for IDE autocomplete. Any number is valid —
 * Tailwind v4's dynamic spacing system resolves n to `calc(var(--spacing) * n)`
 * (e.g. w-13, w-92, p-1.5, p-2.5 are all valid).
 */
export type SpacingScale =
    | 0
    | 0.5
    | 1
    | 1.5
    | 2
    | 2.5
    | 3
    | 3.5
    | 4
    | 5
    | 6
    | 7
    | 8
    | 9
    | 10
    | 11
    | 12
    | 14
    | 16
    | 20
    | 24
    | 28
    | 32
    | 36
    | 40
    | 44
    | 48
    | 52
    | 56
    | 60
    | 64
    | 72
    | 80
    | 96
    | (number & {}); // Tailwind v4: any positive number is valid

/**
 * Spacing value that can be scale, keyword, arbitrary, or custom token.
 * `auto` is not named here: Tailwind serves it on margins and insets only.
 */
export type SpacingValue = SpacingScale | 'px' | CT_Spacings | (number & {}) | (string & {});

/**
 * A spacing value that may be negative. Any number is written `number & {}`: a
 * bare `number` would take the scale's numbers out of the completions.
 */
export type NegativeSpacingValue = SpacingValue | (number & {});

/** A margin or an inset: a spacing value, or `auto`. */
type AutoSpacingValue = NegativeSpacingValue | 'auto';

/** Shared overflow utility values. */
type OverflowValue = Keyword<'auto' | 'hidden' | 'clip' | 'visible' | 'scroll'>;

/** Shared overscroll utility values. */
type OverscrollValue = Keyword<'auto' | 'contain' | 'none'>;

/** Shared explicit grid line value. */
type GridLineValue =
    | 'auto'
    | 1
    | 2
    | 3
    | 4
    | 5
    | 6
    | 7
    | 8
    | 9
    | 10
    | 11
    | 12
    | 13
    | number
    | (string & {});

/** Shared minimum and maximum height value. */
type HeightBoundaryValue =
    | SpacingScale
    | 'px'
    | 'full'
    | 'screen'
    | 'svh'
    | 'lvh'
    | 'dvh'
    | 'min'
    | 'max'
    | 'fit'
    | (string & {});

/**
 * Shared border-width shorthand value. Which numbers have CSS is the project's
 * Tailwind to say, so here and on the other keys with `(number & {})` the type
 * takes any and `csszyx check` reports one that has none; `& {}` keeps the
 * listed literals in completion.
 */
type BorderWidthValue = boolean | 0 | 1 | 2 | 4 | 8 | (number & {}) | (string & {});

/** Shared filter value: a boolean, a percentage or an arbitrary value. */
type BinaryFilterValue = boolean | 0 | (number & {}) | (string & {});

/** A `filter` or `backdrop-filter` list written whole. */
type FilterListValue = 'none' | (string & {});

/** Shared transition duration and delay scale. */
type TransitionTimeValue =
    | 0
    | 75
    | 100
    | 150
    | 200
    | 300
    | 500
    | 700
    | 1000
    | number
    | (string & {});

/** Tailwind color names */
export type ColorName =
    | 'inherit'
    | 'current'
    | 'transparent'
    | 'black'
    | 'white'
    | 'slate'
    | 'gray'
    | 'zinc'
    | 'neutral'
    | 'stone'
    | 'red'
    | 'orange'
    | 'amber'
    | 'yellow'
    | 'lime'
    | 'green'
    | 'emerald'
    | 'teal'
    | 'cyan'
    | 'sky'
    | 'blue'
    | 'indigo'
    | 'violet'
    | 'purple'
    | 'fuchsia'
    | 'pink'
    | 'rose'
    | 'mauve'
    | 'olive'
    | 'mist'
    | 'taupe';

/** The colors that come in shades: `red-500`, and no `black-500`. */
type ShadedColorName = Exclude<
    ColorName,
    'inherit' | 'current' | 'transparent' | 'black' | 'white'
>;

/** Tailwind color shades */
export type ColorShade = 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950;

/** Color value (string-based) */
export type ColorValue =
    | 'inherit'
    | 'current'
    | 'transparent'
    | 'black'
    | 'white'
    | `${ShadedColorName}-${ColorShade}`
    | CT_Colors
    | (string & {});

/** Color object with opacity */
export interface ColorObjectValue {
    color: ColorValue;
    op?: number | (string & {});
}

/** Union type for all color properties */
export type ColorPropValue = ColorValue | ColorObjectValue;

/** Container size names, Tailwind's and the project's `--container-*` */
export type ContainerSize =
    | CT_Containers
    | '3xs'
    | '2xs'
    | 'xs'
    | 'sm'
    | 'md'
    | 'lg'
    | 'xl'
    | '2xl'
    | '3xl'
    | '4xl'
    | '5xl'
    | '6xl'
    | '7xl';

/**
 * Fraction values for sizing/layout props.
 *
 * Common fractions are listed for IDE autocomplete. Any `n/m` string is valid —
 * Tailwind v4 accepts arbitrary numerator/denominator (e.g. '3/7', '5/9', '11/16').
 */
export type FractionValue =
    | '1/2'
    | '1/3'
    | '2/3'
    | '1/4'
    | '2/4'
    | '3/4'
    | '1/5'
    | '2/5'
    | '3/5'
    | '4/5'
    | '1/6'
    | '2/6'
    | '3/6'
    | '4/6'
    | '5/6'
    | '1/12'
    | '2/12'
    | '3/12'
    | '4/12'
    | '5/12'
    | '6/12'
    | '7/12'
    | '8/12'
    | '9/12'
    | '10/12'
    | '11/12'
    | (string & {}); // Tailwind v4: any n/m fraction is valid

/** Border radius keywords */
export type BorderRadiusValue =
    | 'none'
    | 'sm'
    | 'md'
    | 'lg'
    | 'xl'
    | '2xl'
    | '3xl'
    | 'full'
    | CT_Radii
    | true
    | (string & {});

/** The box-shadow sizes. */
type ShadowKeyword =
    | '2xs'
    | 'xs'
    | 'sm'
    | 'md'
    | 'lg'
    | 'xl'
    | '2xl'
    | 'inner'
    | 'none'
    | true
    | (string & {});

/** The inset-shadow sizes, and the project's `--inset-shadow-*` tokens. */
type InsetShadowSize = '2xs' | 'xs' | 'sm' | 'none' | true | CT_InsetShadows | (string & {});

/** The text-shadow sizes, and the project's `--text-shadow-*` tokens. */
type TextShadowSize =
    | '2xs'
    | 'xs'
    | 'sm'
    | 'md'
    | 'lg'
    | 'none'
    | true
    | CT_TextShadows
    | (string & {});

/**
 * A shadow size with its alpha: `{ size: 'sm', op: 50 }` writes
 * `shadow-sm/50`, which sets the shadow's alpha to 50% (the theme's shadows
 * use 5% to 25%); the shadow's colour is its own key, `shadowColor`.
 * `size` names a size, never the bare `true` of the shorthand.
 */
export interface ShadowSizeObject<Size> {
    size: Exclude<Size, true>;
    op?: number | (string & {});
}

/** The drop-shadow sizes, and the project's `--drop-shadow-*` tokens. */
type DropShadowSize =
    | 'xs'
    | 'sm'
    | 'md'
    | 'lg'
    | 'xl'
    | '2xl'
    | 'none'
    | true
    | CT_DropShadows
    | (string & {});

/** Shadow keywords, and the project's `--shadow-*` tokens. */
export type ShadowValue = ShadowKeyword | CT_Shadows | ShadowSizeObject<ShadowKeyword | CT_Shadows>;

/**
 * A key's keywords, each alone and with the `!` of an important class:
 * `objectFit: 'contain!'` → `object-contain!`.
 */
type Keyword<T extends string> = T | `${T}!`;

/** A `display` value. */
type DisplayKeyword =
    | 'block'
    | 'inline-block'
    | 'inline'
    | 'flex'
    | 'inline-flex'
    | 'grid'
    | 'inline-grid'
    | 'contents'
    | 'table'
    | 'inline-table'
    | 'table-caption'
    | 'table-cell'
    | 'table-column'
    | 'table-column-group'
    | 'table-footer-group'
    | 'table-header-group'
    | 'table-row-group'
    | 'table-row'
    | 'flow-root'
    | 'list-item'
    | 'none';

// ============================================================================
// Layout Properties
// ============================================================================

/**
 *
 */
export interface LayoutProps {
    /** @see https://tailwindcss.com/docs/aspect-ratio */
    aspect?: 'auto' | 'square' | 'video' | CT_Aspects | (string & {});

    /** @see https://tailwindcss.com/docs/columns */
    columns?:
        | 1
        | 2
        | 3
        | 4
        | 5
        | 6
        | 7
        | 8
        | 9
        | 10
        | 11
        | 12
        | (number & {})
        | 'auto'
        | ContainerSize
        | (string & {});

    /** @see https://tailwindcss.com/docs/break-after */
    breakAfter?: Keyword<
        'auto' | 'avoid' | 'all' | 'avoid-page' | 'page' | 'left' | 'right' | 'column'
    >;

    /** @see https://tailwindcss.com/docs/break-before */
    breakBefore?: Keyword<
        'auto' | 'avoid' | 'all' | 'avoid-page' | 'page' | 'left' | 'right' | 'column'
    >;

    /** @see https://tailwindcss.com/docs/break-inside */
    breakInside?: Keyword<'auto' | 'avoid' | 'avoid-page' | 'avoid-column'>;

    /** @see https://tailwindcss.com/docs/box-decoration-break */
    boxDecoration?: Keyword<'slice' | 'clone'>;

    /** @see https://tailwindcss.com/docs/box-sizing */
    box?: Keyword<'border' | 'content'>;

    /** @see https://tailwindcss.com/docs/display */
    display?: Keyword<DisplayKeyword>;

    /**
     * Flex shorthand (flex-grow/shrink/basis). `flex: 1` → flex-1,
     * `flex: 'auto'` → flex-auto. This is NOT the removed `display: flex` sugar —
     * for display use `display: 'flex'`.
     * @see https://tailwindcss.com/docs/flex
     */
    flex?: 'auto' | 'initial' | 'none' | number | (string & {});
    /** Boolean sugar for sr-only */
    srOnly?: boolean;
    /** Boolean sugar for not-sr-only */
    notSrOnly?: boolean;
    /** Boolean sugar for container */
    container?: boolean;
    /** `true` is `prose`; a string is one of its sizes or gray scales, `prose-lg`. */
    prose?: boolean | (string & {});
    /** Boolean sugar for prose-invert (requires @tailwindcss/typography plugin) */
    proseInvert?: boolean;

    /** @see https://tailwindcss.com/docs/float */
    float?: Keyword<'right' | 'left' | 'start' | 'end' | 'none'>;

    /** @see https://tailwindcss.com/docs/clear */
    clear?: Keyword<'left' | 'right' | 'both' | 'none' | 'start' | 'end'>;

    /** @see https://tailwindcss.com/docs/isolation */
    isolation?: Keyword<'isolate' | 'auto'>;

    /** @see https://tailwindcss.com/docs/object-fit */
    objectFit?: Keyword<'contain' | 'cover' | 'fill' | 'none' | 'scale-down'>;

    /** @see https://tailwindcss.com/docs/object-position */
    objectPos?:
        | 'bottom'
        | 'center'
        | 'left'
        | 'left-bottom'
        | 'left-top'
        | 'right'
        | 'right-bottom'
        | 'right-top'
        | 'top'
        | (string & {});

    /** @see https://tailwindcss.com/docs/overflow */
    overflow?: OverflowValue;
    overflowX?: OverflowValue;
    overflowY?: OverflowValue;

    /** @see https://tailwindcss.com/docs/overscroll-behavior */
    overscroll?: OverscrollValue;
    overscrollX?: OverscrollValue;
    overscrollY?: OverscrollValue;

    /** @see https://tailwindcss.com/docs/position */
    position?: Keyword<'static' | 'fixed' | 'absolute' | 'relative' | 'sticky'>;

    /** @see https://tailwindcss.com/docs/top-right-bottom-left */
    inset?: AutoSpacingValue;
    insetX?: AutoSpacingValue;
    insetY?: AutoSpacingValue;
    top?: AutoSpacingValue;
    right?: AutoSpacingValue;
    bottom?: AutoSpacingValue;
    left?: AutoSpacingValue;
    start?: AutoSpacingValue;
    end?: AutoSpacingValue;
    /** inset-inline-start (camelCase alias for start, emits inset-s-*) */
    insetS?: AutoSpacingValue;
    /** inset-inline-end (camelCase alias for end, emits inset-e-*) */
    insetE?: AutoSpacingValue;
    /** inset-block-start */
    insetBs?: AutoSpacingValue;
    /** inset-block-end */
    insetBe?: AutoSpacingValue;

    /** @see https://tailwindcss.com/docs/visibility */
    visibility?: Keyword<'visible' | 'hidden' | 'collapse'>;

    /** @see https://tailwindcss.com/docs/z-index */
    z?: 'auto' | 0 | 10 | 20 | 30 | 40 | 50 | number | (string & {});
}

// ============================================================================
// Flexbox & Grid Properties
// ============================================================================

/**
 *
 */
export interface FlexboxGridProps {
    /** @see https://tailwindcss.com/docs/flex-basis */
    basis?: SpacingScale | 'px' | 'auto' | 'full' | FractionValue | ContainerSize | (string & {});

    /** @see https://tailwindcss.com/docs/flex-direction */
    flexDir?: Keyword<'row' | 'row-reverse' | 'col' | 'col-reverse'>;

    /** @see https://tailwindcss.com/docs/flex-wrap */
    flexWrap?: Keyword<'wrap' | 'nowrap' | 'wrap-reverse'>;

    /** @see https://tailwindcss.com/docs/flex-grow */
    grow?: boolean | 0 | number | (string & {});

    /** @see https://tailwindcss.com/docs/flex-shrink */
    shrink?: boolean | 0 | number | (string & {});

    /** @see https://tailwindcss.com/docs/order */
    order?:
        | 'first'
        | 'last'
        | 'none'
        | 1
        | 2
        | 3
        | 4
        | 5
        | 6
        | 7
        | 8
        | 9
        | 10
        | 11
        | 12
        | number
        | (string & {});

    /** @see https://tailwindcss.com/docs/grid-template-columns */
    gridCols?:
        | 1
        | 2
        | 3
        | 4
        | 5
        | 6
        | 7
        | 8
        | 9
        | 10
        | 11
        | 12
        | (number & {})
        | 'none'
        | 'subgrid'
        | (string & {});

    /** @see https://tailwindcss.com/docs/grid-template-rows */
    gridRows?:
        | 1
        | 2
        | 3
        | 4
        | 5
        | 6
        | 7
        | 8
        | 9
        | 10
        | 11
        | 12
        | (number & {})
        | 'none'
        | 'subgrid'
        | (string & {});

    /** @see https://tailwindcss.com/docs/grid-column */
    col?: 'auto' | number | (string & {});
    colSpan?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 'full' | number | (string & {});
    colStart?: GridLineValue;
    colEnd?: GridLineValue;

    /** @see https://tailwindcss.com/docs/grid-row */
    row?: 'auto' | number | (string & {});
    rowSpan?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 'full' | number | (string & {});
    rowStart?: GridLineValue;
    rowEnd?: GridLineValue;

    /** @see https://tailwindcss.com/docs/grid-auto-flow */
    gridFlow?: Keyword<'row' | 'col' | 'dense' | 'row-dense' | 'col-dense'>;

    /** @see https://tailwindcss.com/docs/grid-auto-columns */
    autoCols?: 'auto' | 'min' | 'max' | 'fr' | number | (string & {});

    /** @see https://tailwindcss.com/docs/grid-auto-rows */
    autoRows?: 'auto' | 'min' | 'max' | 'fr' | number | (string & {});

    /** @see https://tailwindcss.com/docs/gap */
    gap?: SpacingValue;
    gapX?: SpacingValue;
    gapY?: SpacingValue;

    /** @see https://tailwindcss.com/docs/justify-content */
    justify?: Keyword<
        | 'normal'
        | 'start'
        | 'end'
        | 'center'
        | 'between'
        | 'around'
        | 'evenly'
        | 'stretch'
        | 'baseline'
        | 'center-safe'
        | 'end-safe'
    >;

    /** @see https://tailwindcss.com/docs/justify-items */
    justifyItems?: Keyword<
        'start' | 'end' | 'center' | 'stretch' | 'normal' | 'center-safe' | 'end-safe'
    >;

    /** @see https://tailwindcss.com/docs/justify-self */
    justifySelf?: Keyword<
        'auto' | 'start' | 'end' | 'center' | 'stretch' | 'center-safe' | 'end-safe'
    >;

    /** @see https://tailwindcss.com/docs/align-content */
    alignContent?: Keyword<
        | 'normal'
        | 'start'
        | 'end'
        | 'center'
        | 'between'
        | 'around'
        | 'evenly'
        | 'baseline'
        | 'stretch'
        | 'center-safe'
        | 'end-safe'
    >;

    /** @see https://tailwindcss.com/docs/align-items */
    items?:
        | 'start'
        | 'end'
        | 'center'
        | 'baseline'
        | 'stretch'
        | 'center-safe'
        | 'end-safe'
        | (string & {});

    /** @see https://tailwindcss.com/docs/align-self */
    self?:
        | 'auto'
        | 'start'
        | 'end'
        | 'center'
        | 'stretch'
        | 'baseline'
        | 'center-safe'
        | 'end-safe'
        | (string & {});

    /** @see https://tailwindcss.com/docs/place-content */
    placeContent?: Keyword<
        | 'center'
        | 'start'
        | 'end'
        | 'between'
        | 'around'
        | 'evenly'
        | 'baseline'
        | 'stretch'
        | 'center-safe'
        | 'end-safe'
    >;

    /** @see https://tailwindcss.com/docs/place-items */
    placeItems?: Keyword<
        'start' | 'end' | 'center' | 'baseline' | 'stretch' | 'center-safe' | 'end-safe'
    >;

    /** @see https://tailwindcss.com/docs/place-self */
    placeSelf?: Keyword<
        'auto' | 'start' | 'end' | 'center' | 'stretch' | 'center-safe' | 'end-safe'
    >;
}

// ============================================================================
// Spacing Properties
// ============================================================================

/**
 *
 */
export interface SpacingProps {
    /** Padding - all sides */
    p?: SpacingValue;
    /** Padding - X axis (left/right) */
    px?: SpacingValue;
    /** Padding - Y axis (top/bottom) */
    py?: SpacingValue;
    /** Padding - top */
    pt?: SpacingValue;
    /** Padding - right */
    pr?: SpacingValue;
    /** Padding - bottom */
    pb?: SpacingValue;
    /** Padding - left */
    pl?: SpacingValue;
    /** Padding - inline start (logical) */
    ps?: SpacingValue;
    /** Padding - inline end (logical) */
    pe?: SpacingValue;
    /** Padding - block-start (logical) */
    pbs?: SpacingValue;
    /** Padding - block-end (logical) */
    pbe?: SpacingValue;

    /** Margin - all sides */
    m?: AutoSpacingValue;
    /** Margin - X axis (left/right) */
    mx?: AutoSpacingValue;
    /** Margin - Y axis (top/bottom) */
    my?: AutoSpacingValue;
    /** Margin - top */
    mt?: AutoSpacingValue;
    /** Margin - right */
    mr?: AutoSpacingValue;
    /** Margin - bottom */
    mb?: AutoSpacingValue;
    /** Margin - left */
    ml?: AutoSpacingValue;
    /** Margin - inline start (logical) */
    ms?: AutoSpacingValue;
    /** Margin - inline end (logical) */
    me?: AutoSpacingValue;
    /** Margin - block-start (logical) */
    mbs?: AutoSpacingValue;
    /** Margin - block-end (logical) */
    mbe?: AutoSpacingValue;

    /** Space between child elements - X axis */
    spaceX?: NegativeSpacingValue;
    /** Space between child elements - Y axis */
    spaceY?: NegativeSpacingValue;
    /** Reverse space-x direction */
    spaceXReverse?: boolean;
    /** Reverse space-y direction */
    spaceYReverse?: boolean;
}

// ============================================================================
// Sizing Properties
// ============================================================================

/**
 *
 */
export interface SizingProps {
    /** @see https://tailwindcss.com/docs/width */
    w?:
        | SpacingScale
        | 'px'
        | 'auto'
        | 'full'
        | 'screen'
        | 'svw'
        | 'lvw'
        | 'dvw'
        | 'min'
        | 'max'
        | 'fit'
        | ContainerSize
        | FractionValue
        | (string & {});

    /** @see https://tailwindcss.com/docs/min-width */
    minW?:
        | SpacingScale
        | 'px'
        | 'full'
        | 'min'
        | 'max'
        | 'fit'
        | ContainerSize
        | FractionValue
        | (string & {});

    /** @see https://tailwindcss.com/docs/max-width */
    maxW?:
        | SpacingScale
        | 'px'
        | 'full'
        | 'none'
        | 'prose'
        | 'min'
        | 'max'
        | 'fit'
        | ContainerSize
        | 'screen-sm'
        | 'screen-md'
        | 'screen-lg'
        | 'screen-xl'
        | 'screen-2xl'
        | FractionValue
        | (string & {});

    /** @see https://tailwindcss.com/docs/height */
    h?:
        | SpacingScale
        | 'px'
        | 'auto'
        | 'full'
        | 'screen'
        | 'svh'
        | 'lvh'
        | 'dvh'
        | 'min'
        | 'max'
        | 'fit'
        | FractionValue
        | (string & {});

    /** @see https://tailwindcss.com/docs/min-height */
    minH?: HeightBoundaryValue;

    /** @see https://tailwindcss.com/docs/max-height */
    maxH?: HeightBoundaryValue;

    /** @see https://tailwindcss.com/docs/size */
    size?: SpacingScale | 'px' | 'auto' | 'full' | 'min' | 'max' | 'fit' | (string & {});

    /** @see https://tailwindcss.com/docs/block-size — block-size (logical height) */
    blockSize?:
        | SpacingScale
        | 'px'
        | 'auto'
        | 'full'
        | 'screen'
        | 'svh'
        | 'lvh'
        | 'dvh'
        | 'min'
        | 'max'
        | 'fit'
        | FractionValue
        | (string & {});

    /** @see https://tailwindcss.com/docs/min-block-size */
    minBlockSize?:
        | SpacingScale
        | 'px'
        | 'full'
        | 'screen'
        | 'svh'
        | 'lvh'
        | 'dvh'
        | 'min'
        | 'max'
        | 'fit'
        | (string & {});

    /** @see https://tailwindcss.com/docs/max-block-size */
    maxBlockSize?:
        | SpacingScale
        | 'px'
        | 'full'
        | 'screen'
        | 'svh'
        | 'lvh'
        | 'dvh'
        | 'min'
        | 'max'
        | 'fit'
        | (string & {});

    /** @see https://tailwindcss.com/docs/inline-size — inline-size (logical width) */
    inlineSize?:
        | SpacingScale
        | 'px'
        | 'auto'
        | 'full'
        | 'screen'
        | 'svw'
        | 'lvw'
        | 'dvw'
        | 'min'
        | 'max'
        | 'fit'
        | ContainerSize
        | FractionValue
        | (string & {});

    /** @see https://tailwindcss.com/docs/min-inline-size */
    minInlineSize?:
        | SpacingScale
        | 'px'
        | 'full'
        | 'min'
        | 'max'
        | 'fit'
        | ContainerSize
        | FractionValue
        | (string & {});

    /** @see https://tailwindcss.com/docs/max-inline-size */
    maxInlineSize?:
        | SpacingScale
        | 'px'
        | 'full'
        | 'none'
        | 'min'
        | 'max'
        | 'fit'
        | ContainerSize
        | FractionValue
        | (string & {});
}

// ============================================================================
// Typography Properties
// ============================================================================

/**
 *
 */
export interface TypographyProps {
    /** @see https://tailwindcss.com/docs/font-size — use `color` for text color, `textAlign` for alignment */
    text?:
        | 'xs'
        | 'sm'
        | 'base'
        | 'lg'
        | 'xl'
        | '2xl'
        | '3xl'
        | '4xl'
        | '5xl'
        | '6xl'
        | '7xl'
        | '8xl'
        | '9xl'
        | CT_TextSizes
        | (string & {});

    /**
     * Font smoothing. `'grayscale'` → antialiased, `'subpixel'` → subpixel-antialiased.
     * The values name the rendering technique. (Distinct from the `grayscale` filter.)
     * @see https://tailwindcss.com/docs/font-smoothing
     */
    fontSmoothing?: Keyword<'grayscale' | 'subpixel'>;

    /**
     * Font style. `'italic'` → italic, `'normal'` → not-italic. Tailwind models
     * only these two; for oblique use `css: { fontStyle: 'oblique 10deg' }`.
     * @see https://tailwindcss.com/docs/font-style
     */
    fontStyle?: Keyword<'italic' | 'normal'>;

    /** @see https://tailwindcss.com/docs/font-weight */
    weight?:
        | 'thin'
        | 'extralight'
        | 'light'
        | 'normal'
        | 'medium'
        | 'semibold'
        | 'bold'
        | 'extrabold'
        | 'black'
        | CT_FontWeights
        | (number & {})
        | (string & {});
    /** Explicit font-family key. Use `font` for the short form */
    fontFamily?: 'sans' | 'serif' | 'mono' | CT_Fonts | (string & {});

    /** @see https://tailwindcss.com/docs/font-stretch */
    fontStretch?:
        | 'ultra-condensed'
        | 'extra-condensed'
        | 'condensed'
        | 'semi-condensed'
        | 'normal'
        | 'semi-expanded'
        | 'expanded'
        | 'extra-expanded'
        | 'ultra-expanded'
        | (string & {});

    /**
     * `font-variant-numeric: normal` — `normal-nums`. Resets the groups
     * written before it in one object; groups written after it replace it.
     * @see https://tailwindcss.com/docs/font-variant-numeric
     */
    nums?: Keyword<'normal'>;
    /** Figure style: `lining-nums` | `oldstyle-nums`. One per element; combines with the other `num*` keys. */
    numFigure?: Keyword<'lining' | 'oldstyle'>;
    /** Figure width: `proportional-nums` | `tabular-nums` (aligned columns). One per element; combines with the other `num*` keys. */
    numSpacing?: Keyword<'proportional' | 'tabular'>;
    /** Fraction style: `diagonal-fractions` | `stacked-fractions`. One per element; combines with the other `num*` keys. */
    numFraction?: Keyword<'diagonal' | 'stacked'>;
    /** `ordinal` — ordinal markers (1st, 2nd). Combines with the other `num*` keys. */
    numOrdinal?: boolean;
    /** `slashed-zero` — a zero with a slash. Combines with the other `num*` keys. */
    numSlashedZero?: boolean;

    /** @see https://tailwindcss.com/docs/letter-spacing */
    tracking?:
        | 'tighter'
        | 'tight'
        | 'normal'
        | 'wide'
        | 'wider'
        | 'widest'
        | CT_Trackings
        | (string & {});

    /** @see https://tailwindcss.com/docs/line-clamp */
    lineClamp?: 1 | 2 | 3 | 4 | 5 | 6 | 'none' | number | (string & {});

    /** @see https://tailwindcss.com/docs/line-height */
    leading?:
        | 3
        | 4
        | 5
        | 6
        | 7
        | 8
        | 9
        | 10
        | (number & {})
        | 'none'
        | 'tight'
        | 'snug'
        | 'normal'
        | 'relaxed'
        | 'loose'
        | CT_Leadings
        | (string & {});

    /** @see https://tailwindcss.com/docs/list-style-image */
    listImg?: 'none' | (string & {});

    /** @see https://tailwindcss.com/docs/list-style-position */
    listPos?: Keyword<'inside' | 'outside'>;

    /** @see https://tailwindcss.com/docs/list-style-type */
    list?: 'none' | 'disc' | 'decimal' | (string & {});

    /** @see https://tailwindcss.com/docs/text-align */
    textAlign?: Keyword<'left' | 'center' | 'right' | 'justify' | 'start' | 'end'>;

    /** @see https://tailwindcss.com/docs/text-color */
    color?: ColorPropValue;

    /**
     * Text decoration line. `'underline'`, `'overline'`, `'line-through'`,
     * `'none'` (→ no-underline). Decoration color/style/thickness are separate
     * keys (decorationColor/decorationStyle/decorationThickness).
     * @see https://tailwindcss.com/docs/text-decoration-line
     */
    decoration?: 'underline' | 'overline' | 'line-through' | 'none' | (string & {});

    /** @see https://tailwindcss.com/docs/text-decoration-color */
    decorationColor?: ColorPropValue;

    /** @see https://tailwindcss.com/docs/text-decoration-style */
    decorationStyle?: Keyword<'solid' | 'double' | 'dotted' | 'dashed' | 'wavy'>;

    /** @see https://tailwindcss.com/docs/text-decoration-thickness */
    decorationThickness?: 'auto' | 'from-font' | 0 | 1 | 2 | 4 | 8 | (number & {}) | (string & {});

    /** @see https://tailwindcss.com/docs/text-underline-offset */
    underlineOffset?: 'auto' | 0 | 1 | 2 | 4 | 8 | (number & {}) | (string & {});

    /**
     * Text transform. `'uppercase'`, `'lowercase'`, `'capitalize'`,
     * `'none'` (→ normal-case).
     * @see https://tailwindcss.com/docs/text-transform
     */
    textTransform?: Keyword<'uppercase' | 'lowercase' | 'capitalize' | 'none'>;

    /** @see https://tailwindcss.com/docs/text-overflow */
    truncate?: boolean;
    textEllipsis?: boolean;
    textClip?: boolean;

    /** @see https://tailwindcss.com/docs/text-wrap */
    textWrap?: Keyword<'wrap' | 'nowrap' | 'balance' | 'pretty'>;

    /** @see https://tailwindcss.com/docs/overflow-wrap (v4.1+) */
    wrap?: Keyword<'normal' | 'break-word' | 'anywhere'>;

    /** @see https://tailwindcss.com/docs/text-indent */
    indent?: SpacingValue;

    /** @see https://tailwindcss.com/docs/vertical-align */
    align?:
        | 'baseline'
        | 'top'
        | 'middle'
        | 'bottom'
        | 'text-top'
        | 'text-bottom'
        | 'sub'
        | 'super'
        | (string & {});

    /** @see https://tailwindcss.com/docs/text-overflow */
    textOverflow?: Keyword<'ellipsis' | 'clip'>;

    /** @see https://tailwindcss.com/docs/whitespace */
    whitespace?: Keyword<'normal' | 'nowrap' | 'pre' | 'pre-line' | 'pre-wrap' | 'break-spaces'>;

    /**
     * Sets `word-break`. `'words'` is Tailwind's `break-words`, which sets
     * `overflow-wrap` instead: a long word wraps at the container edge. It is the
     * spelling every Tailwind v4 serves; `wrap: 'break-word'` writes the same CSS
     * from 4.1.
     *
     * @see https://tailwindcss.com/docs/word-break
     */
    break?: Keyword<'normal' | 'all' | 'keep' | 'words'>;

    /** @see https://tailwindcss.com/docs/hyphens */
    hyphens?: Keyword<'none' | 'manual' | 'auto'>;

    /** @see https://tailwindcss.com/docs/content */
    content?: 'none' | (string & {});

    /** @see https://tailwindcss.com/docs/font-feature-settings */
    fontFeatures?: string;

    /** @see https://tailwindcss.com/docs/forced-color-adjust */
    forcedColorAdjust?: Keyword<'auto' | 'none'>;
}

// ============================================================================
// Background Properties
// ============================================================================

/**
 *
 */
export interface BgImgGradient {
    gradient: 'linear' | 'radial' | 'conic';
    dir?: string | number;
    in?: 'srgb' | 'hsl' | 'oklab' | 'oklch' | 'longer' | 'shorter' | 'increasing' | 'decreasing';
}

/** Background-related sz prop definitions. */
export interface BackgroundProps {
    /** @see https://tailwindcss.com/docs/background-attachment */
    bgAttach?: Keyword<'fixed' | 'local' | 'scroll'>;

    /** @see https://tailwindcss.com/docs/background-clip */
    bgClip?: Keyword<'border' | 'padding' | 'content' | 'text'>;

    /** @see https://tailwindcss.com/docs/background-color */
    bg?: ColorPropValue;

    /** @see https://tailwindcss.com/docs/background-origin */
    bgOrigin?: Keyword<'border' | 'padding' | 'content'>;

    /** @see https://tailwindcss.com/docs/background-position */
    bgPos?:
        | 'top-left'
        | 'top'
        | 'top-right'
        | 'left'
        | 'center'
        | 'right'
        | 'bottom-left'
        | 'bottom'
        | 'bottom-right'
        | (string & {});

    /** @see https://tailwindcss.com/docs/background-repeat */
    bgRepeat?: Keyword<'repeat' | 'no-repeat' | 'repeat-x' | 'repeat-y' | 'round' | 'space'>;

    /** @see https://tailwindcss.com/docs/background-size */
    bgSize?: 'auto' | 'cover' | 'contain' | (string & {});

    /** @see https://tailwindcss.com/docs/background-image */
    bgImg?: 'none' | BgImgGradient | (string & {});

    /** @see https://tailwindcss.com/docs/gradient-color-stops */
    from?: ColorPropValue;
    via?: ColorPropValue;
    to?: ColorPropValue;

    /** @see https://tailwindcss.com/docs/gradient-color-stops (position) */
    fromPos?: number | (string & {});
    viaPos?: number | (string & {});
    toPos?: number | (string & {});
}

// ============================================================================
// Border Properties
// ============================================================================

/**
 *
 */
export interface BorderProps {
    /** @see https://tailwindcss.com/docs/border-radius */
    rounded?: BorderRadiusValue;
    roundedT?: BorderRadiusValue;
    roundedR?: BorderRadiusValue;
    roundedB?: BorderRadiusValue;
    roundedL?: BorderRadiusValue;
    roundedTl?: BorderRadiusValue;
    roundedTr?: BorderRadiusValue;
    roundedBl?: BorderRadiusValue;
    roundedBr?: BorderRadiusValue;
    roundedS?: BorderRadiusValue;
    roundedE?: BorderRadiusValue;
    roundedSs?: BorderRadiusValue;
    roundedSe?: BorderRadiusValue;
    roundedEs?: BorderRadiusValue;
    roundedEe?: BorderRadiusValue;

    /** @see https://tailwindcss.com/docs/border-width — use `borderColor` for border color */
    border?: BorderWidthValue;
    borderX?: BorderWidthValue;
    borderY?: BorderWidthValue;
    borderT?: BorderWidthValue;
    borderR?: BorderWidthValue;
    borderB?: BorderWidthValue;
    borderL?: BorderWidthValue;
    borderS?: BorderWidthValue;
    borderE?: BorderWidthValue;
    /** border-block-start width */
    borderBs?: BorderWidthValue;
    /** border-block-end width */
    borderBe?: BorderWidthValue;

    /** @see https://tailwindcss.com/docs/border-color */
    borderColor?: ColorPropValue;
    borderXColor?: ColorPropValue;
    borderYColor?: ColorPropValue;
    borderTColor?: ColorPropValue;
    borderRColor?: ColorPropValue;
    borderBColor?: ColorPropValue;
    borderLColor?: ColorPropValue;

    /** @see https://tailwindcss.com/docs/border-style */
    borderStyle?: Keyword<'solid' | 'dashed' | 'dotted' | 'double' | 'hidden' | 'none'>;

    /** @see https://tailwindcss.com/docs/divide-width */
    divideX?: BorderWidthValue | Keyword<'reverse'>;
    divideY?: BorderWidthValue | Keyword<'reverse'>;

    /** @see https://tailwindcss.com/docs/divide-color */
    divideColor?: ColorPropValue;

    /** @see https://tailwindcss.com/docs/divide-style */
    divideStyle?: Keyword<'solid' | 'dashed' | 'dotted' | 'double' | 'none'>;
    /** Reverse divide-x direction */
    divideXReverse?: boolean;
    /** Reverse divide-y direction */
    divideYReverse?: boolean;

    /** @see https://tailwindcss.com/docs/outline-width */
    outline?: BorderWidthValue | Keyword<'none'>;

    /** @see https://tailwindcss.com/docs/outline-color */
    outlineColor?: ColorPropValue;

    /** @see https://tailwindcss.com/docs/outline-style */
    outlineStyle?: Keyword<'solid' | 'dashed' | 'dotted' | 'double' | 'none' | 'hidden'>;

    /** @see https://tailwindcss.com/docs/outline-offset */
    outlineOffset?: 0 | 1 | 2 | 4 | 8 | (number & {}) | (string & {});

    /** @see https://tailwindcss.com/docs/ring-width */
    ring?: BorderWidthValue | Keyword<'inset'>;

    /** @see https://tailwindcss.com/docs/ring-color */
    ringColor?: ColorPropValue;

    /** @see https://tailwindcss.com/docs/ring-offset-width */
    ringOffset?: 0 | 1 | 2 | 4 | 8 | (number & {}) | (string & {});

    /** @see https://tailwindcss.com/docs/ring-offset-color */
    ringOffsetColor?: ColorPropValue;
}

// ============================================================================
// Effects Properties
// ============================================================================

/**
 *
 */
export interface EffectsProps {
    /** @see https://tailwindcss.com/docs/box-shadow */
    shadow?: ShadowValue;

    /** @see https://tailwindcss.com/docs/box-shadow-color */
    shadowColor?: ColorPropValue;

    /** Text shadow; the project's tokens are `--text-shadow-*`. */
    textShadow?: TextShadowSize | ShadowSizeObject<TextShadowSize>;
    /** Text shadow color */
    textShadowColor?: ColorPropValue;

    /** Inset shadow; the project's tokens are `--inset-shadow-*`. */
    insetShadow?: InsetShadowSize | ShadowSizeObject<InsetShadowSize>;
    /** Inset shadow color */
    insetShadowColor?: ColorPropValue;

    /** Inset ring width */
    insetRing?: BorderWidthValue;
    /** Inset ring color */
    insetRingColor?: ColorPropValue;

    /** Drop shadow color */
    dropShadowColor?: ColorPropValue;

    /** @see https://tailwindcss.com/docs/opacity */
    opacity?:
        | 0
        | 5
        | 10
        | 15
        | 20
        | 25
        | 30
        | 35
        | 40
        | 45
        | 50
        | 55
        | 60
        | 65
        | 70
        | 75
        | 80
        | 85
        | 90
        | 95
        | 100
        | number
        | (string & {});

    /** @see https://tailwindcss.com/docs/mix-blend-mode */
    mixBlend?: Keyword<
        | 'normal'
        | 'multiply'
        | 'screen'
        | 'overlay'
        | 'darken'
        | 'lighten'
        | 'color-dodge'
        | 'color-burn'
        | 'hard-light'
        | 'soft-light'
        | 'difference'
        | 'exclusion'
        | 'hue'
        | 'saturation'
        | 'color'
        | 'luminosity'
        | 'plus-darker'
        | 'plus-lighter'
    >;

    /** @see https://tailwindcss.com/docs/background-blend-mode */
    bgBlend?: Keyword<
        | 'normal'
        | 'multiply'
        | 'screen'
        | 'overlay'
        | 'darken'
        | 'lighten'
        | 'color-dodge'
        | 'color-burn'
        | 'hard-light'
        | 'soft-light'
        | 'difference'
        | 'exclusion'
        | 'hue'
        | 'saturation'
        | 'color'
        | 'luminosity'
    >;
}

// ============================================================================
// Filter Properties
// ============================================================================

/**
 *
 */
export interface FilterProps {
    /** The whole list, `filter: blur(5px)`; one function has its own key. */
    filter?: FilterListValue;
    /** The whole list, `backdrop-filter: blur(5px)`; one function has its own key. */
    backdropFilter?: FilterListValue;

    /** @see https://tailwindcss.com/docs/blur */
    blur?: 'none' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | true | CT_Blurs | (string & {});

    /** @see https://tailwindcss.com/docs/brightness */
    brightness?: 0 | 50 | 75 | 90 | 95 | 100 | 105 | 110 | 125 | 150 | 200 | number | (string & {});

    /** @see https://tailwindcss.com/docs/contrast */
    contrast?: 0 | 50 | 75 | 100 | 125 | 150 | 200 | number | (string & {});

    /** @see https://tailwindcss.com/docs/drop-shadow */
    dropShadow?: DropShadowSize | ShadowSizeObject<DropShadowSize>;

    /** @see https://tailwindcss.com/docs/grayscale */
    grayscale?: BinaryFilterValue;

    /** @see https://tailwindcss.com/docs/hue-rotate */
    hueRotate?: 0 | 15 | 30 | 60 | 90 | 180 | number | (string & {});

    /** @see https://tailwindcss.com/docs/invert */
    invert?: BinaryFilterValue;

    /** @see https://tailwindcss.com/docs/saturate */
    saturate?: 0 | 50 | 100 | 150 | 200 | number | (string & {});

    /** @see https://tailwindcss.com/docs/sepia */
    sepia?: BinaryFilterValue;

    /** @see https://tailwindcss.com/docs/backdrop-blur */
    backdropBlur?:
        | 'none'
        | 'sm'
        | 'md'
        | 'lg'
        | 'xl'
        | '2xl'
        | '3xl'
        | true
        | CT_Blurs
        | (string & {});

    /** @see https://tailwindcss.com/docs/backdrop-brightness */
    backdropBrightness?:
        | 0
        | 50
        | 75
        | 90
        | 95
        | 100
        | 105
        | 110
        | 125
        | 150
        | 200
        | number
        | (string & {});

    /** @see https://tailwindcss.com/docs/backdrop-contrast */
    backdropContrast?: 0 | 50 | 75 | 100 | 125 | 150 | 200 | number | (string & {});

    /** @see https://tailwindcss.com/docs/backdrop-grayscale */
    backdropGrayscale?: BinaryFilterValue;

    /** @see https://tailwindcss.com/docs/backdrop-hue-rotate */
    backdropHueRotate?: 0 | 15 | 30 | 60 | 90 | 180 | number | (string & {});

    /** @see https://tailwindcss.com/docs/backdrop-invert */
    backdropInvert?: BinaryFilterValue;

    /** @see https://tailwindcss.com/docs/backdrop-opacity */
    backdropOpacity?:
        | 0
        | 5
        | 10
        | 15
        | 20
        | 25
        | 30
        | 35
        | 40
        | 45
        | 50
        | 55
        | 60
        | 65
        | 70
        | 75
        | 80
        | 85
        | 90
        | 95
        | 100
        | number
        | (string & {});

    /** @see https://tailwindcss.com/docs/backdrop-saturate */
    backdropSaturate?: 0 | 50 | 100 | 150 | 200 | number | (string & {});

    /** @see https://tailwindcss.com/docs/backdrop-sepia */
    backdropSepia?: BinaryFilterValue;
}

// ============================================================================
// Transform Properties
// ============================================================================

/**
 *
 */
export interface TransformProps {
    /** @see https://tailwindcss.com/docs/scale */
    scale?:
        | 0
        | 50
        | 75
        | 90
        | 95
        | 100
        | 105
        | 110
        | 125
        | 150
        | 200
        | '3d'
        | number
        | (string & {});
    scaleX?: NonNullable<TransformProps['scale']>;
    scaleY?: NonNullable<TransformProps['scale']>;
    /** @see https://tailwindcss.com/docs/scale (Z-axis, 3D) */
    scaleZ?: NonNullable<TransformProps['scale']>;

    /** @see https://tailwindcss.com/docs/rotate */
    rotate?: 0 | 1 | 2 | 3 | 6 | 12 | 45 | 90 | 180 | number | (string & {});
    /** @see https://tailwindcss.com/docs/rotate (X-axis, 3D) */
    rotateX?: NonNullable<TransformProps['rotate']>;
    /** @see https://tailwindcss.com/docs/rotate (Y-axis, 3D) */
    rotateY?: NonNullable<TransformProps['rotate']>;
    /** @see https://tailwindcss.com/docs/rotate (Z-axis, 3D) */
    rotateZ?: NonNullable<TransformProps['rotate']>;

    /** @see https://tailwindcss.com/docs/translate — shorthand sets both axes */
    translate?: SpacingValue | FractionValue;
    /** @see https://tailwindcss.com/docs/translate */
    translateX?: SpacingValue | FractionValue;
    translateY?: SpacingValue | FractionValue;
    /** @see https://tailwindcss.com/docs/translate (Z-axis, 3D) */
    translateZ?: SpacingValue;

    /** @see https://tailwindcss.com/docs/skew */
    skewX?: 0 | 1 | 2 | 3 | 6 | 12 | number | (string & {});
    skewY?: 0 | 1 | 2 | 3 | 6 | 12 | number | (string & {});

    /** @see https://tailwindcss.com/docs/transform-origin */
    origin?:
        | 'center'
        | 'top'
        | 'top-right'
        | 'right'
        | 'bottom-right'
        | 'bottom'
        | 'bottom-left'
        | 'left'
        | 'top-left'
        | (string & {});

    /** @see https://tailwindcss.com/docs/transform */
    transform?: 'none' | 'gpu' | 'cpu' | (string & {});

    /** @see https://tailwindcss.com/docs/transform-style */
    transformStyle?: Keyword<'flat' | '3d'>;

    /** @see https://tailwindcss.com/docs/perspective */
    perspective?: 'none' | CT_Perspectives | (string & {});
    perspectiveOrigin?: string;

    /** @see https://tailwindcss.com/docs/backface-visibility */
    backface?: Keyword<'visible' | 'hidden'>;
}

// ============================================================================
// Transition & Animation Properties
// ============================================================================

/**
 *
 */
export interface TransitionAnimationProps {
    /** @see https://tailwindcss.com/docs/transition-property */
    transition?:
        | boolean
        | 'none'
        | 'all'
        | 'colors'
        | 'opacity'
        | 'shadow'
        | 'transform'
        | (string & {});

    /** @see https://tailwindcss.com/docs/transition-duration */
    duration?: TransitionTimeValue;

    /** @see https://tailwindcss.com/docs/transition-timing-function */
    ease?: 'linear' | 'in' | 'out' | 'in-out' | CT_Easings | (string & {});

    /** @see https://tailwindcss.com/docs/transition-delay */
    delay?: TransitionTimeValue;

    /** @see https://tailwindcss.com/docs/transition-behavior */
    transitionBehavior?: Keyword<'normal' | 'discrete'>;

    /** @see https://tailwindcss.com/docs/animation */
    animate?: 'none' | 'spin' | 'ping' | 'pulse' | 'bounce' | CT_Animations | (string & {});

    /**
     * Animation delay — sets `animation-delay` (distinct from `delay` which sets `transition-delay`).
     * Number values are treated as milliseconds: `150` → `[animation-delay:150ms]`.
     */
    animationDelay?: 0 | 75 | 100 | 150 | 200 | 300 | 500 | 700 | 1000 | number | (string & {});
}

// ============================================================================
// Interactivity Properties
// ============================================================================

/**
 *
 */
export interface InteractivityProps {
    /** @see https://tailwindcss.com/docs/accent-color */
    accent?: Keyword<'auto'> | ColorPropValue;

    /** @see https://tailwindcss.com/docs/appearance */
    appearance?: Keyword<'none' | 'auto'>;

    /** @see https://tailwindcss.com/docs/cursor */
    cursor?:
        | 'auto'
        | 'default'
        | 'pointer'
        | 'wait'
        | 'text'
        | 'move'
        | 'help'
        | 'not-allowed'
        | 'none'
        | 'context-menu'
        | 'progress'
        | 'cell'
        | 'crosshair'
        | 'vertical-text'
        | 'alias'
        | 'copy'
        | 'no-drop'
        | 'grab'
        | 'grabbing'
        | 'all-scroll'
        | 'col-resize'
        | 'row-resize'
        | 'n-resize'
        | 's-resize'
        | 'e-resize'
        | 'w-resize'
        | 'ne-resize'
        | 'nw-resize'
        | 'se-resize'
        | 'sw-resize'
        | 'ew-resize'
        | 'ns-resize'
        | 'nesw-resize'
        | 'nwse-resize'
        | 'zoom-in'
        | 'zoom-out'
        | (string & {});

    /** @see https://tailwindcss.com/docs/caret-color */
    caret?: ColorPropValue;

    /** @see https://tailwindcss.com/docs/pointer-events */
    pointerEvents?: Keyword<'none' | 'auto'>;

    /** @see https://tailwindcss.com/docs/field-sizing */
    fieldSizing?: Keyword<'fixed' | 'content'>;

    /** @see https://tailwindcss.com/docs/color-scheme */
    scheme?: Keyword<'normal' | 'dark' | 'light' | 'light-dark' | 'only-dark' | 'only-light'>;

    /** @see https://tailwindcss.com/docs/resize */
    resize?: Keyword<'none' | 'y' | 'x'> | boolean;

    /** @see https://tailwindcss.com/docs/scroll-behavior */
    scroll?: Keyword<'auto' | 'smooth'>;

    /** @see https://tailwindcss.com/docs/scroll-margin */
    scrollM?: SpacingValue;
    scrollMx?: SpacingValue;
    scrollMy?: SpacingValue;
    scrollMt?: SpacingValue;
    scrollMr?: SpacingValue;
    scrollMb?: SpacingValue;
    scrollMl?: SpacingValue;
    scrollMs?: SpacingValue;
    scrollMe?: SpacingValue;

    /** @see https://tailwindcss.com/docs/scroll-padding */
    scrollP?: SpacingValue;
    scrollPx?: SpacingValue;
    scrollPy?: SpacingValue;
    scrollPt?: SpacingValue;
    scrollPr?: SpacingValue;
    scrollPb?: SpacingValue;
    scrollPl?: SpacingValue;
    scrollPs?: SpacingValue;
    scrollPe?: SpacingValue;
    /** scroll-padding-block-start */
    scrollPbs?: SpacingValue;
    /** scroll-padding-block-end */
    scrollPbe?: SpacingValue;
    /** scroll-margin-block-start */
    scrollMbs?: SpacingValue;
    /** scroll-margin-block-end */
    scrollMbe?: SpacingValue;

    /** @see https://tailwindcss.com/docs/scroll-snap-align */
    snapAlign?: Keyword<'start' | 'end' | 'center' | 'none' | 'align-none'>;

    /** @see https://tailwindcss.com/docs/scroll-snap-stop */
    snapStop?: Keyword<'normal' | 'always'>;

    /** @see https://tailwindcss.com/docs/scroll-snap-type */
    snapType?: Keyword<'none' | 'x' | 'y' | 'both' | 'mandatory' | 'proximity'>;

    /** `snap-mandatory` | `snap-proximity` — the strictness half of scroll-snap-type */
    snapStrictness?: Keyword<'mandatory' | 'proximity'>;

    /**
     * `touch-auto` | `touch-none` | `touch-manipulation` — the touch-action
     * keywords that stand alone. Written after `touchPan*` / `touchPinchZoom`
     * in one object it replaces them; written before, they replace it.
     * @see https://tailwindcss.com/docs/touch-action
     */
    touch?: Keyword<'auto' | 'none' | 'manipulation'>;
    /** Horizontal pan: `touch-pan-x` | `touch-pan-left` | `touch-pan-right`. Combines with the other `touch*` groups. */
    touchPanX?: Keyword<'x' | 'left' | 'right'>;
    /** Vertical pan: `touch-pan-y` | `touch-pan-up` | `touch-pan-down`. Combines with the other `touch*` groups. */
    touchPanY?: Keyword<'y' | 'up' | 'down'>;
    /** `touch-pinch-zoom`. Combines with the other `touch*` groups. */
    touchPinchZoom?: boolean;

    /**
     * `contain-none` | `contain-strict` | `contain-content` — the containment
     * keywords that stand alone. Written after the `contain*` groups in one
     * object it replaces them; written before, they replace it.
     * @see https://developer.mozilla.org/docs/Web/CSS/contain
     */
    contain?: Keyword<'none' | 'strict' | 'content'>;
    /** Size containment: `contain-size` | `contain-inline-size`. Combines with the other `contain*` groups. */
    containSize?: Keyword<'size' | 'inline-size'>;
    /** `contain-layout`. Combines with the other `contain*` groups. */
    containLayout?: boolean;
    /** `contain-paint`. Combines with the other `contain*` groups. */
    containPaint?: boolean;
    /** `contain-style`. Combines with the other `contain*` groups. */
    containStyle?: boolean;

    /** @see https://tailwindcss.com/docs/user-select */
    select?: Keyword<'none' | 'text' | 'all' | 'auto'>;

    /** @see https://tailwindcss.com/docs/will-change */
    willChange?: 'auto' | 'scroll' | 'contents' | 'transform' | (string & {});

    /** @see https://tailwindcss.com/docs/scrollbar-width */
    scrollbar?: Keyword<'auto' | 'thin' | 'none'>;

    /** @see https://tailwindcss.com/docs/scrollbar-color */
    scrollbarThumb?: ColorPropValue;

    /** @see https://tailwindcss.com/docs/scrollbar-color */
    scrollbarTrack?: ColorPropValue;

    /** @see https://tailwindcss.com/docs/scrollbar-gutter */
    scrollbarGutter?: Keyword<'auto' | 'stable' | 'both'>;

    /** @see https://tailwindcss.com/docs/zoom */
    zoom?: number | (string & {});

    /** @see https://tailwindcss.com/docs/tab-size */
    tabSize?: number | (string & {});
}

// ============================================================================
// SVG Properties
// ============================================================================

/**
 *
 */
export interface SvgProps {
    /** @see https://tailwindcss.com/docs/fill */
    fill?: Keyword<'none' | 'current'> | ColorPropValue;

    /** @see https://tailwindcss.com/docs/stroke */
    stroke?: Keyword<'none' | 'current'> | ColorPropValue;

    /** @see https://tailwindcss.com/docs/stroke-width */
    strokeWidth?: 0 | 1 | 2 | number | (string & {});
}

// ============================================================================
// Table Properties
// ============================================================================

/**
 *
 */
export interface TableProps {
    /** @see https://tailwindcss.com/docs/border-collapse */
    borderCollapse?: Keyword<'collapse' | 'separate'>;

    /** @see https://tailwindcss.com/docs/border-spacing */
    borderSpacing?: SpacingValue;
    borderSpacingX?: SpacingValue;
    borderSpacingY?: SpacingValue;

    /** @see https://tailwindcss.com/docs/table-layout */
    tableLayout?: Keyword<'auto' | 'fixed'>;

    /** @see https://tailwindcss.com/docs/caption-side */
    caption?: Keyword<'top' | 'bottom'>;
}

// ============================================================================
// Mask Properties
// ============================================================================

/**
 * One mask gradient stop. Position and colour are DIFFERENT custom properties,
 * so a stop may carry both and emits one utility for each. A scalar is a
 * position when numeric, a colour otherwise; a bare CSS variable reads as a
 * position, so a variable meant as a colour goes in `color`.
 */
export interface MaskStopObject {
    /** Gradient position — a percentage, a spacing step, or a CSS variable. */
    at?: string | number;
    /** Stop colour. */
    color?: ColorValue;
    /** Colour opacity, applied as the `/<op>` modifier. */
    op?: number | string;
}

/** A mask gradient stop, scalar or explicit. */
export type MaskStop = string | number | MaskStopObject;

/** One side of the linear mask layer. */
export interface MaskEdge {
    from?: MaskStop;
    to?: MaskStop;
}

/**
 * The linear mask layer. `angle` and the per-side edges both write
 * `--tw-mask-linear`, so declaring both leaves the cascade to pick one — the
 * merge keeps whichever the later object declared.
 */
export interface MaskLinearProps {
    /** Gradient angle in degrees, negative for the mirrored direction. */
    angle?: string | number;
    from?: MaskStop;
    to?: MaskStop;
    /** Top edge. */
    t?: MaskEdge;
    /** Right edge. */
    r?: MaskEdge;
    /** Bottom edge. */
    b?: MaskEdge;
    /** Left edge. */
    l?: MaskEdge;
    /** Left and right edges. */
    x?: MaskEdge;
    /** Top and bottom edges. */
    y?: MaskEdge;
}

/** The radial mask layer. `at`, `size` and `shape` each own their own variable. */
export interface MaskRadialProps {
    /** Focal position, e.g. `top`, `bottom-left`, `center`. */
    at?: string;
    /** Gradient extent. */
    size?: 'closest-side' | 'closest-corner' | 'farthest-side' | 'farthest-corner' | (string & {});
    shape?: 'circle' | 'ellipse';
    from?: MaskStop;
    to?: MaskStop;
}

/** The conic mask layer. */
export interface MaskConicProps {
    /** Starting angle in degrees. */
    angle?: string | number;
    from?: MaskStop;
    to?: MaskStop;
}

/**
 *
 */
export interface MaskProps {
    /** CSS mask shorthand */
    mask?: 'none' | (string & {});
    /** CSS mask-size */
    maskSize?: 'auto' | 'cover' | 'contain' | (string & {});
    /** CSS mask-position */
    maskPos?: string;
    /** CSS mask-repeat */
    maskRepeat?: Keyword<'repeat' | 'no-repeat' | 'repeat-x' | 'repeat-y' | 'round' | 'space'>;
    /** CSS mask-clip */
    maskClip?:
        | 'border'
        | 'content'
        | 'fill'
        | 'padding'
        | 'stroke'
        | 'view'
        | 'no-clip'
        | (string & {});
    /** CSS mask-origin */
    maskOrigin?: 'border' | 'content' | 'fill' | 'padding' | 'stroke' | 'view' | (string & {});
    /** CSS mask-mode */
    maskMode?: Keyword<'alpha' | 'luminance' | 'match-source'>;
    /** CSS mask-type, for an SVG `<mask>` */
    maskType?: Keyword<'alpha' | 'luminance'>;
    /** CSS mask-composite */
    maskComposite?: Keyword<'add' | 'subtract' | 'intersect' | 'exclude'>;

    /**
     * The linear mask layer — `--tw-mask-linear`.
     *
     * Declare EITHER an angle with its stops, OR per-side edges: both write the
     * same custom property, so they are alternative modes, not fields to
     * combine. Sides compose with each other, since each owns its own variable;
     * `x` and `y` simply write two.
     */
    maskLinear?: MaskLinearProps;
    /** The radial mask layer — `--tw-mask-radial`. */
    maskRadial?: MaskRadialProps;
    /** The conic mask layer — `--tw-mask-conic`. */
    maskConic?: MaskConicProps;
}

// ============================================================================
// Variant Modifiers (Recursive)
// ============================================================================

/**
 * A key under `group` or `peer` that is a selector (`'.is-open'`) and not a
 * group's name. A custom selector is in brackets: `'[.is-open:hover]'`.
 *
 * @internal Used by csszyx's own packages; not a stable API.
 */
export type GroupSelector = `${'.' | '#' | '['}${string}`;

/** What a group's name holds: a state, or a selector of the marked element. */
interface GroupStates extends VariantModifiers {
    [selector: `.${string}` | `#${string}`]: SzProps;
}

/**
 * The keys of `group` and `peer` that are no state: a selector holds a style,
 * and a group's name holds the group's states. So a typo of a state, which
 * reads as a name, is refused for the style it holds.
 */
interface GroupNames {
    [name: string]: VariantModifiers | GroupStates;
    [selector: GroupSelector]: SzProps;
}

/**
 * Variant modifiers for pseudo-classes, breakpoints, and states.
 * These allow nesting SzProps for conditional styling.
 */
export interface VariantModifiers {
    // Pseudo-classes
    hover?: SzProps;
    focus?: SzProps;
    active?: SzProps;
    visited?: SzProps;
    target?: SzProps;
    first?: SzProps;
    last?: SzProps;
    only?: SzProps;
    odd?: SzProps;
    even?: SzProps;
    firstOfType?: SzProps;
    lastOfType?: SzProps;
    onlyOfType?: SzProps;
    empty?: SzProps;
    disabled?: SzProps;
    enabled?: SzProps;
    checked?: SzProps;
    indeterminate?: SzProps;
    default?: SzProps;
    required?: SzProps;
    valid?: SzProps;
    invalid?: SzProps;
    inRange?: SzProps;
    outOfRange?: SzProps;
    placeholderShown?: SzProps;
    autofill?: SzProps;
    readOnly?: SzProps;
    focusWithin?: SzProps;
    focusVisible?: SzProps;

    // Pseudo-elements
    before?: SzProps;
    after?: SzProps;
    placeholder?: SzProps;
    file?: SzProps;
    marker?: SzProps;
    selection?: SzProps;
    firstLine?: SzProps;
    firstLetter?: SzProps;
    backdrop?: SzProps;

    // Responsive breakpoints
    sm?: SzProps;
    md?: SzProps;
    lg?: SzProps;
    xl?: SzProps;
    '2xl'?: SzProps;

    // Below a breakpoint, and a breakpoint or a width by name:
    // `min: { md: … }`, `max: { '600px': … }`
    maxSm?: SzProps;
    maxMd?: SzProps;
    maxLg?: SzProps;
    maxXl?: SzProps;
    min?: Record<string, SzProps>;
    max?: Record<string, SzProps>;

    // Container queries
    '@sm'?: SzProps;
    '@md'?: SzProps;
    '@lg'?: SzProps;
    '@xl'?: SzProps;
    '@2xl'?: SzProps;
    '@min'?: Record<string, SzProps>;
    '@max'?: Record<string, SzProps>;
    /** `true` declares a container; a string names it. */
    '@container'?: boolean | string;

    // Dark mode
    dark?: SzProps;
    light?: SzProps;

    // Motion preferences
    motionReduce?: SzProps;
    motionSafe?: SzProps;

    // Contrast preferences
    contrastMore?: SzProps;
    contrastLess?: SzProps;

    // Pointer preferences
    pointerFine?: SzProps;
    pointerCoarse?: SzProps;
    pointerNone?: SzProps;

    // Any-pointer preferences (v4.1)
    anyPointerFine?: SzProps;
    anyPointerCoarse?: SzProps;
    anyPointerNone?: SzProps;

    // Form validation (v4.1)
    userValid?: SzProps;
    userInvalid?: SzProps;

    // Details / inverted-colors / noscript (v4.1)
    detailsContent?: SzProps;
    invertedColors?: SzProps;
    noscript?: SzProps;

    // Forced-colors media variant
    forcedColors?: SzProps;

    // Print
    print?: SzProps;

    // Starting-style + inert state variants
    starting?: SzProps;
    inert?: SzProps;
    open?: SzProps;

    // Every child, and every descendant
    '*'?: SzProps;
    '**'?: SzProps;

    // Orientation
    portrait?: SzProps;
    landscape?: SzProps;

    // RTL/LTR
    rtl?: SzProps;
    ltr?: SzProps;

    // Group/Peer modifiers (true = class, string = named, object = nested
    // variants, or a group's name or a selector holding them)
    group?: boolean | string | SzProps | GroupNames;
    peer?: boolean | string | SzProps | GroupNames;

    // Not modifier
    not?: SzProps;

    // Has modifier
    has?: Record<string, SzProps>;

    // Aria states
    aria?: Record<string, SzProps>;

    // Data attributes
    data?: Record<string, SzProps>;

    // Supports queries
    supports?: Record<string, SzProps>;

    // Arbitrary variants (object-valued): container queries (`@container`,
    // `@container/sidebar`), arbitrary breakpoints (`min-[320px]`/`max-[600px]`),
    // and arbitrary selectors (`[&>span]`). A scalar typo key like `bgColor`
    // matches no pattern and is not a known prop → rejected by tsc. Force a
    // genuinely-new Tailwind utility csszyx has no key for yet with `@ts-expect-error`.
    // `@md`/`@lg`/`@max-[600px]` are container-query variants (object body);
    // `@container` / `@container/sidebar` are container-declaration markers
    // (boolean, or the container's name), and `@min` / `@max` hold sizes, so
    // this `@`-sig accepts each: a named `@` key above must fit it.
    [variant: `@${string}`]: SzProps | Record<string, SzProps> | boolean | string | undefined;
    [variant: `min-[${string}`]: SzProps | undefined;
    [variant: `max-[${string}`]: SzProps | undefined;
    [variant: `[${string}`]: SzProps | undefined;

    // Functional variants written as a flat string key (the compiler supports
    // each of these). Covers the bare-state form (`group-hover`, `aria-checked`),
    // the named form (`group-hover/sidebar`, `peer-focus/search`), and the
    // arbitrary-param form (`group-data-[active]`, `aria-[sort=asc]`,
    // `data-[state=open]`, `has-[input:disabled]`, `supports-[display:grid]`). The
    // nested object forms (`group: { hover: {} }`, `aria: { checked: {} }`)
    // remain available via the named props above; these cover the flat spelling.
    [variant: `group-${string}`]: SzProps | undefined;
    [variant: `peer-${string}`]: SzProps | undefined;
    [variant: `has-${string}`]: SzProps | undefined;
    [variant: `aria-${string}`]: SzProps | undefined;
    [variant: `data-${string}`]: SzProps | undefined;
    [variant: `not-${string}`]: SzProps | undefined;
    [variant: `in-${string}`]: SzProps | undefined;
    [variant: `nth-${string}`]: SzProps | undefined;
    [variant: `supports-${string}`]: SzProps | undefined;
}

// ============================================================================
// Combined SzProps Type
// ============================================================================

/**
 * Base sz props without variant modifiers (to prevent infinite recursion).
 */
export type SzPropsBase = LayoutProps &
    FlexboxGridProps &
    SpacingProps &
    SizingProps &
    TypographyProps &
    BackgroundProps &
    BorderProps &
    EffectsProps &
    FilterProps &
    TransformProps &
    TransitionAnimationProps &
    InteractivityProps &
    SvgProps &
    TableProps &
    MaskProps & {
        /**
         * Arbitrary CSS escape hatch — for CSS properties with no sz/Tailwind equivalent.
         * Keys are camelCase CSS properties (or `--custom-property` for CSS vars).
         * Each entry generates a Tailwind arbitrary-property class: `[prop:value]`.
         *
         * @example
         * { css: { writingMode: 'vertical-lr', touchAction: 'none' } }
         * // → [writing-mode:vertical-lr] [touch-action:none]
         *
         * { css: { '--my-color': 'red' } }
         * // → [--my-color:red]
         */
        css?: CSS.Properties & { [cssVar: `--${string}`]: string | number };

        /**
         * A CSS custom property written as a KEY, which both engines lower to
         * the same arbitrary-property class the `css:` spelling produces. It is
         * the shorter form for a design system that sets a token beside the
         * utilities reading it, and it nests under a variant like any other key.
         *
         * @example
         * { '--brand': 'navy', dark: { '--brand': 'white' } }
         * // → [--brand:navy] dark:[--brand:white]
         */
        [cssVar: `--${string}`]: string | number;
    };

/**
 * Complete sz prop type with all properties and variant modifiers.
 *
 * @example
 * ```tsx
 * <div sz={{ p: 4, bg: 'blue-500', hover: { bg: 'blue-700' } }} />
 * ```
 */
export type SzProps = SzPropsBase & VariantModifiers;

/**
 * Array element type for sz array composition — a style object, a class string
 * (e.g. a compiled `szsc` slot forwarded into `sz`), or a falsy conditional
 * guard (`false | null | undefined` are skipped). Composition is LATER WINS:
 * on the same property, a later element's value overrides an earlier one's —
 * statically merged at build when every element is a static object, otherwise
 * group-merged at runtime with `szcn` semantics.
 */
export type SzArrayElement = SzProps | string | false | null | undefined;

/**
 * All accepted forms of the `sz` prop:
 * - A style object: `sz={{ p: 4, bg: 'blue-500' }}`
 * - A style object under a condition: `sz={open && { p: 4 }}`
 * - An array of style objects for composition: `sz={[layout, text, isActive && active]}`
 * - A class string that comes from elsewhere, such as a forwarded `className`
 *   or the result of `szcn(...)`. Nothing checks it, so it is not the place
 *   to write Tailwind classes by hand.
 *
 * @example
 * ```tsx
 * <div sz={{ p: 4, bg: 'blue-500' }} />
 * <div sz={[base, isActive && activeStyle]} />
 * <div sz={[base, className]} />
 * ```
 *
 * The array member is `readonly` because `as const` is the authoring advice
 * for a shared style object, and on an array that produces a readonly tuple.
 * A mutable element type would reject exactly what the docs recommend, and
 * nothing reads an sz array more than once or writes to it.
 */
export type SzPropValue = string | false | SzProps | readonly SzArrayElement[];

/**
 * Value of the `szs` prop — a map of a component's slot names to sz values, so a
 * consumer styles the parts a compound component renders internally. The build
 * transform compiles each slot VALUE to its Tailwind class string (keeping the
 * key), safelists and mangles the classes exactly like `sz`, and rewrites the
 * whole attribute to `szsc` — the string-typed prop the component reads (see
 * {@link SzsProps}).
 *
 * Component authors declare their slot set so consumers get autocompletion and
 * typo checking:
 *
 * @example
 * ```tsx
 * type CardProps = { title: string } & SzsProps<'header' | 'icon'>;
 * // consumer:
 * <Card szs={{ header: { bg: 'gray-100' }, icon: { color: 'red-500' } }} />
 * ```
 *
 * A slot is read at build time, so `open && { … }` is no slot value.
 */
export type Szs<Slots extends string = string> = Partial<
    Record<Slots, Exclude<SzPropValue, false>>
>;

/**
 * The compiled form of an {@link Szs} slot map — what a component actually
 * RECEIVES at runtime.
 *
 * The build replaces every `szs={{ … }}` call site with
 * `szsc={{ slot: "class string" }}`, so slot values arrive as plain class
 * strings and forward straight into a child `className` with no cast:
 *
 * @example
 * ```tsx
 * function Card({ szsc }: SzsProps<'header'>) {
 *     return <div className={szsc?.header} />;
 * }
 * ```
 */
export type SzsCompiled<Slots extends string = string> = Partial<Record<Slots, string>>;

/**
 * Both faces of slot styling for a compound component, from ONE slot union.
 *
 * A prop cannot be typed differently for its writer and its reader, so slot
 * styling is split into two props bridged by the compiler: consumers write
 * `szs` (the sz-object authoring surface, with autocompletion), the build
 * rewrites the attribute into `szsc` (compiled class strings), and the
 * component reads only `szsc`. Declaring both through this helper keeps the
 * two sides on the same slot union — adding a slot in one place can never
 * silently desync the other.
 *
 * @example
 * ```tsx
 * type CardProps = { title: string } & SzsProps<'header' | 'icon'>;
 *
 * function Card({ title, szsc }: CardProps) {
 *     return <div className={szsc?.header}>{title}</div>;
 * }
 * // consumer:
 * <Card title="Hi" szs={{ header: { bg: 'gray-100' } }} />
 * ```
 */
export interface SzsProps<Slots extends string = string> {
    /**
     * The AUTHORING face: consumers pass sz objects (or class strings) per
     * slot. The compiler replaces this attribute at build time, so the
     * component never receives it at runtime — read {@link SzsProps.szsc}.
     */
    szs?: Szs<Slots>;
    /**
     * The COMPILED face: class strings the build derived from the consumer's
     * `szs`. This is the prop the component reads and forwards into child
     * `className`s. `undefined` when the call site was not compiled (no `szs`
     * passed, or the value broke the pure-literal v1 contract — the build
     * warns in that case).
     */
    szsc?: SzsCompiled<Slots>;
}
