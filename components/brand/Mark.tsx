/**
 * The NalamMesh emblem: a mother, a health worker and a child, hand in hand
 * under one thatched roof, with fields in front. The bodies are two triangles
 * each, as people are drawn in the Warli wall paintings of Maharashtra.
 * scripts/generate-app-icons.py reads the shapes from here to draw the app icons.
 *
 * It is never a red cross on white. That emblem is protected in India by the
 * Geneva Conventions Act, 1960 (section 12), and is not ours to use.
 */

/* On a 96-unit grid. */
const ROOF = 'M11.6 42.4L52.6 10.4M84.4 42.4L43.4 10.4';
const EAVES = 'M16.8 45L48 20.6L79.2 45';
const HEADS = [[48.6, 35.6, 3.9], [28, 43, 3.3], [23.9, 44.2, 1.6], [68, 50.2, 3]];
const BODIES = 'M40.8 40.8H56.4L49.5 50.2L56.2 59.4H41L47.7 50.2ZM21.7 47.1H34.3L28.9 54.2L35.8 66.6H20.2L27.1 54.2ZM62.9 53H73.1L68.9 59.6L73.3 65.4H62.7L67.1 59.6Z';
const LIMBS = 'M48.6 37.9V41.8M45.4 59.4L43 74.2H41M51.8 59.4L54.2 74.2H56.2M41.2 41.3L38.4 53M56 41.3L59.8 53.8M28 45V48.1M24.7 66.6L23.6 74.2H21.8M31.3 66.6L32.4 74.2H34.2M22.1 47.6L19.4 56.8M33.9 47.6L38.4 53M68 52V54M65.8 65.4L64.1 74.2H62.5M70.2 65.4L71.9 74.2H73.5M63.3 53.5L59.8 53.8M72.7 53.5L76.2 59.8';
const GROUND = 'M14.6 76.4H81.4';
const FURROWS = 'M48 80.4V90.3M39.6 80.4L35 88.3M56.4 80.4L61 88.3M31 80.4L26.4 84.3M65 80.4L69.6 84.3';

interface EmblemProps {
    size?: number;
    /** 'light' for the navy footer and the lock screen; 'brand' for a white page. */
    tone?: 'light' | 'brand';
    className?: string;
}

/** The emblem in a ring, where a department's site has its seal. */
export function Seal({ size = 56, tone = 'brand', className = '' }: EmblemProps) {
    const light = tone === 'light';
    const white = 'rgb(var(--c-on-bar))';
    const saffron = 'rgb(var(--c-saffron))';
    return (
        <svg width={size} height={size} viewBox="0 0 96 96" className={`shrink-0 ${className}`} aria-hidden="true">
            <circle cx="48" cy="48" r="46.8" fill={light ? 'none' : 'rgb(var(--c-page))'} stroke={light ? white : 'rgb(var(--c-brand))'} strokeWidth="2" />
            {!light && <circle cx="48" cy="48" r="42.8" fill="rgb(var(--c-bar))" />}
            <path d="M15.3 75.6H80.7A42.8 42.8 0 0 1 15.3 75.6Z" fill="rgb(var(--c-flag-green))" />
            <g fill="none" strokeLinecap="round" strokeLinejoin="round">
                <path d={ROOF} stroke={saffron} strokeWidth="3.8" />
                <path d={EAVES} stroke={saffron} strokeWidth="1.7" />
                <path d={LIMBS} stroke={white} strokeWidth="2.6" />
                <path d={GROUND} stroke={white} strokeWidth="2.8" strokeLinecap="butt" />
                <path d={FURROWS} stroke={white} strokeWidth="1.1" />
                <path d={BODIES} fill={white} stroke={white} />
            </g>
            {HEADS.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} fill={white} />)}
        </svg>
    );
}
