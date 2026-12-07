/** The item at `from` of `array` taken out and put at `to`, the array changed in place */
export default function moveArrayItem<T>(array: T[], from: number, to: number) {
  array.splice(to, 0, ...array.splice(from, 1));
}
