import React, { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';

const HOLD_AT = 95;
const FULL_BAR_MS = 350;

// A progress line from 0 to 100%. Loading one project gives no real percentage, so the line
// is an estimate: it slows down towards 95% and reaches 100% only when `done` is true.
function LoadingProgress({ label, done, onFinished }) {
    const [percent, setPercent] = useState(0);
    const finishedRef = useRef(onFinished);
    finishedRef.current = onFinished;

    useEffect(() => {
        if (done) {
            setPercent(100);
            const timer = setTimeout(() => finishedRef.current(), FULL_BAR_MS);
            return () => clearTimeout(timer);
        }
        const start = Date.now();
        const timer = setInterval(() => {
            setPercent(Math.floor(HOLD_AT * (1 - Math.exp((start - Date.now()) / 1500))));
        }, 100);
        return () => clearInterval(timer);
    }, [done]);

    return (
        <div className="mx-auto flex min-h-[400px] max-w-md flex-col justify-center">
            <div className="mb-2 flex items-baseline justify-between text-sm">
                <span className="font-medium text-gray-900">{label}</span>
                <span className="font-semibold tabular-nums text-teal-700">{percent}%</span>
            </div>
            <div
                role="progressbar"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                className="h-2 overflow-hidden rounded-full bg-gray-200"
            >
                <div
                    className="h-full rounded-full bg-teal-700 transition-[width] duration-200 ease-out motion-reduce:transition-none"
                    style={{ width: `${percent}%` }}
                />
            </div>
        </div>
    );
}

LoadingProgress.propTypes = {
    label: PropTypes.string.isRequired,
    done: PropTypes.bool.isRequired,
    onFinished: PropTypes.func.isRequired,
};

export default LoadingProgress;
