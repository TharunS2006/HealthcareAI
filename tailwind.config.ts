import type { Config } from "tailwindcss";

/**
 * Colours, type sizes and corners for the whole app.
 *
 * The look is an Indian government department's: navy, with the tricolour as
 * a line at the top of the page, square boxes with a heading bar, and Noto
 * Sans, the typeface the Government of India's Digital Brand Identity Manual
 * (v3.0, 2025) asks for in every script. The type sizes are that manual's:
 * 36, 24, 20, 16, 14 and 12px, with 28 and 18 between them.
 *
 * Each colour is a CSS variable set in app/globals.css, so high contrast mode
 * changes all of them in one place. This list replaces Tailwind's own palette
 * instead of extending it: a stock class such as `bg-slate-100` produces
 * nothing here, which keeps stray colours out.
 *
 * Red, yellow and green mean triage priority, and red also means danger or a
 * failure. Do not use them for decoration.
 */
const token = (name: string) => `rgb(var(--c-${name}) / <alpha-value>)`;

const config: Config = {
    content: [
        "./components/**/*.{js,ts,jsx,tsx,mdx}",
        "./app/**/*.{js,ts,jsx,tsx,mdx}",
        "./lib/**/*.{ts,tsx}",
    ],
    theme: {
        colors: {
            transparent: 'transparent',
            current: 'currentColor',
            inherit: 'inherit',
            ground: token('ground'),
            page: token('page'),
            wash: token('wash'),
            ink: { DEFAULT: token('ink'), 2: token('ink-2'), 3: token('ink-3') },
            line: { DEFAULT: token('line'), strong: token('line-strong') },
            brand: { DEFAULT: token('brand'), dark: token('brand-dark'), tint: token('brand-tint'), line: token('brand-line') },
            'on-brand': token('on-brand'),
            bar: { DEFAULT: token('bar'), dark: token('bar-dark') },
            'on-bar': token('on-bar'),
            saffron: token('saffron'),
            'flag-green': token('flag-green'),
            red: { DEFAULT: token('red'), dark: token('red-dark'), tint: token('red-tint') },
            'on-red': token('on-red'),
            yellow: { DEFAULT: token('yellow'), tint: token('yellow-tint') },
            'on-yellow': token('on-yellow'),
            green: { DEFAULT: token('green'), tint: token('green-tint') },
            'on-green': token('on-green'),
        },
        fontFamily: {
            sans: ['Noto Sans', 'Noto Sans Devanagari', 'Nirmala UI', 'Kohinoor Devanagari', 'Arial', 'sans-serif'],
        },
        fontSize: {
            xs: ['0.75rem', '1.125rem'],
            sm: ['0.875rem', '1.3125rem'],
            base: ['1rem', '1.5rem'],
            lg: ['1.125rem', '1.625rem'],
            xl: ['1.25rem', '1.75rem'],
            '2xl': ['1.5rem', '2rem'],
            '3xl': ['1.75rem', '2.25rem'],
            '4xl': ['2.25rem', '2.875rem'],
        },
        fontWeight: { normal: '400', medium: '500', semibold: '600', bold: '700' },
        borderRadius: { none: '0', sm: '2px', DEFAULT: '2px', full: '9999px' },
        boxShadow: { none: 'none', pop: '0 8px 28px rgb(0 0 0 / 0.18)' },
        extend: {
            maxWidth: { page: '84rem', text: '44rem' },
        },
    },
    plugins: [],
};

export default config;
