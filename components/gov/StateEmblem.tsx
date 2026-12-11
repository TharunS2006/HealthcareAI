/**
 * StateEmblem — Authentic State Emblem of India (Lion Capital of Ashoka)
 * Government of India national emblem, as carried by state government portals
 * Official authentic vector representation
 */

'use client';

import React from 'react';
import { PRODUCTION } from '@/lib/config/mode';

interface StateEmblemProps {
    className?: string;
    size?: number;
    light?: boolean;
}

export default function StateEmblem({ className = '', size = 44, light = false }: StateEmblemProps) {
    const width = size;
    const height = Math.round(size * 1.58);

    // The State Emblem of India may be used only by the Government (State
    // Emblem of India (Prohibition of Improper Use) Act, 2005). An evaluation
    // build is a team's prototype, not a government site, so it shows the
    // project's own mark; a production build deployed by the department shows
    // the emblem.
    if (!PRODUCTION) {
        return (
            <div className={`inline-flex items-center justify-center select-none flex-shrink-0 ${className}`}
                role="img" aria-label="NalamMesh prototype mark" title="NalamMesh — prototype, not an official government website">
                <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
                    <circle cx="20" cy="20" r="18" fill="none" stroke={light ? '#FFFFFF' : '#1F3A6E'} strokeWidth="2.5" />
                    <path d="M16 9h8v7h7v8h-7v7h-8v-7H9v-8h7z" fill={light ? '#FFFFFF' : '#B91C1C'} />
                </svg>
            </div>
        );
    }

    return (
        <div
            className={`inline-flex flex-col items-center justify-center select-none flex-shrink-0 ${className}`}
            title="State Emblem of India • भारत का राज्यचिन्ह • सत्यमेव जयते"
            role="img"
            aria-label="State Emblem of India"
        >
            {/* A static SVG in a static export: there is nothing for next/image to optimise. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
                src="/emblem.svg"
                alt="State Emblem of India • सत्यमेव जयते"
                width={width}
                height={height}
                className={`object-contain flex-shrink-0 ${light ? 'brightness-0 invert opacity-95' : ''}`}
                style={{ width: `${width}px`, height: `${height}px` }}
            />
        </div>
    );
}
