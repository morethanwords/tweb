/** The marks that set the direction of what follows them: drawn as nothing, they reorder what is drawn after them */
export const BIDI_CONTROLS_REG_EXP = /[‎‏‪-‮⁦-⁩]/g;

/**
 * A file name someone else chose, as it is shown and as it is saved: each direction mark in it becomes `_`, as
 * tdesktop's FileNameFromUserString has it, or `Invoice-‮fdp.exe` would read as `Invoice-exe.pdf` and be saved
 * as an .exe
 */
export function fileNameFromUserString(name: string) {
  return name.replace(BIDI_CONTROLS_REG_EXP, '_');
}
