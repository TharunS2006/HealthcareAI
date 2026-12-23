/**
 * The State Emblem of India, for a production build only.
 *
 * It may be used only by the Government (State Emblem of India (Prohibition of
 * Improper Use) Act, 2005). An evaluation build is a team's prototype, so it
 * shows the project's own mark instead (components/brand/Mark.tsx).
 */

import { PRODUCTION } from '@/lib/config/mode';
import { Seal } from '@/components/brand/Mark';

interface StateEmblemProps {
    /** Height in pixels. The emblem is narrower than it is tall. */
    size?: number;
    /** White, for the navy footer. */
    light?: boolean;
    className?: string;
}

export default function StateEmblem({ size = 60, light = false, className = '' }: StateEmblemProps) {
    if (!PRODUCTION) return <Seal size={size} tone={light ? 'light' : 'brand'} className={className} />;

    const width = Math.round(size / 1.58);
    return (
        // A static SVG in a static export: there is nothing for next/image to optimise.
        // eslint-disable-next-line @next/next/no-img-element
        <img
            src="/emblem.svg"
            alt="State Emblem of India"
            title="State Emblem of India, सत्यमेव जयते"
            width={width}
            height={size}
            className={`shrink-0 object-contain ${light ? 'brightness-0 invert' : ''} ${className}`}
        />
    );
}
