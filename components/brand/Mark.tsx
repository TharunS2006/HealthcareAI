/**
 * The NalamMesh emblem: न, the first letter of नलममेश, in a ring. The letter is
 * the outline of Noto Serif Devanagari ExtraBold (SIL Open Font License 1.1).
 * scripts/generate-app-icons.py reads it from here to draw the app icons.
 *
 * It is never a red cross on white. That emblem is protected in India by the
 * Geneva Conventions Act, 1960 (section 12), and is not ours to use.
 */

/** The letter on a 32-unit grid, 25 units wide. */
const LETTER = 'M12.33 21.3Q11.41 21.3 10.45 20.82Q9.49 20.34 8.7 19.56Q7.9 18.78 7.42 17.83Q6.94 16.87 6.94 15.91Q6.94 14.53 7.99 13.77Q9.03 13 10.98 13Q12.54 13 14.33 13.18Q16.12 13.36 17.65 13.61Q19.17 13.85 19.99 14.07V17.37Q19.14 17.29 18.3 17.26Q17.47 17.22 16.57 17.21Q15.66 17.19 14.63 17.19Q14.35 17.19 14.17 17.19Q14 17.19 13.75 17.22L13.93 16.02Q14.1 16.51 14.19 17.37Q14.28 18.22 14.28 19.1Q14.28 20.17 13.8 20.73Q13.32 21.3 12.33 21.3ZM23.25 27.26 18.71 24.32V7.15H23.82V27.26ZM5.7 8.78 3.5 5.27V4.74H26.34L28.5 8.25V8.78Z';

interface EmblemProps {
    size?: number;
    /** 'light' for the navy footer and the lock screen; 'brand' for a white page. */
    tone?: 'light' | 'brand';
    className?: string;
}

/** The letter in a ring, where a department's site has its seal. */
export function Seal({ size = 56, tone = 'brand', className = '' }: EmblemProps) {
    const light = tone === 'light';
    const line = light ? 'rgb(var(--c-on-bar))' : 'rgb(var(--c-brand))';
    return (
        <svg width={size} height={size} viewBox="0 0 48 48" className={`shrink-0 ${className}`} aria-hidden="true">
            <circle cx="24" cy="24" r="22.7" fill={light ? 'none' : 'rgb(var(--c-page))'} stroke={line} strokeWidth="1.5" />
            <circle cx="24" cy="24" r="20.1" fill={light ? 'none' : line} stroke={light ? line : 'none'} strokeWidth="0.7" />
            <path d={LETTER} transform="translate(9.3 10) scale(0.92)" fill={light ? line : 'rgb(var(--c-on-brand))'} />
        </svg>
    );
}
