/** Show the native file sheet where available, otherwise save the same PNG locally. */
export async function sharePng(dataUrl: string, fileName: string, title: string) {
  if (navigator.canShare) {
    const blob = await (await fetch(dataUrl)).blob();
    const file = new File([blob], fileName, { type: 'image/png' });
    if (navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title });
      return;
    }
  }
  downloadPng(dataUrl, fileName);
}
export function downloadPng(dataUrl: string, fileName: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = fileName;
  a.click();
}
