// Text-file download through an object URL in the extension page; no downloads permission.

/** Triggers a browser download of in-memory text content; revokes the object URL after the click. */
export function downloadTextFile(filename: string, content: string, mime: string): void {
	const blob = new Blob([content], { type: mime });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = filename;
	anchor.rel = "noopener";
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	// Firefox keeps the blob URL alive until the download starts; defer revocation.
	window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
