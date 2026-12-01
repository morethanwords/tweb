/**
 * The marks that set the direction of what follows them (Unicode's Bidi_Control, as tdesktop's kBidiControls): drawn
 * as nothing, they reorder what is drawn after them
 */
export const BIDI_CONTROLS_REG_EXP = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** A text someone else wrote, shown without its direction marks: nothing in it turns around what is drawn after them */
export function withoutBidiControls(text: string) {
  return text.replace(BIDI_CONTROLS_REG_EXP, '');
}

/**
 * A file name someone else chose, as it is shown and as it is saved: each direction mark in it becomes `_`, as
 * tdesktop's FileNameFromUserString has it, or `Invoice-‮fdp.exe` would read as `Invoice-exe.pdf` and be saved
 * as an .exe
 */
export function fileNameFromUserString(name: string) {
  return name.replace(BIDI_CONTROLS_REG_EXP, '_');
}
