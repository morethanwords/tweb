import type {InputGroupCall} from '@layer';

/** The access hash is authorization, not identity; slugs and invite-message references cannot equal a canonical id until the server resolves them, so cross-constructor comparisons fail. */
export default function sameInputGroupCall(left: InputGroupCall, right: InputGroupCall): boolean {
  if(left._ !== right._) return false;

  switch(left._) {
    case 'inputGroupCall':
      return String(left.id) === String((right as InputGroupCall.inputGroupCall).id);
    case 'inputGroupCallSlug':
      return left.slug === (right as InputGroupCall.inputGroupCallSlug).slug;
    case 'inputGroupCallInviteMessage':
      return left.msg_id === (right as InputGroupCall.inputGroupCallInviteMessage).msg_id;
  }
}
