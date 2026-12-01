/**
 * The clipboard. Written only by a tap on a Copy button (a credential ID, or the build info in About; nothing personal). It is READ ONLY BECAUSE THE HOLDER TAPPED PASTE: once for the
 * text, and once more after that text turned out to be a valid offer, to remove it (it holds a one-time
 * code). Text typed or inserted by the keyboard is never compared with the clipboard.
 */
import * as Clipboard from 'expo-clipboard';

/** The clipboard's text ('' when it is empty or cannot be read). Call only from a tap on Paste. */
export async function readClipboardOnPaste(): Promise<string> {
  try {
    return await Clipboard.getStringAsync();
  } catch {
    return '';
  }
}

/** Copies a text that is not personal; false if it did not work. Call only from a tap on Copy. */
export async function copyText(text: string): Promise<boolean> {
  try {
    return await Clipboard.setStringAsync(text);
  } catch {
    return false;
  }
}

/** Empties the clipboard if it still holds exactly `text`; true if it did. Never throws. */
export async function clearClipboardIfUnchanged(text: string): Promise<boolean> {
  try {
    if ((await Clipboard.getStringAsync()) !== text) return false;
    return await Clipboard.setStringAsync('');
  } catch {
    return false;
  }
}
