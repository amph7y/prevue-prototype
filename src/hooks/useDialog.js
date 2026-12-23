import { useEffect, useRef } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keyboard behaviour for a pop-up window: moves focus into it, keeps Tab inside it,
 * closes it on Escape, and puts focus back where it was when it closes.
 * Put the returned ref on the window's panel (the element with role="dialog").
 */
export default function useDialog(open, onClose) {
    const ref = useRef(null);
    const closeRef = useRef(onClose);
    closeRef.current = onClose;

    useEffect(() => {
        if (!open) return undefined;
        const previous = document.activeElement;
        const panel = ref.current;
        const items = () => (panel ? [...panel.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement) : []);

        // Focus the first field or button, or the panel itself
        const first = items()[0];
        if (first) first.focus();
        else if (panel) { panel.setAttribute('tabindex', '-1'); panel.focus(); }

        const onKey = (event) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                closeRef.current?.();
                return;
            }
            if (event.key !== 'Tab' || !panel) return;
            const list = items();
            if (list.length === 0) { event.preventDefault(); return; }
            const firstItem = list[0];
            const lastItem = list[list.length - 1];
            if (!panel.contains(document.activeElement)) { event.preventDefault(); firstItem.focus(); }
            else if (event.shiftKey && document.activeElement === firstItem) { event.preventDefault(); lastItem.focus(); }
            else if (!event.shiftKey && document.activeElement === lastItem) { event.preventDefault(); firstItem.focus(); }
        };
        document.addEventListener('keydown', onKey, true);
        return () => {
            document.removeEventListener('keydown', onKey, true);
            if (previous && typeof previous.focus === 'function' && document.contains(previous)) previous.focus();
        };
    }, [open]);

    return ref;
}
