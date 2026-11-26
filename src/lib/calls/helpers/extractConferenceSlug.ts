/**
 * The slug a conference invite link carries. tdesktop pulls it out of the link
 * the same way (`ExtractConferenceSlug`, calls_group_common.cpp:528) rather
 * than keeping it beside the link.
 */
export default function extractConferenceSlug(link: string): string | undefined {
  return /[?&#]slug=([^&#]+)/.exec(link)?.[1] ||
    /\/call\/([^/?&#]+)/.exec(link)?.[1];
}
