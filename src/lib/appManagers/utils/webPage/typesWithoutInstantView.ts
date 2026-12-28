/** The page of a post only lists its media: the link leads to the post itself, as in tdesktop (`IgnoreIv`) */
const WEB_PAGE_TYPES_WITHOUT_INSTANT_VIEW = new Set<string | undefined>(['telegram_message', 'telegram_album']);

export default WEB_PAGE_TYPES_WITHOUT_INSTANT_VIEW;
