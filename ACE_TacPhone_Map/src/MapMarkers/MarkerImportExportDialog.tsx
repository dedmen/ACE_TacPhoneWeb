import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { MarkerCreationData } from './MarkerApi';
import type { ExportableMarkerData } from './MarkerLayer';
import {
    parseTacControlMarkers,
    serializeTacControlMarkers,
    toMarkerCreationData,
    TACPHONE_MARKERS_FILENAME,
    type TacControlExportInput,
    type TacControlParseResult,
} from './MarkerTacControlSchema';
import DialogStyle from './MarkerImportExportDialog.module.scss';
import { t } from '../i18n';

interface MarkerImportExportDialogProps {
    /** Map container size in pixels, for the centered placement. */
    containerSize: { width: number; height: number };
    /** Live registry read behind the export button. */
    getExportMarkers: () => ExportableMarkerData[];
    /** True when a marker with that internal name is already registered. */
    hasMarker: (name: string) => boolean;
    /** One imported marker; routed through MarkerModule.createMarker. */
    onCreateMarker: (marker: MarkerCreationData) => void;
    onCancel: () => void;
}

type DownloadStatus =
    | { kind: 'idle' }
    | { kind: 'done'; count: number }
    | { kind: 'unsupported' };

type CopyStatus =
    | { kind: 'idle' }
    | { kind: 'done' }
    | { kind: 'unavailable' };

type ImportStatus =
    | { kind: 'idle' }
    | { kind: 'unsupported' }
    | { kind: 'invalid' }
    | { kind: 'empty' }
    | {
        kind: 'ready';
        result: TacControlParseResult;
        /** Marker ids the user selected for import. */
        checked: Set<string>;
    };

// In-game the page loads in a sandboxed blob: iframe with no file system at
// all (the host's IsArma() makes the same check). The file picker and the
// download button are desktop conveniences, offered only where files exist;
// the paste box and the JSON view are the in-game paths.
const SUPPORTS_FILES = typeof window !== 'undefined' && !window.location.href.startsWith('blob:');

/** Maps the registry row to the TacControl export input shape. */
function toExportInput(marker: ExportableMarkerData): TacControlExportInput {
    // The web marker state carries no brush (the game push tuple omits it),
    // so the export writes TacControl's own default brush.
    return {
        id: marker.name,
        type: marker.type,
        color: marker.color,
        dir: marker.dir,
        position: marker.position,
        text: marker.label,
        shape: marker.shape,
        alpha: marker.alpha,
        brush: 'Solid',
        size: marker.size,
        channel: marker.channel,
        polyline: marker.polyline,
    };
}

export function MarkerImportExportDialog({
    containerSize,
    getExportMarkers,
    hasMarker,
    onCreateMarker,
    onCancel,
}: MarkerImportExportDialogProps): React.JSX.Element {
    const [placement, setPlacement] = useState<{ left: number; top: number } | null>(null);
    const [downloadStatus, setDownloadStatus] = useState<DownloadStatus>({ kind: 'idle' });
    const [copyStatus, setCopyStatus] = useState<CopyStatus>({ kind: 'idle' });
    const [exportJson, setExportJson] = useState<string | null>(null);
    const [pasteText, setPasteText] = useState('');
    /** The text the current marker list was parsed from, so the Import
     *  button only re-parses when the text actually changed. */
    const [parsedText, setParsedText] = useState<string | null>(null);
    /** True once the user has edited the paste box, so stale paste text
     *  can not clobber a list that a chosen file just produced. */
    const [pasteTouched, setPasteTouched] = useState(false);
    const [importStatus, setImportStatus] = useState<ImportStatus>({ kind: 'idle' });
    const dialogRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const jsonViewRef = useRef<HTMLTextAreaElement>(null);

    // A marker added while the dialog is open (another player's upsert) must
    // re-enable the export buttons: the count is a snapshot refreshed by the
    // marker manager's markers.changed publish, not a registry read in render.
    const markerCount = useSyncExternalStore(
        useCallback(
            (onStoreChange: () => void) =>
                window.TacPhone.interApp.subscribe('markers.changed', onStoreChange),
            [],
        ),
        () => getExportMarkers().length,
    );

    // Centered: the dialog has no anchor marker to place against.
    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) {
            return;
        }

        const width = dialog.offsetWidth;
        const height = dialog.offsetHeight;
        const containerWidth = Math.max(containerSize.width, width + 24);
        const containerHeight = Math.max(containerSize.height, height + 24);
        const margin = 12;

        const clampX = (value: number): number => Math.min(Math.max(value, margin), Math.max(margin, containerWidth - width - margin));
        const clampY = (value: number): number => Math.min(Math.max(value, margin), Math.max(margin, containerHeight - height - margin));

        setPlacement({
            left: clampX((containerWidth - width) / 2),
            top: clampY((containerHeight - height) / 2),
        });
    }, [containerSize]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent): void => {
            if (event.key === 'Escape') {
                onCancel();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [onCancel]);

    // The JSON view opens pre-selected so a long-press / Ctrl+C copies it
    // without any extra tap.
    useEffect(() => {
        if (exportJson !== null) {
            jsonViewRef.current?.focus();
            jsonViewRef.current?.select();
        }
    }, [exportJson]);

    const handleDownload = (): void => {
        const markers = getExportMarkers();
        if (markers.length === 0) {
            return;
        }

        try {
            const json = serializeTacControlMarkers(markers.map(toExportInput));
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = TACPHONE_MARKERS_FILENAME;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            setDownloadStatus({ kind: 'done', count: markers.length });
        } catch {
            setDownloadStatus({ kind: 'unsupported' });
        }
    };

    /** Toggles the read-only JSON box: the in-game way out (no downloads). */
    const handleShowJson = (): void => {
        if (exportJson !== null) {
            setExportJson(null);
            return;
        }

        const markers = getExportMarkers();
        if (markers.length === 0) {
            return;
        }

        setCopyStatus({ kind: 'idle' });
        setExportJson(serializeTacControlMarkers(markers.map(toExportInput)));
    };

    const handleCopy = async (): Promise<void> => {
        if (exportJson === null) {
            return;
        }

        try {
            if (typeof navigator === 'undefined' || !navigator.clipboard) {
                throw new Error('clipboard unavailable');
            }
            await navigator.clipboard.writeText(exportJson);
            setCopyStatus({ kind: 'done' });
        } catch {
            // No clipboard: select the box so a manual copy works.
            setCopyStatus({ kind: 'unavailable' });
            jsonViewRef.current?.select();
        }
    };

    /** Parses marker JSON (from a file or the paste box) into the list. */
    const applyParsedText = (text: string): void => {
        const result = parseTacControlMarkers(text);
        if (!result.ok) {
            setParsedText(null);
            setImportStatus({ kind: 'invalid' });
            return;
        }

        if (result.markers.length === 0) {
            setParsedText(null);
            setImportStatus({ kind: 'empty' });
            return;
        }

        // Markers that already exist are offered unchecked and locked,
        // the same way TacControl skips names that are already present.
        const checked = new Set<string>();
        for (const marker of result.markers) {
            if (!hasMarker(marker.id)) {
                checked.add(marker.id);
            }
        }

        setParsedText(text);
        setImportStatus({ kind: 'ready', result, checked });
    };

    const handleFileChosen = (event: React.ChangeEvent<HTMLInputElement>): void => {
        const file = event.target.files?.[0];
        // Reset so choosing the same file again fires another change event.
        event.target.value = '';

        if (!file) {
            return;
        }

        if (typeof file.text !== 'function') {
            setImportStatus({ kind: 'unsupported' });
            return;
        }

        // A chosen file is the newest input source; stale paste box text
        // must not win the next Import press.
        setPasteTouched(false);
        void file.text().then(applyParsedText).catch(() => {
            setImportStatus({ kind: 'invalid' });
        });
    };

    const handleImport = (): void => {
        // The paste box only re-parses when its text changed since the last
        // parse and the user actually edited it, so the second press imports
        // the checked markers (or a file's list) instead of rebuilding the
        // list — and its selections — from stale paste text.
        const pasted = pasteText.trim();
        if (pasteTouched && pasted !== '' && pasted !== parsedText) {
            applyParsedText(pasted);
            return;
        }

        if (importStatus.kind !== 'ready') {
            return;
        }

        for (const marker of importStatus.result.markers) {
            if (importStatus.checked.has(marker.id)) {
                onCreateMarker(toMarkerCreationData(marker));
            }
        }

        setPasteText('');
        setParsedText(null);
        setPasteTouched(false);
        onCancel();
    };

    const toggleChecked = (id: string): void => {
        setImportStatus((previous) => {
            if (previous.kind !== 'ready') {
                return previous;
            }

            const checked = new Set(previous.checked);
            if (checked.has(id)) {
                checked.delete(id);
            } else {
                checked.add(id);
            }

            return { ...previous, checked };
        });
    };

    const importRows = importStatus.kind === 'ready' ? importStatus.result.markers : [];
    const checkedCount = importStatus.kind === 'ready' ? importStatus.checked.size : 0;
    const skippedCount = importStatus.kind === 'ready' ? importStatus.result.skipped.length : 0;
    // With nothing checked there is nothing to import (e.g. every name
    // already exists and is locked), so the button must not silently close
    // the dialog doing nothing.
    const nothingChecked = importStatus.kind === 'ready' && importStatus.checked.size === 0;
    const importEnabled = (pasteText.trim() !== '' || importStatus.kind === 'ready') && !nothingChecked;

    return (
        <div
            className={DialogStyle.overlay}
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                    onCancel();
                }
            }}
        >
            <div
                ref={dialogRef}
                className={DialogStyle.dialog}
                role="dialog"
                aria-modal="true"
                aria-label={t('STR_ACE_Tacphone_Map_ImportExport_Title')}
                data-testid="marker-import-export-dialog"
                style={placement
                    ? { left: placement.left, top: placement.top, visibility: 'visible' }
                    : { left: 0, top: 0, visibility: 'hidden' }}
            >
                <div className={DialogStyle.header}>
                    <span className={DialogStyle.header_title}>{t('STR_ACE_Tacphone_Map_ImportExport_Title')}</span>
                    <button
                        type="button"
                        className={DialogStyle.header_close}
                        aria-label={t('str_disp_close')}
                        onClick={onCancel}
                        data-testid="marker-import-export-close"
                    >
                        ×
                    </button>
                </div>

                <div className={DialogStyle.section}>
                    <div className={DialogStyle.section_heading}>{t('str_a3_rscdisplayarsenal_buttonexport')}</div>
                    <div className={DialogStyle.row}>
                        {SUPPORTS_FILES && (
                            <button
                                type="button"
                                className={`${DialogStyle.button} ${DialogStyle.button_primary}`}
                                onClick={handleDownload}
                                disabled={markerCount === 0}
                                data-testid="marker-import-export-button"
                            >
                                {t('STR_ACE_Tacphone_Map_ImportExport_ExportButton')}
                            </button>
                        )}
                        <button
                            type="button"
                            className={DialogStyle.button}
                            onClick={handleShowJson}
                            disabled={markerCount === 0}
                            aria-expanded={exportJson !== null}
                            data-testid="marker-import-export-show-json"
                        >
                            {t('STR_ACE_Tacphone_Map_ImportExport_ShowJson')}
                        </button>
                    </div>
                    {downloadStatus.kind === 'done' && (
                        <span className={`${DialogStyle.status} ${DialogStyle.status_success}`} role="status">
                            {t('STR_ACE_Tacphone_Map_ImportExport_Exported', downloadStatus.count)}
                        </span>
                    )}
                    {SUPPORTS_FILES && downloadStatus.kind === 'unsupported' && (
                        <span className={`${DialogStyle.status} ${DialogStyle.status_error}`} role="alert">
                            {t('STR_ACE_Tacphone_Map_ImportExport_DownloadUnsupported')}
                        </span>
                    )}
                    {exportJson !== null && (
                        <>
                            <textarea
                                ref={jsonViewRef}
                                readOnly
                                value={exportJson}
                                className={DialogStyle.textarea}
                                aria-label={t('STR_ACE_Tacphone_Map_ImportExport_ShowJson')}
                                data-testid="marker-import-export-json-view"
                            />
                            <div className={DialogStyle.row}>
                                <button
                                    type="button"
                                    className={DialogStyle.button}
                                    onClick={() => { void handleCopy(); }}
                                    data-testid="marker-import-copy"
                                >
                                    {t('str_ca_copy')}
                                </button>
                                {copyStatus.kind === 'done' && (
                                    <span className={`${DialogStyle.status} ${DialogStyle.status_success}`} role="status">
                                        {t('STR_ACE_Tacphone_Map_ImportExport_Copied')}
                                    </span>
                                )}
                                {copyStatus.kind === 'unavailable' && (
                                    <span className={`${DialogStyle.status} ${DialogStyle.status_error}`} role="alert">
                                        {t('STR_ACE_Tacphone_Map_ImportExport_CopyUnavailable')}
                                    </span>
                                )}
                            </div>
                        </>
                    )}
                </div>

                <div className={DialogStyle.section}>
                    <div className={DialogStyle.section_heading}>{t('str_a3_rscdisplayarsenal_buttonimport')}</div>
                    {SUPPORTS_FILES && (
                        <div className={DialogStyle.row}>
                            <button
                                type="button"
                                className={DialogStyle.button}
                                onClick={() => fileInputRef.current?.click()}
                                data-testid="marker-import-choose-file"
                            >
                                {t('STR_ACE_Tacphone_Map_ImportExport_ChooseFile')}
                            </button>
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept=".json,.txt"
                                hidden
                                onChange={handleFileChosen}
                                data-testid="marker-import-file-input"
                            />
                        </div>
                    )}
                    <textarea
                        value={pasteText}
                        onChange={(event) => {
                            setPasteText(event.target.value);
                            setPasteTouched(true);
                        }}
                        placeholder={t('STR_ACE_Tacphone_Map_ImportExport_PastePlaceholder')}
                        className={DialogStyle.textarea}
                        data-testid="marker-import-paste"
                    />

                    {importStatus.kind === 'unsupported' && (
                        <p className={`${DialogStyle.status} ${DialogStyle.status_error}`} role="alert">
                            {t('STR_ACE_Tacphone_Map_ImportExport_ImportUnsupported')}
                        </p>
                    )}
                    {importStatus.kind === 'invalid' && (
                        <p className={`${DialogStyle.status} ${DialogStyle.status_error}`} role="alert">
                            {t('STR_ACE_Tacphone_Map_ImportExport_InvalidFile')}
                        </p>
                    )}
                    {importStatus.kind === 'empty' && (
                        <p className={DialogStyle.status} role="status">
                            {t('STR_ACE_Tacphone_Map_ImportExport_NoMarkers')}
                        </p>
                    )}
                    {importStatus.kind === 'ready' && (
                        <>
                            {skippedCount > 0 && (
                                <p className={DialogStyle.status}>
                                    {t('STR_ACE_Tacphone_Map_ImportExport_Skipped', skippedCount)}
                                </p>
                            )}
                            <div>
                                {importRows.map((marker) => {
                                    const exists = hasMarker(marker.id);
                                    return (
                                        <label key={marker.id} className={DialogStyle.marker_row}>
                                            <input
                                                type="checkbox"
                                                checked={importStatus.checked.has(marker.id) && !exists}
                                                disabled={exists}
                                                onChange={() => toggleChecked(marker.id)}
                                            />
                                            <span className={DialogStyle.marker_row_label}>
                                                {marker.text !== '' ? marker.text : marker.id}
                                            </span>
                                            {exists && (
                                                <span className={DialogStyle.marker_row_note}>
                                                    {t('STR_ACE_Tacphone_Map_ImportExport_AlreadyExists')}
                                                </span>
                                            )}
                                        </label>
                                    );
                                })}
                            </div>
                        </>
                    )}
                    <div className={DialogStyle.row}>
                        <button
                            type="button"
                            className={`${DialogStyle.button} ${DialogStyle.button_primary}`}
                            onClick={handleImport}
                            disabled={!importEnabled}
                            data-testid="marker-import-submit"
                        >
                            {t('str_a3_rscdisplayarsenal_buttonimport')}
                        </button>
                        {importStatus.kind === 'ready' && (
                            <span className={DialogStyle.status} role="status">
                                {t('STR_ACE_Tacphone_Map_ImportExport_Selected', checkedCount, importRows.length)}
                            </span>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
