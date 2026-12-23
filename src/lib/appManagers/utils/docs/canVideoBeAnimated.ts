type CanVideoBeAnimatedArgs = {
  noSound: boolean;
  size: number;
  isEditingMediaFromAlbum?: boolean;
};

export default function canVideoBeAnimated({noSound, size, isEditingMediaFromAlbum}: CanVideoBeAnimatedArgs) {
  return !isEditingMediaFromAlbum && noSound &&
    size > (10 * 1024) &&
    size < (10 * 1024 * 1024);
}
