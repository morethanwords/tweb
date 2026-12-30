import {URL_REG_EXP} from '@lib/richTextProcessor';

const URL_HOST_REG_EXP = new RegExp(URL_REG_EXP);

// Like TDLib's match_urls and fix_url, stop at an unmatched closing bracket before trimming punctuation.
export function urlWithPath(match: RegExpExecArray) {
  const {input, index} = match;
  const start = index + match[0].length;
  const separator = input[start];
  if(separator !== '/' && separator !== '?' && separator !== '#') return match[0];

  const brackets: string[] = [];
  let end = start + 1;
  for(; end < input.length; ++end) {
    const char = input[end];
    if(/[\s<>"«»\u2000-\u200b\u200e\u200f\u2016-\u206f]/.test(char)) break;
    if(char === '(') brackets.push(')');
    else if(char === '[') brackets.push(']');
    else if(char === '{') brackets.push('}');
    else if((char === ')' || char === ']' || char === '}') && brackets.pop() !== char) break;
  }

  while(end > start + 1 && '.:;,(\'?!`'.includes(input[end - 1])) --end;
  return separator === '/' || end > start + 1 ? input.slice(index, end) : match[0];
}

export default function matchUrl(text: string) {
  const match = text ? URL_HOST_REG_EXP.exec(text) : null;
  if(match) match[0] = urlWithPath(match);
  return match;
}
