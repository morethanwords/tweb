export default function extractConferenceSlug(link: string): string | undefined {
  return /[?&#]slug=([^&#]+)/.exec(link)?.[1] ||
    /\/call\/([^/?&#]+)/.exec(link)?.[1];
}
