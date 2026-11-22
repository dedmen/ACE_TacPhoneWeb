import React, { useEffect, useRef } from 'react';
import MenuStyle from './MarkerToolsButton.module.scss';
import { t } from '../i18n';

// Same tap guard as MarkerContextMenu: the tap that opens the menu ends in a
// derived click that must not activate anything.
const OPEN_GUARD_MS = 150;

interface MarkerToolsButtonProps {
    /** Whether the tools menu is open; owned by MarkerOverlay. */
    open: boolean;
    /** Toggle the menu from the corner button. */
    onToggle: () => void;
    /** "New marker": opens the create dialog at the current view center. */
    onNewMarker: () => void;
    /** "Import / Export": opens the import/export dialog. */
    onImportExport: () => void;
    /** Close the menu (outside tap, Escape or an item that already ran). */
    onClose: () => void;
}

/**
 * Fixed bottom-right corner button ("…") with a small tools menu: New marker
 * and Import / Export. The menu opens above the button; interaction follows
 * the MarkerContextMenu pattern (pointerdown+pointerup items, open guard,
 * Escape, outside pointerdown closes).
 */
export function MarkerToolsButton({
    open,
    onToggle,
    onNewMarker,
    onImportExport,
    onClose,
}: MarkerToolsButtonProps): React.JSX.Element {
    const containerRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const openedAtRef = useRef(0);
    const pressedRef = useRef<string | null>(null);

    useEffect(() => {
        if (open) {
            openedAtRef.current = Date.now();
            return;
        }

        pressedRef.current = null;
    }, [open]);

    useEffect(() => {
        if (!open) {
            return;
        }

        const handleDocumentPointerDown = (event: PointerEvent): void => {
            const container = containerRef.current;
            // The button itself is the toggle; tapping it again closes via
            // its own click instead of a double close/reopen.
            if (container && !container.contains(event.target as Node)) {
                onClose();
            }
        };

        const handleDocumentKeyDown = (event: KeyboardEvent): void => {
            if (event.key === 'Escape') {
                onClose();
            }
        };

        document.addEventListener('pointerdown', handleDocumentPointerDown, true);
        document.addEventListener('keydown', handleDocumentKeyDown);
        return () => {
            document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
            document.removeEventListener('keydown', handleDocumentKeyDown);
        };
    }, [open, onClose]);

    const isOpenGuardActive = (): boolean => Date.now() - openedAtRef.current < OPEN_GUARD_MS;

    const runAction = (action: string): void => {
        if (action === 'import-export') {
            onImportExport();
        } else if (action === 'new') {
            onNewMarker();
        }
    };

    const handleItemPointerDown = (event: React.PointerEvent<HTMLButtonElement>): void => {
        event.stopPropagation();
        if (isOpenGuardActive()) {
            return;
        }

        pressedRef.current = event.currentTarget.dataset.action ?? null;
    };

    const handleItemPointerUp = (event: React.PointerEvent<HTMLButtonElement>): void => {
        event.stopPropagation();

        const action = pressedRef.current;
        pressedRef.current = null;

        if (!action || action !== event.currentTarget.dataset.action || isOpenGuardActive()) {
            return;
        }

        event.preventDefault();
        runAction(action);
    };

    const handleItemClick = (event: React.MouseEvent<HTMLButtonElement>): void => {
        // Pointer clicks are handled by pointerdown+pointerup above. Only
        // keyboard activation (detail === 0) reaches this path.
        if (event.detail !== 0 || isOpenGuardActive()) {
            return;
        }

        runAction(event.currentTarget.dataset.action ?? '');
    };

    return (
        <div ref={containerRef} className={MenuStyle.tools_container}>
            {open && (
                <div
                    className={MenuStyle.tools_menu}
                    role="menu"
                    aria-label={t('STR_ACE_Tacphone_Map_MarkerTools_Title')}
                    data-testid="marker-tools-menu"
                >
                    <div className={MenuStyle.tools_menu_heading}>{t('STR_ACE_Tacphone_Map_MarkerTools_Title')}</div>
                    <button
                        type="button"
                        role="menuitem"
                        data-action="new"
                        className={MenuStyle.tools_menu_item}
                        onPointerDown={handleItemPointerDown}
                        onPointerUp={handleItemPointerUp}
                        onPointerCancel={() => { pressedRef.current = null; }}
                        onPointerLeave={() => { pressedRef.current = null; }}
                        onClick={handleItemClick}
                        data-testid="marker-tools-new"
                    >
                        {t('STR_ACE_Tacphone_Map_MarkerTools_New')}
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        data-action="import-export"
                        className={MenuStyle.tools_menu_item}
                        onPointerDown={handleItemPointerDown}
                        onPointerUp={handleItemPointerUp}
                        onPointerCancel={() => { pressedRef.current = null; }}
                        onPointerLeave={() => { pressedRef.current = null; }}
                        onClick={handleItemClick}
                        data-testid="marker-tools-import-export"
                    >
                        {t('STR_ACE_Tacphone_Map_MarkerTools_ImportExport')}
                    </button>
                </div>
            )}
            <button
                ref={buttonRef}
                type="button"
                className={`${MenuStyle.tools_btn}${open ? ` ${MenuStyle.active}` : ''}`}
                aria-label={t('STR_ACE_Tacphone_Map_MarkerTools_Title')}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={onToggle}
                data-testid="marker-tools-button"
            >
                …
            </button>
        </div>
    );
}
