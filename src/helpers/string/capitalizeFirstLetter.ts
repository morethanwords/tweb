export default function capitalizeFirstLetter(string: string, locale?: boolean) {
  const first = string.charAt(0);
  return (locale ? first.toLocaleUpperCase() : first.toUpperCase()) + string.slice(1);
}
