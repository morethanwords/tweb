/** For a `catch`: the chat already is as it was asked to be, which is no failure */
export default function ignoreChatNotModified(err: ApiError) {
  if(err?.type !== 'CHAT_NOT_MODIFIED') throw err;
}
