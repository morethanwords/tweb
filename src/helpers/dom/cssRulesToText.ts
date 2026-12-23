/** Rules as the page has them now, one after another: a rule changed through the CSSOM is not in its element's text */
export default function cssRulesToText(rules: CSSRuleList | CSSRule[]) {
  return Array.from(rules).map((rule) => rule.cssText).join('\n');
}
